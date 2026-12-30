from datetime import datetime, timezone
import hashlib
import json
import math
import os
import re
import shutil
import uuid
import zipfile
from typing import Sequence
from pathlib import Path

import geopandas as gpd
import numpy as np
import pandas as pd
import rasterio
from fastapi import UploadFile
from rasterio.io import MemoryFile
from rasterio.mask import mask
from shapely.geometry import mapping, shape
from shapely.ops import unary_union
from sqlalchemy.exc import IntegrityError, ProgrammingError
from sqlalchemy.orm import Session

from app.api.exception.exceptions import JsonError
from app.api.service.audit_service import Audit_service
from app.api.service.datasets import catalog, exports, geoserver_publish, object_storage, upload_validator
from app.api.service.datasets.processing import VECTOR_LAYER, process_dataset
from app.api.service.holistic.geo_utils import DRAWN_PREFIX, MEDIA_DIR, reproject_geometries, resolve_zone_geometries
from app.conf.settings import Settings
from app.database.models import AuditLog, Dataset, User
from app.database.models.model_dataset import (
    CATEGORIES, KIND_RASTER, KIND_VECTOR, KIND_TABLE, KIND_FILE, STATUS_PROCESSING, STATUS_READY, STATUS_FAILED,
)

MAX_UPLOAD_BYTES = 1024 ** 3  # 1 GB
CHUNK = 4 * 1024 * 1024
FORMATS = {
    ".tif": ("geotiff", KIND_RASTER),
    ".tiff": ("geotiff", KIND_RASTER),
    ".zip": ("shapefile", KIND_VECTOR),
    ".geojson": ("geojson", KIND_VECTOR),
    ".json": ("geojson", KIND_VECTOR),
    ".gpkg": ("gpkg", KIND_VECTOR),
    ".kml": ("kml", KIND_VECTOR),
    ".csv": ("csv", KIND_VECTOR),
    ".xlsx": ("excel", KIND_TABLE),
}
# Shown in the browser (PDF viewer / <img> / text); every other file is only offered as a download.
INLINE_TYPES = {
    "pdf": "application/pdf",
    "png": "image/png",
    "jpg": "image/jpeg",
    "jpeg": "image/jpeg",
    "gif": "image/gif",
    "webp": "image/webp",
    "txt": "text/plain; charset=utf-8",
}
MAX_VIEW_FEATURES = 5000
MAX_CLIP_FEATURES = 50000
MAX_CLIP_PIXELS = 40_000_000  # beyond this the clip is read from a coarser overview
_UNSAFE_FS_CHARS = re.compile(r'[\\/:*?"<>|\x00-\x1f]+')
KIND_FOLDER = {
    KIND_RASTER: "Raster",
    KIND_VECTOR: "Vector",
    KIND_TABLE: "Table",
    KIND_FILE: "Document",
}
SHP_REQUIRED_EXTS = {".cpg", ".dbf", ".shp", ".prj", ".shx"}
SHP_ZIP_REQUIRED_EXTS = {".dbf", ".shp", ".prj", ".shx"}
SHP_COMPANION_EXTS = SHP_REQUIRED_EXTS | {".sbn", ".sbx", ".qpj", ".xml", ".fix", ".aih", ".ain", ".atx", ".mxs"}


def _shp_base_stem(filename: str) -> tuple[str, str]:
    """Return (base_stem, ext) handling double-extension '.shp.xml'."""
    name = Path(filename).name
    lower = name.lower()
    if lower.endswith(".shp.xml"):
        return name[:-8], ".xml"
    p = Path(name)
    return p.stem, p.suffix.lower()


def _safe_fs_name(raw: str, fallback: str) -> str:
    """Make a title or filename safe for both Linux and SMB/NAS folders/files."""
    normalized = (raw or "").strip().replace(" / ", " - ")
    cleaned = _UNSAFE_FS_CHARS.sub("_", normalized).strip(" .")
    if not cleaned or cleaned in (".", ".."):
        return fallback
    return cleaned[:150]


def _write_description_file(workdir: Path, description: str | None) -> None:
    desc_path = workdir / "description.txt"
    if description:
        desc_path.write_text(description + "\n", encoding="utf-8")
    else:
        desc_path.unlink(missing_ok=True)


def _datasets_dir() -> Path:
    d = MEDIA_DIR / "datasets"
    d.mkdir(parents=True, exist_ok=True)
    return d


def dataset_out(ds: Dataset) -> dict:
    return {
        "id": ds.id,
        "title": ds.title,
        "category": ds.category,
        "category_label": CATEGORIES.get(ds.category, ds.category),
        "criterion": ds.criterion,
        "description": ds.description,
        "kind": ds.kind,
        "source_format": ds.source_format,
        "original_filename": ds.original_filename,
        "size_bytes": ds.size_bytes,
        "status": ds.status,
        "error": ds.error,
        "geoserver_layer": ds.geoserver_layer,
        "bbox": ds.bbox,
        "feature_count": ds.feature_count,
        "info": ds.info,
        "uploader_name": ds.uploader_name,
        "uploaded_by": ds.uploader.email if ds.uploader else None,
        "uploaded_by_id": ds.uploaded_by,
        "preview": _preview_type(ds),
        "download_formats": exports.format_choices(ds.kind),
        "created_at": ds.created_at.isoformat(),
    }


def _preview_type(ds: Dataset) -> str | None:
    """How the Database viewer can open a plain file: 'pdf', 'image', 'text' or None (download only)."""
    if ds.kind != KIND_FILE:
        return None
    ext = Path(ds.original_filename).suffix.lower().lstrip(".")
    if ext == "pdf":
        return "pdf"
    if ext in ("png", "jpg", "jpeg", "gif", "webp"):
        return "image"
    if ext == "txt":
        return "text"
    return None


def _ready(db: Session, dataset_id: int) -> Dataset:
    ds = db.get(Dataset, dataset_id)
    if ds is None:
        raise JsonError(404, detail="Dataset not found")
    if ds.status != STATUS_READY:
        raise JsonError(409, detail=f"Dataset is {ds.status}", error=ds.error)
    return ds


def _json_value(v):
    if isinstance(v, (np.floating, float)):
        return None if not math.isfinite(float(v)) else float(v)
    if isinstance(v, np.integer):
        return int(v)
    if isinstance(v, (pd.Timestamp,)):
        return v.isoformat()
    return v


def _feature_collection(gdf: gpd.GeoDataFrame, **extra) -> dict:
    # to_json handles numpy/NaN/timestamps consistently
    fc = json.loads(gdf.to_json(drop_id=True, na="null")) if len(gdf) else {"type": "FeatureCollection", "features": []}
    fc.update(extra)
    return fc


def clip_geometry(selected_zones: Sequence[str] | None, polygon: dict | None):
    """Area to clip to, in EPSG:4326: the selected zones, a drawn polygon, or their overlap when both are given.

    The drawn polygon may also arrive inside selected_zones (see geo_utils.DRAWN_PREFIX).
    """
    zones = list(selected_zones or [])
    if polygon:
        zones.append(DRAWN_PREFIX + json.dumps(polygon))
    if not zones:
        raise JsonError(400, detail="Select zones or draw a polygon to clip to")
    zone_geoms, _ = resolve_zone_geometries(zones)
    return unary_union([shape(g) for geoms in zone_geoms.values() for g in geoms])


class Dataset_service:

    def nas_status() -> dict:
        """Check whether the datasets folder is actively mounted on the expected CIFS NAS share and writable."""
        target = MEDIA_DIR / "datasets"
        probe_err = None
        try:
            target_str = str(target.resolve()) if target.exists() else str(target)
        except OSError as exc:
            target_str = str(target)
            probe_err = str(exc)
        expected_share = (os.environ.get("NAS_SHARE") or "//iit_bhu.local/holistic_database").strip().strip('"').strip("'")
        expected_tail = expected_share.rstrip("/").split("/")[-1].lower()

        mount_device = None
        fstype = None
        mount_opts = ""
        try:
            with open("/proc/mounts", encoding="utf-8") as f:
                for line in f:
                    parts = line.split()
                    if len(parts) < 4:
                        continue
                    dev, mp, fs, opts = parts[0], parts[1], parts[2], parts[3]
                    mp_clean = mp.replace("\\040", " ")
                    if mp_clean == target_str or mp_clean == str(target):
                        mount_device = dev.replace("\\040", " ")
                        fstype = fs
                        mount_opts = opts
                        break
        except OSError:
            pass

        is_cifs = fstype in ("cifs", "smb3")
        share_matches = bool(mount_device and expected_tail and expected_tail in mount_device.lower())
        is_rw = "rw" in mount_opts.split(",") if mount_opts else False
        writable = False
        free_bytes = None
        total_bytes = None

        if is_cifs and share_matches and is_rw and probe_err is None:
            probe = target / f".nas_probe_{uuid.uuid4().hex}"
            try:
                if target.exists():
                    probe.write_bytes(b"ok")
                    probe.unlink(missing_ok=True)
                    writable = True
                    st = os.statvfs(target)
                    free_bytes = st.f_bavail * st.f_frsize
                    total_bytes = st.f_blocks * st.f_frsize
            except OSError as exc:
                probe_err = str(exc)
                try:
                    probe.unlink(missing_ok=True)
                except OSError:
                    pass

        connected = is_cifs and share_matches and writable
        if connected:
            msg = f"Connected to {expected_share}"
        elif not is_cifs:
            msg = f"NAS is not mounted at {target_str} (expected {expected_share})"
        elif not share_matches:
            msg = f"Mounted share ({mount_device}) does not match {expected_share}"
        else:
            msg = f"NAS share is not writable{': ' + probe_err if probe_err else ''}"

        return {
            "connected": connected,
            "share": expected_share,
            "mounted_device": mount_device,
            "mount_point": str(target),
            "fstype": fstype,
            "writable": writable,
            "free_bytes": free_bytes,
            "total_bytes": total_bytes,
            "message": msg,
        }

    def categories() -> list[dict]:
        return [{"key": k, "label": v} for k, v in CATEGORIES.items()]

    def upload(db: Session, user: User, files: Sequence[UploadFile] | UploadFile, category: str, criterion: str | None,
               title: str | None, join_field: str | None, uploader_name: str | None = None,
               description: str | None = None, audit_meta: dict | None = None) -> Dataset:
        nas = Dataset_service.nas_status()
        if not nas["connected"]:
            raise JsonError(503, detail=f"Cannot upload: {nas['message']}")
        if category not in CATEGORIES:
            raise JsonError(400, detail=f"Unknown category '{category}'", categories=list(CATEGORIES))
        # "Other" has no fixed criteria, so the uploader names the kind of data (stored as the criterion)
        if category == "other" and not (criterion or "").strip():
            raise JsonError(400, detail="Enter what type of data this is for the Other category")
        uploader_name = (uploader_name or "").strip()[:255]
        if not uploader_name:
            raise JsonError(400, detail="Enter the name of the person uploading the data")
        clean_title = (title or "").strip()[:255]
        if not clean_title:
            raise JsonError(400, detail="Enter a title for the dataset")
        clean_description = (description or "").strip() or None

        upload_files = [files] if isinstance(files, UploadFile) else list(files)
        if not upload_files:
            raise JsonError(400, detail="No file was uploaded")

        incoming_root = _datasets_dir() / "_incoming"
        incoming_root.mkdir(exist_ok=True)
        batch_dir = incoming_root / uuid.uuid4().hex
        batch_dir.mkdir(parents=True, exist_ok=True)

        try:
            if len(upload_files) == 1:
                up = upload_files[0]
                filename, ext = upload_validator.validate_filename_and_ext(
                    up.filename or "",
                    is_shapefile_part=False,
                    declared_mime=up.content_type,
                )
                source_format, kind = FORMATS.get(ext, ((ext.lstrip(".") or "file")[:20], KIND_FILE))
                tmp = batch_dir / f"single{ext}"
                digest, size = hashlib.sha256(), 0
                magic_checked = False
                with tmp.open("wb") as out:
                    while chunk := up.file.read(CHUNK):
                        if not magic_checked:
                            try:
                                upload_validator.validate_magic_bytes(chunk[:4096], ext, filename)
                            except JsonError as exc:
                                Audit_service.record(
                                    db,
                                    action="dataset_upload_rejected",
                                    user=user,
                                    target_type="dataset",
                                    status="blocked",
                                    detail={
                                        **(audit_meta or {}),
                                        "filename": filename,
                                        "reason": exc.content.get("detail"),
                                    },
                                )
                                raise
                            magic_checked = True
                        size += len(chunk)
                        if size > MAX_UPLOAD_BYTES:
                            raise JsonError(413, detail="File is larger than the 1 GB limit")
                        digest.update(chunk)
                        out.write(chunk)
                if size == 0:
                    raise JsonError(400, detail="The file is empty")
                upload_validator.validate_complete_file(tmp, ext, filename, require_shapefile_zip=True)
                file_hash = digest.hexdigest()
                staged_files = [(tmp, filename)]
                primary_filename = filename
            else:
                parsed: list[tuple[UploadFile, str, str, str]] = []
                for up in upload_files:
                    fname, ext = upload_validator.validate_filename_and_ext(
                        up.filename or "",
                        is_shapefile_part=True,
                        declared_mime=up.content_type,
                    )
                    stem, _ = _shp_base_stem(fname)
                    parsed.append((up, fname, stem, ext))

                present_exts = {ext for _, _, _, ext in parsed}
                missing = SHP_REQUIRED_EXTS - present_exts
                if missing:
                    raise JsonError(
                        400,
                        detail=f"Incomplete shapefile: missing {', '.join(sorted(missing))}. Upload a .zip or include .cpg, .dbf, .shp, .prj, and .shx in one folder.",
                    )
                stems = {stem.lower() for _, _, stem, ext in parsed if ext in SHP_REQUIRED_EXTS}
                if len(stems) != 1:
                    raise JsonError(400, detail="Upload one shapefile at a time (all component files must have the same name).")

                size = 0
                per_file_hashes: list[tuple[str, str]] = []
                staged_files = []
                shp_filename = next(fname for _, fname, _, ext in parsed if ext == ".shp")
                for idx, (up, fname, _, ext) in enumerate(parsed):
                    tmp_part = batch_dir / f"{idx}{ext}"
                    f_digest = hashlib.sha256()
                    f_size = 0
                    magic_checked = False
                    with tmp_part.open("wb") as out:
                        while chunk := up.file.read(CHUNK):
                            if not magic_checked:
                                upload_validator.validate_magic_bytes(chunk[:4096], ext, fname)
                                magic_checked = True
                            size += len(chunk)
                            f_size += len(chunk)
                            if size > MAX_UPLOAD_BYTES:
                                raise JsonError(413, detail="Total shapefile size is larger than the 1 GB limit")
                            f_digest.update(chunk)
                            out.write(chunk)
                    if f_size == 0 and ext in SHP_REQUIRED_EXTS:
                        raise JsonError(400, detail=f"Shapefile component '{fname}' is empty")
                    per_file_hashes.append((fname.lower(), f_digest.hexdigest()))
                    staged_files.append((tmp_part, fname))

                combo = hashlib.sha256()
                for name_l, h in sorted(per_file_hashes):
                    combo.update(f"{name_l}:{h};".encode("utf-8"))
                file_hash = combo.hexdigest()
                source_format, kind = "shapefile_dir", KIND_VECTOR
                primary_filename = shp_filename

            existing = db.query(Dataset).filter(Dataset.file_hash == file_hash).first()
            if existing is not None:
                raise JsonError(
                    409,
                    detail=(
                        f"Duplicate data: this file was already uploaded as \"{existing.title}\" "
                        f"in {CATEGORIES.get(existing.category, existing.category)}"
                        f"{' / ' + existing.criterion if existing.criterion else ''} "
                        f"on {existing.created_at:%d %b %Y}"
                        f"{' by ' + (existing.uploader_name or existing.uploader.email) if existing.uploader_name or existing.uploader else ''}."
                    ),
                    duplicate_of=existing.id,
                )

            ds = Dataset(
                uploaded_by=user.id,
                uploader_name=uploader_name,
                title=clean_title,
                category=category,
                criterion=(criterion or "").strip()[:255] or None,
                description=clean_description,
                kind=kind,
                source_format=source_format,
                original_filename=primary_filename[:255],
                file_hash=file_hash,
                size_bytes=size,
                source_path="",
                status=STATUS_PROCESSING,
                info={"join_field": join_field.strip()} if join_field and join_field.strip() else {},
            )
            db.add(ds)
            try:
                db.flush()
            except IntegrityError:
                db.rollback()
                raise JsonError(409, detail="Duplicate data: this file is being uploaded by someone else right now.")

            pillar_folder = _safe_fs_name(CATEGORIES.get(category, category), category)
            type_folder = _safe_fs_name(ds.criterion or KIND_FOLDER.get(kind, "Other"), "Other")
            folder_name = _safe_fs_name(ds.title, str(ds.id))
            workdir = _datasets_dir() / pillar_folder / type_folder / folder_name
            if workdir.exists():
                workdir = _datasets_dir() / pillar_folder / type_folder / f"{folder_name}_{ds.id}"
            workdir.mkdir(parents=True, exist_ok=True)

            primary_dest = None
            for staged_path, orig_name in staged_files:
                orig_ext = Path(orig_name).suffix.lower()
                safe_name = _safe_fs_name(orig_name, f"file_{ds.id}{orig_ext if orig_ext and len(orig_ext) <= 10 else ''}")
                dest = workdir / safe_name
                shutil.move(str(staged_path), dest)
                if orig_name == primary_filename:
                    primary_dest = dest

            _write_description_file(workdir, clean_description)
            ds.source_path = str(primary_dest or (workdir / primary_filename))
            db.commit()
            db.refresh(ds)
            Audit_service.record(
                db,
                action="dataset_upload",
                user=user,
                target_type="dataset",
                target_id=ds.id,
                detail={
                    **(audit_meta or {}),
                    "upload_mode": "single",
                    "title": ds.title,
                    "category": ds.category,
                    "kind": ds.kind,
                    "size_bytes": ds.size_bytes,
                    "sha256": file_hash,
                },
            )
            return ds
        finally:
            shutil.rmtree(batch_dir, ignore_errors=True)

    def process(dataset_id: int):
        process_dataset(dataset_id)

    def list(db: Session, user: User | None, category: str | None, criterion: str | None, kind: str | None) -> list[dict]:
        query = db.query(Dataset)
        if user is None or not user.is_superuser:
            query = query.filter(Dataset.status == STATUS_READY)
        if category:
            query = query.filter(Dataset.category == category)
        if criterion:
            query = query.filter(Dataset.criterion == criterion)
        if kind:
            query = query.filter(Dataset.kind == kind)
        return [dataset_out(ds) for ds in query.order_by(Dataset.category, Dataset.criterion, Dataset.title)]

    def get(db: Session, dataset_id: int) -> dict:
        ds = db.get(Dataset, dataset_id)
        if ds is None:
            raise JsonError(404, detail="Dataset not found")
        return dataset_out(ds)

    def update(db: Session, dataset_id: int, data: dict) -> dict:
        ds = db.get(Dataset, dataset_id)
        if ds is None:
            raise JsonError(404, detail="Dataset not found")
        if "category" in data and data["category"] not in CATEGORIES:
            raise JsonError(400, detail=f"Unknown category '{data['category']}'")
        for key in ("title", "category", "criterion", "uploader_name", "description"):
            if key in data and data[key] is not None:
                value = str(data[key]).strip()
                if key != "description":
                    value = value[:255]
                setattr(ds, key, (value or None) if key in ("criterion", "uploader_name", "description") else value)
        if "description" in data and ds.source_path:
            _write_description_file(Path(ds.source_path).parent, ds.description)
        db.commit()
        return dataset_out(ds)

    def retry(db: Session, dataset_id: int) -> Dataset:
        ds = db.get(Dataset, dataset_id)
        if ds is None:
            raise JsonError(404, detail="Dataset not found")
        if ds.status != STATUS_FAILED:
            raise JsonError(409, detail="Only failed datasets can be reprocessed")
        if ds.geoserver_layer:
            geoserver_publish.unpublish(ds.geoserver_layer, ds.kind)
            ds.geoserver_layer = None
        ds.status, ds.error = STATUS_PROCESSING, None
        db.commit()
        return ds

    def delete(db: Session, dataset_id: int, user: User) -> dict:
        ds = db.get(Dataset, dataset_id)
        if ds is None:
            raise JsonError(404, detail="Dataset not found")
        if ds.uploaded_by != user.id:
            raise JsonError(403, detail="Only the Data Admin who uploaded this dataset can delete it")
        if ds.geoserver_layer:
            geoserver_publish.unpublish(ds.geoserver_layer, ds.kind)
        if ds.source_path:
            workdir = Path(ds.source_path).parent
            datasets_root = _datasets_dir()
            if workdir.exists() and upload_validator.is_safe_path_within(datasets_root, workdir) and workdir.resolve() != datasets_root.resolve():
                try:
                    rel = workdir.relative_to(datasets_root)
                except ValueError:
                    rel = Path(workdir.name)
                # Avoid nesting deleted/ inside deleted/
                if rel.parts and rel.parts[0] == "deleted":
                    rel = Path(*rel.parts[1:]) if len(rel.parts) > 1 else Path(workdir.name)
                target = datasets_root / "deleted" / rel
                if target.exists():
                    stamp = datetime.now(timezone.utc).strftime("%Y%m%d%H%M%S")
                    target = datasets_root / "deleted" / rel.parent / f"{rel.name}_{ds.id}_{stamp}"
                target.parent.mkdir(parents=True, exist_ok=True)
                shutil.move(str(workdir), str(target))
                # Clean up now-empty pillar/type folders without touching deleted/ or root
                parent = workdir.parent
                while parent != datasets_root and parent.exists():
                    try:
                        if parent.name != "deleted" and not any(parent.iterdir()):
                            parent.rmdir()
                            parent = parent.parent
                        else:
                            break
                    except OSError:
                        break
        deleted_title = ds.title
        deleted_category = ds.category
        db.delete(ds)
        db.commit()
        Audit_service.record(
            db,
            action="dataset_delete",
            user=user,
            target_type="dataset",
            target_id=dataset_id,
            detail={"title": deleted_title, "category": deleted_category},
        )
        return {"ok": True}

    def ensure_schema(db: Session) -> None:
        """Columns added after the table was first created; start.sh's autogenerate also adds them."""
        from sqlalchemy import text
        try:
            AuditLog.__table__.create(bind=db.get_bind(), checkfirst=True)
            db.execute(text("ALTER TABLE datasets ADD COLUMN IF NOT EXISTS uploader_name VARCHAR(255)"))
            db.execute(text("ALTER TABLE datasets ADD COLUMN IF NOT EXISTS description TEXT"))
            db.execute(text("ALTER TABLE users ADD COLUMN IF NOT EXISTS reset_code_hash VARCHAR(255)"))
            db.execute(text("ALTER TABLE users ADD COLUMN IF NOT EXISTS reset_code_expires_at TIMESTAMP"))
            db.commit()
        except ProgrammingError:
            db.rollback()

    def mark_interrupted(db: Session) -> int:
        """Called at startup: anything still 'processing' lost its worker when the server stopped."""
        try:
            count = (
                db.query(Dataset)
                .filter(Dataset.status == STATUS_PROCESSING)
                .update({"status": STATUS_FAILED, "error": "Processing was interrupted by a server restart; retry it"})
            )
        except ProgrammingError:
            # fresh database: tables come from start.sh (alembic), which may not have run yet
            db.rollback()
            return 0
        db.commit()
        return count

    # ---------------- serving ----------------
    def features(db: Session, dataset_id: int, bbox: tuple[float, float, float, float], zoom: float, limit: int) -> dict:
        """Only the features in view, simplified to the current zoom, so big layers load in pieces."""
        ds = _ready(db, dataset_id)
        if ds.kind != KIND_VECTOR:
            raise JsonError(400, detail="Dataset is not a vector layer")
        limit = max(1, min(limit, MAX_VIEW_FEATURES))
        gdf = gpd.read_file(ds.file_path, layer=VECTOR_LAYER, bbox=bbox, max_features=limit + 1, engine="pyogrio")
        truncated = len(gdf) > limit
        gdf = gdf.iloc[:limit]
        if len(gdf) and not set(gdf.geom_type.unique()) <= {"Point", "MultiPoint"}:
            # about one screen pixel in degrees at this zoom
            tolerance = 360.0 / (256 * 2 ** max(0.0, zoom))
            gdf["geometry"] = gdf.geometry.simplify(tolerance, preserve_topology=True)
        return _feature_collection(gdf, truncated=truncated, count=int(len(gdf)))

    def rows(db: Session, dataset_id: int, offset: int, limit: int) -> dict:
        ds = _ready(db, dataset_id)
        limit = max(1, min(limit, 1000))
        if ds.kind == KIND_TABLE:
            df = pd.read_csv(ds.file_path, skiprows=range(1, offset + 1), nrows=limit, low_memory=False)
        elif ds.kind == KIND_VECTOR:
            df = gpd.read_file(ds.file_path, layer=VECTOR_LAYER, skip_features=offset, max_features=limit,
                               read_geometry=False, engine="pyogrio")
        else:
            raise JsonError(400, detail="Raster datasets have no rows")
        records = [{k: _json_value(v) for k, v in rec.items()} for rec in df.to_dict(orient="records")]
        return {"columns": list(df.columns), "rows": records, "offset": offset, "total": ds.feature_count}

    def summary(db: Session, dataset_id: int) -> dict:
        """Column schema & summary statistics (DuckDB-accelerated on tables when available)."""
        ds = _ready(db, dataset_id)
        if ds.kind == KIND_RASTER:
            return {"dataset_id": ds.id, "kind": ds.kind, "bbox": ds.bbox, "info": ds.info or {}}
        if ds.kind not in (KIND_VECTOR, KIND_TABLE):
            return {"dataset_id": ds.id, "kind": ds.kind, "info": ds.info or {}}

        engine_used = "pandas"
        if ds.kind == KIND_TABLE:
            try:
                import duckdb
                con = duckdb.connect(":memory:")
                df = con.execute("SELECT * FROM read_csv_auto(?) LIMIT 10000", [str(ds.file_path)]).df()
                engine_used = "duckdb"
            except ImportError:
                df = pd.read_csv(ds.file_path, nrows=10000, low_memory=False)
        else:
            df = gpd.read_file(ds.file_path, layer=VECTOR_LAYER, max_features=10000, read_geometry=False, engine="pyogrio")

        columns_summary = []
        for col in df.columns:
            series = df[col]
            col_info: dict = {
                "name": str(col),
                "dtype": str(series.dtype),
                "null_count": int(series.isna().sum()),
            }
            if pd.api.types.is_numeric_dtype(series):
                clean = series.dropna()
                if len(clean):
                    col_info["min"] = _json_value(clean.min())
                    col_info["max"] = _json_value(clean.max())
                    col_info["mean"] = _json_value(clean.mean())
            columns_summary.append(col_info)

        return {
            "dataset_id": ds.id,
            "kind": ds.kind,
            "engine": engine_used,
            "row_count": ds.feature_count or int(len(df)),
            "bbox": ds.bbox,
            "columns": columns_summary,
        }

    def tilejson(db: Session, dataset_id: int) -> dict:
        """TileJSON 3.0.0 metadata for TiTiler (COG), Martin (MVT), or GeoServer/API fallback."""
        ds = _ready(db, dataset_id)
        settings = Settings()
        s3_uri = (ds.info or {}).get("object_storage", {}).get("s3_uri")
        bounds = ds.bbox or [68.0, 6.0, 98.0, 38.0]
        base = {
            "tilejson": "3.0.0",
            "id": str(ds.id),
            "name": ds.title,
            "bounds": bounds,
            "minzoom": 0,
            "maxzoom": 18,
            "geoserver_layer": ds.geoserver_layer,
            "object_storage_uri": s3_uri,
        }
        if ds.kind == KIND_RASTER and settings.TITILER_URL.strip() and s3_uri:
            titiler = settings.TITILER_URL.rstrip("/")
            base["provider"] = "titiler"
            base["tiles"] = [f"{titiler}/cog/tiles/WebMercatorQuad/{{z}}/{{x}}/{{y}}.png?url={s3_uri}"]
        elif ds.kind == KIND_VECTOR and settings.MARTIN_URL.strip():
            martin = settings.MARTIN_URL.rstrip("/")
            base["provider"] = "martin"
            base["tiles"] = [f"{martin}/ds_{ds.id}/{{z}}/{{x}}/{{y}}"]
        elif ds.geoserver_layer:
            gs = settings.GEOSERVER_EX_URL.rstrip("/")
            base["provider"] = "geoserver_wms"
            base["tiles"] = [
                f"{gs}/wms?service=WMS&request=GetMap&layers={ds.geoserver_layer}&bbox={{bbox-epsg-3857}}&width=256&height=256&srs=EPSG:3857&format=image/png&transparent=true"
            ]
        else:
            base["provider"] = "api"
            base["tiles"] = []
        return base

    def clip(db: Session, dataset_id: int, selected_zones: Sequence[str] | None, polygon: dict | None):
        ds = _ready(db, dataset_id)
        geom = clip_geometry(selected_zones, polygon)
        if ds.kind == KIND_RASTER:
            return Dataset_service._clip_raster(ds, geom)
        if ds.kind == KIND_VECTOR:
            gdf = gpd.read_file(ds.file_path, layer=VECTOR_LAYER, bbox=tuple(geom.bounds),
                                max_features=MAX_CLIP_FEATURES + 1, engine="pyogrio")
            truncated = len(gdf) > MAX_CLIP_FEATURES
            gdf = gpd.clip(gdf.iloc[:MAX_CLIP_FEATURES], geom)
            return _feature_collection(gdf, truncated=truncated, count=int(len(gdf)), clip_area=mapping(geom))
        raise JsonError(400, detail="Table datasets have no geometry to clip")

    # ---------------- downloads ----------------
    def original_file(db: Session, dataset_id: int) -> tuple[Path, str, str, bool, Path | None]:
        """(path, download name, media type, inline?, tmpdir?) for the file as stored."""
        ds = _ready(db, dataset_id)
        if ds.kind == KIND_FILE:
            ext = Path(ds.original_filename).suffix.lower().lstrip(".")
            media = INLINE_TYPES.get(ext)
            return Path(ds.file_path), ds.original_filename, media or "application/octet-stream", media is not None, None
        if ds.source_format == "shapefile_dir":
            workdir = Path(ds.source_path).parent
            tmpdir = exports.new_tempdir()
            zip_name = f"{exports.safe_name(ds.title)}.zip"
            zip_path = tmpdir / zip_name
            with zipfile.ZipFile(zip_path, "w", zipfile.ZIP_DEFLATED) as zf:
                for p in workdir.iterdir():
                    if p.is_file() and p.suffix.lower() in SHP_COMPANION_EXTS:
                        zf.write(p, p.name)
            return zip_path, zip_name, "application/zip", False, tmpdir
        path = Path(ds.file_path if ds.kind == KIND_RASTER else ds.source_path)
        name = ds.original_filename if path == Path(ds.source_path) else f"{exports.safe_name(ds.title)}{path.suffix}"
        return path, name, "application/octet-stream", False, None

    def export(db: Session, dataset_id: int, fmt: str) -> tuple[Path, str, str, Path | None]:
        """(path, download name, media type, temp folder to delete afterwards or None)."""
        ds = _ready(db, dataset_id)
        if ds.kind == KIND_RASTER:
            if fmt != "tif":
                raise JsonError(400, detail="Rasters download as GeoTIFF (tif)")
            return Path(ds.file_path), f"{exports.safe_name(ds.title)}.tif", "image/tiff", None
        if ds.kind == KIND_VECTOR:
            gdf = gpd.read_file(ds.file_path, layer=VECTOR_LAYER, engine="pyogrio")
            path, name, media = exports.write_vector(gdf, fmt, ds.title)
            return path, name, media, path.parent
        if ds.kind == KIND_TABLE:
            df = pd.read_csv(ds.file_path, low_memory=False)
            path, name, media = exports.write_table(df, fmt, ds.title)
            return path, name, media, path.parent
        raise JsonError(400, detail="Download this file in its original format")

    def export_clip(db: Session, dataset_id: int, selected_zones, polygon, fmt: str) -> tuple[Path, str, str, Path]:
        ds = _ready(db, dataset_id)
        result = Dataset_service.clip(db, dataset_id, selected_zones, polygon)
        return _export_clip_result(result, ds.kind, fmt, f"{ds.title}_clip")

    # ---------------- pre-existing GeoServer layers ----------------
    def geoserver_layers(force: bool = False) -> "list[dict]":
        return [{**l, "download_formats": exports.format_choices(l["kind"])} for l in catalog.list_layers(force)]

    def geoserver_clip(layer: str, selected_zones, polygon):
        item = catalog.find_layer(layer)
        geom = clip_geometry(selected_zones, polygon)
        if item["kind"] == KIND_RASTER:
            return catalog.clip_geoserver_raster(item, geom)
        gdf = catalog.read_vector(item)
        gdf = gpd.clip(gdf, geom) if len(gdf) else gdf
        return _feature_collection(gdf, truncated=False, count=int(len(gdf)), clip_area=mapping(geom))

    def geoserver_export(layer: str, fmt: str) -> tuple[Path, str, str, Path]:
        item = catalog.find_layer(layer)
        if item["kind"] == KIND_RASTER:
            if fmt != "tif":
                raise JsonError(400, detail="Rasters download as GeoTIFF (tif)")
            path = exports.write_bytes(catalog.read_raster(item), f"{exports.safe_name(item['title'])}.tif")
            return path, path.name, "image/tiff", path.parent
        path, name, media = exports.write_vector(catalog.read_vector(item), fmt, item["title"])
        return path, name, media, path.parent

    def geoserver_export_clip(layer: str, selected_zones, polygon, fmt: str) -> tuple[Path, str, str, Path]:
        item = catalog.find_layer(layer)
        result = Dataset_service.geoserver_clip(layer, selected_zones, polygon)
        return _export_clip_result(result, item["kind"], fmt, f"{item['title']}_clip")


    def _clip_raster(ds: Dataset, geom) -> tuple[bytes, dict]:
        path = ds.file_path
        with rasterio.open(path) as src:
            shapes = reproject_geometries([mapping(geom)], src.crs)
            minx, miny, maxx, maxy = shape(shapes[0]).bounds
            px = ((maxx - minx) / src.res[0]) * ((maxy - miny) / src.res[1])
            overviews = src.overviews(1)
        # pick the finest overview that keeps the clip a sensible size
        level = None
        if px > MAX_CLIP_PIXELS:
            for i, factor in enumerate(overviews):
                level = i
                if px / (factor * factor) <= MAX_CLIP_PIXELS:
                    break
        open_kwargs = {"overview_level": level} if level is not None else {}

        with rasterio.open(path, **open_kwargs) as src:
            nodata = src.nodata
            if nodata is None:
                dtype = np.dtype(src.dtypes[0])
                nodata = np.iinfo(dtype).max if np.issubdtype(dtype, np.integer) else -9999.0
            try:
                clipped, transform = mask(src, shapes, crop=True, filled=True, nodata=nodata)
            except ValueError:
                raise JsonError(400, detail="The clip area does not overlap this raster")
            profile = src.profile.copy()
            profile.update(driver="GTiff", height=clipped.shape[1], width=clipped.shape[2],
                           transform=transform, nodata=nodata, compress="deflate", tiled=False)
            profile.pop("blockxsize", None)
            profile.pop("blockysize", None)

        band = clipped[0].astype("float64")
        valid = band[(band != nodata) & np.isfinite(band)]
        stats = {
            "min": float(valid.min()) if valid.size else None,
            "max": float(valid.max()) if valid.size else None,
            "mean": float(valid.mean()) if valid.size else None,
            "pixels": int(valid.size),
            "overview_level": level,
        }
        with MemoryFile() as mem:
            with mem.open(**profile) as out:
                out.write(clipped)
            return mem.read(), stats


def _export_clip_result(result, kind: str, fmt: str, title: str) -> tuple[Path, str, str, Path]:
    if kind == KIND_RASTER:
        if fmt != "tif":
            raise JsonError(400, detail="Rasters download as GeoTIFF (tif)")
        content, _ = result
        path = exports.write_bytes(content, f"{exports.safe_name(title)}.tif")
        return path, path.name, "image/tiff", path.parent
    features = result.get("features") or []
    gdf = (gpd.GeoDataFrame.from_features(features, crs="EPSG:4326") if features
           else gpd.GeoDataFrame({"geometry": []}, geometry="geometry", crs="EPSG:4326"))
    path, name, media = exports.write_vector(gdf, fmt, title)
    return path, name, media, path.parent
