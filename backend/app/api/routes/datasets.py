import json
from typing import Optional

from pathlib import Path

from fastapi import APIRouter, BackgroundTasks, File, Form, Query, Response, UploadFile, status
from fastapi.responses import FileResponse

from app.api.exception.exceptions import JsonError
from app.api.schema.dataset_schema import DatasetClipRequest, DatasetPatch, GeoserverClipRequest
from app.api.service.auth.auth_service import optional_user_dependency, superuser_dependency
from app.api.service.datasets import exports
from app.api.service.datasets.dataset_service import Dataset_service, dataset_out
from app.database.config.dependency import db_dependency
from app.tasks.dataset_tasks import dispatch_dataset_processing

# Browsing, map loading and clipping are public; only changing data needs a superuser.
router = APIRouter()


def _file_response(path: Path, name: str, media: str, tmpdir: Path | None, background: BackgroundTasks,
                   inline: bool = False) -> FileResponse:
    if tmpdir is not None:
        background.add_task(exports.cleanup, tmpdir)
    return FileResponse(
        path, media_type=media, filename=name, background=background,
        content_disposition_type="inline" if inline else "attachment",
        headers={"X-Content-Type-Options": "nosniff"},
    )


def _raster_response(content: bytes, stats: dict, name: str) -> Response:
    return Response(
        content=content,
        media_type="image/tiff",
        headers={"Content-Disposition": f'inline; filename="{name}"', "X-Stats": json.dumps(stats)},
    )


@router.get("/categories")
def categories():
    return Dataset_service.categories()

@router.get("/nas-status")
def nas_status(user: superuser_dependency):
    return Dataset_service.nas_status()

@router.get("")
def list_datasets(
    db: db_dependency,
    user: optional_user_dependency,
    category: Optional[str] = None,
    criterion: Optional[str] = None,
    kind: Optional[str] = None,
):
    return Dataset_service.list(db, user, category, criterion, kind)

@router.post("/upload", status_code=status.HTTP_202_ACCEPTED)
def upload_dataset(
    db: db_dependency,
    user: superuser_dependency,
    background: BackgroundTasks,
    file: Optional[UploadFile] = File(None),
    files: list[UploadFile] = File(default=[]),
    category: str = Form(...),
    criterion: Optional[str] = Form(None),
    title: Optional[str] = Form(None),
    description: Optional[str] = Form(None),
    join_field: Optional[str] = Form(None),
    uploader_name: Optional[str] = Form(None),
):
    """Accepts any file up to 1 GB; it is streamed to disk, checked for duplicates, then processed in the background.
    Geo formats become map layers; other files (PDF, Word, images, ...) are kept for preview / download."""
    upload_files = [f for f in files if f is not None] + ([file] if file is not None else [])
    ds = Dataset_service.upload(db, user, upload_files, category, criterion, title, join_field, uploader_name, description)
    dispatch_dataset_processing(ds.id, background)
    return dataset_out(ds)

# ---- pre-existing layers on GeoServer (declared before /{dataset_id} so the paths don't collide) ----
@router.get("/geoserver/layers")
def geoserver_layers(refresh: bool = False):
    return Dataset_service.geoserver_layers(refresh)

@router.get("/geoserver/download")
def geoserver_download(background: BackgroundTasks, layer: str, format: str = "geojson"):
    path, name, media, tmp = Dataset_service.geoserver_export(layer, format)
    return _file_response(path, name, media, tmp, background)

@router.post("/geoserver/clip")
def geoserver_clip(background: BackgroundTasks, payload: GeoserverClipRequest):
    zones = payload.selected_zones or None
    if payload.format:
        path, name, media, tmp = Dataset_service.geoserver_export_clip(payload.layer, zones, payload.polygon, payload.format)
        return _file_response(path, name, media, tmp, background)
    result = Dataset_service.geoserver_clip(payload.layer, zones, payload.polygon)
    if isinstance(result, tuple):
        return _raster_response(*result, name=f"{payload.layer.replace(':', '_')}_clip.tif")
    return result


@router.get("/{dataset_id}")
def get_dataset(db: db_dependency, dataset_id: int):
    return Dataset_service.get(db, dataset_id)

@router.patch("/{dataset_id}")
def update_dataset(db: db_dependency, user: superuser_dependency, dataset_id: int, payload: DatasetPatch):
    return Dataset_service.update(db, dataset_id, payload.model_dump(exclude_unset=True))

@router.post("/{dataset_id}/retry", status_code=status.HTTP_202_ACCEPTED)
def retry_dataset(db: db_dependency, user: superuser_dependency, background: BackgroundTasks, dataset_id: int):
    ds = Dataset_service.retry(db, dataset_id)
    dispatch_dataset_processing(ds.id, background)
    return dataset_out(ds)

@router.delete("/{dataset_id}")
def delete_dataset(db: db_dependency, user: superuser_dependency, dataset_id: int):
    return Dataset_service.delete(db, dataset_id, user)

@router.get("/{dataset_id}/features")
def dataset_features(
    db: db_dependency,
    dataset_id: int,
    bbox: str = Query(..., description="minx,miny,maxx,maxy in EPSG:4326"),
    zoom: float = 10,
    limit: int = 2000,
):
    try:
        minx, miny, maxx, maxy = (float(v) for v in bbox.split(","))
    except ValueError:
        raise JsonError(400, detail="bbox must be minx,miny,maxx,maxy")
    return Dataset_service.features(db, dataset_id, (minx, miny, maxx, maxy), zoom, limit)

@router.get("/{dataset_id}/rows")
def dataset_rows(db: db_dependency, dataset_id: int, offset: int = 0, limit: int = 100):
    return Dataset_service.rows(db, dataset_id, max(0, offset), limit)

@router.get("/{dataset_id}/summary")
def dataset_summary(db: db_dependency, dataset_id: int):
    return Dataset_service.summary(db, dataset_id)

@router.get("/{dataset_id}/tilejson")
def dataset_tilejson(db: db_dependency, dataset_id: int):
    return Dataset_service.tilejson(db, dataset_id)

@router.get("/{dataset_id}/file")
def dataset_file(db: db_dependency, background: BackgroundTasks, dataset_id: int, download: bool = False):
    """The file as stored. PDFs, images and text open in the browser unless download=true."""
    path, name, media, inline, tmp = Dataset_service.original_file(db, dataset_id)
    return _file_response(path, name, media, tmp, background, inline=inline and not download)

@router.get("/{dataset_id}/download")
def download_dataset(db: db_dependency, background: BackgroundTasks, dataset_id: int, format: str = "original"):
    """format: original, or a conversion — vector: geojson/gpkg/shp/kml/csv/xlsx, table: csv/xlsx/json, raster: tif."""
    if format == "original":
        path, name, media, _, tmp = Dataset_service.original_file(db, dataset_id)
        return _file_response(path, name, media, tmp, background)
    path, name, media, tmp = Dataset_service.export(db, dataset_id, format)
    return _file_response(path, name, media, tmp, background)

@router.post("/{dataset_id}/clip")
def clip_dataset(db: db_dependency, background: BackgroundTasks, dataset_id: int, payload: DatasetClipRequest):
    zones = payload.selected_zones or None
    if payload.format:
        path, name, media, tmp = Dataset_service.export_clip(db, dataset_id, zones, payload.polygon, payload.format)
        return _file_response(path, name, media, tmp, background)
    result = Dataset_service.clip(db, dataset_id, zones, payload.polygon)
    if isinstance(result, tuple):
        return _raster_response(*result, name=f"dataset_{dataset_id}_clip.tif")
    return result
