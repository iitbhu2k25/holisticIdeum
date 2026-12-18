"""Pre-existing data: the layers already published on GeoServer (seeded by script/push_to_geoserver.py).

They are listed from the public WMS / WFS capabilities of each workspace, so the Database page
shows them next to uploads; viewing uses WMS, and clipping / downloading reads them through
WFS (vector) or WCS (raster) on the backend.
"""
import csv
from datetime import datetime, timezone
from pathlib import Path
import time
import xml.etree.ElementTree as ET
import zipfile

import geopandas as gpd
import numpy as np
import rasterio
import requests
from rasterio.io import MemoryFile
from rasterio.mask import mask
from shapely.geometry import mapping

from app.api.exception.exceptions import JsonError
from app.api.service.holistic.geo_utils import (
    MEDIA_DIR, fetch_coverage_tiff, fetch_vector_layer_geojson, get_geoserver_candidates, reproject_geometries,
)
from app.conf.logging import logger

# workspace -> category the layers are grouped under on the Database page
WORKSPACES = {
    "dss_vector": "Vector layers",
    "dss_raster": "Raster layers",
    "raster_work": "STP suitability",
}
CACHE_SECONDS = 300
_cache: dict = {"at": 0.0, "layers": None}


def _local(tag: str) -> str:
    return tag.rsplit("}", 1)[-1]


def _children(el, name):
    return [c for c in el if _local(c.tag) == name]


def _child_text(el, name) -> str | None:
    for c in el:
        if _local(c.tag) == name:
            return (c.text or "").strip()
    return None


def _get(path: str) -> bytes | None:
    for base in get_geoserver_candidates():
        try:
            r = requests.get(f"{base}/{path}", timeout=20)
            if r.ok:
                return r.content
        except requests.RequestException:
            continue
    return None


def _wms_layers(ws: str) -> list[dict]:
    content = _get(f"{ws}/wms?service=WMS&version=1.1.1&request=GetCapabilities")
    if not content:
        return []
    root = ET.fromstring(content)
    out = []
    for layer in root.iter():
        if _local(layer.tag) != "Layer":
            continue
        name = _child_text(layer, "Name")
        if not name or _children(layer, "Layer"):  # skip the root group
            continue
        bbox = None
        for b in _children(layer, "LatLonBoundingBox"):
            try:
                bbox = [float(b.get(k)) for k in ("minx", "miny", "maxx", "maxy")]
            except (TypeError, ValueError):
                bbox = None
        out.append({"name": name.split(":", 1)[-1], "title": _child_text(layer, "Title") or name, "bbox": bbox})
    return out


def _wfs_names(ws: str) -> set[str]:
    content = _get(f"{ws}/wfs?service=WFS&version=1.1.0&request=GetCapabilities")
    if not content:
        return set()
    root = ET.fromstring(content)
    return {
        (_child_text(ft, "Name") or "").split(":", 1)[-1]
        for ft in root.iter() if _local(ft.tag) == "FeatureType"
    }


def _media_index() -> dict[tuple[str, str], Path]:
    """Map (workspace, lowercase layer_name) to the underlying file in backend/media."""
    index: dict[tuple[str, str], Path] = {}
    zip_dirs = [
        MEDIA_DIR / "gwa_data" / "shp_zip",
        MEDIA_DIR / "shape_file" / "nirmal",
        MEDIA_DIR / "shape_file" / "jan",
    ]
    for d in zip_dirs:
        if d.exists():
            for p in d.glob("*.zip"):
                index.setdefault(("dss_vector", p.stem.lower()), p)
                try:
                    with zipfile.ZipFile(p) as zf:
                        for member in zf.namelist():
                            if member.lower().endswith(".shp"):
                                index[("dss_vector", Path(member).stem.lower())] = p
                except zipfile.BadZipFile:
                    pass

    tiff_dirs = [
        MEDIA_DIR / "files" / "aviral" / "Rainfall",
        MEDIA_DIR / "files" / "aviral" / "Recharge",
        MEDIA_DIR / "files" / "aviral" / "slope",
        MEDIA_DIR / "files" / "aviral" / "flow_direction",
        MEDIA_DIR / "files" / "aviral" / "river_flow",
        MEDIA_DIR / "files" / "aviral" / "drain_flow",
        MEDIA_DIR / "files" / "aviral" / "channel",
        MEDIA_DIR / "files" / "nirmal",
        MEDIA_DIR / "files" / "arth",
        MEDIA_DIR / "files" / "gyan",
        MEDIA_DIR / "files" / "jeevant",
        MEDIA_DIR / "files" / "jan",
    ]
    for d in tiff_dirs:
        if d.exists():
            folder = d.name.lower()
            for p in d.glob("*.tif"):
                name = p.stem if folder in ("rainfall", "recharge") else f"{folder}_{p.stem}"
                index[("dss_raster", name.lower())] = p

    stp_csvs = [
        MEDIA_DIR / "Rajat_data" / "csv_file_stp" / "stp_suitability_visual_raster.csv",
        MEDIA_DIR / "Rajat_data" / "csv_file_stp" / "stp_priority_visual_raster.csv",
        MEDIA_DIR / "Rajat_data" / "csv_file_stp" / "gwz_visual.csv",
        MEDIA_DIR / "Rajat_data" / "csv_file_stp" / "gwpl_visual.csv",
        MEDIA_DIR / "Rajat_data" / "csv_file_stp" / "mar_suitability_visual_raster.csv",
    ]
    for cp in stp_csvs:
        if not cp.exists():
            continue
        with open(cp, newline="", encoding="utf-8") as f:
            for row in csv.DictReader(f):
                ln = (row.get("layer_name") or "").strip().lower()
                fp = MEDIA_DIR / (row.get("file_path") or "").strip().removeprefix("media/")
                if ln and fp.exists():
                    index[("raster_work", ln)] = fp
    return index


def list_layers(force: bool = False) -> list[dict]:
    if not force and _cache["layers"] is not None and time.time() - _cache["at"] < CACHE_SECONDS:
        return _cache["layers"]
    media_files = _media_index()
    layers = []
    for ws, group in WORKSPACES.items():
        try:
            vectors = _wfs_names(ws)
            for item in _wms_layers(ws):
                kind = "vector" if item["name"] in vectors else "raster"
                file_path = media_files.get((ws, item["name"].lower()))
                size_bytes = None
                original_filename = None
                created_at = None
                if file_path is not None:
                    try:
                        st = file_path.stat()
                        size_bytes = st.st_size
                        original_filename = file_path.name
                        created_at = datetime.fromtimestamp(st.st_mtime, tz=timezone.utc).isoformat()
                    except OSError:
                        pass
                layers.append({
                    "id": f"{ws}:{item['name']}",
                    "source": "geoserver",
                    "workspace": ws,
                    "group": group,
                    "name": item["name"],
                    "layer": f"{ws}:{item['name']}",
                    "title": item["title"],
                    "kind": kind,
                    "bbox": item["bbox"],
                    "size_bytes": size_bytes,
                    "original_filename": original_filename,
                    "created_at": created_at,
                })
        except ET.ParseError as exc:
            logger.warning("GeoServer capabilities for %s could not be read: %s", ws, exc)
    layers.sort(key=lambda l: (l["workspace"], l["title"].lower()))
    _cache.update(at=time.time(), layers=layers)
    return layers


def find_layer(layer: str) -> dict:
    ws = layer.split(":", 1)[0]
    if ws not in WORKSPACES:
        raise JsonError(400, detail=f"Unknown workspace '{ws}'")
    for item in list_layers():
        if item["layer"] == layer:
            return item
    # capabilities may be stale; try once more before giving up
    for item in list_layers(force=True):
        if item["layer"] == layer:
            return item
    raise JsonError(404, detail=f"Layer {layer} not found on GeoServer")


# ---------------- reading ----------------
def read_vector(item: dict) -> gpd.GeoDataFrame:
    try:
        fc = fetch_vector_layer_geojson(item["name"], workspace=item["workspace"], timeout=120)
    except requests.RequestException as exc:
        raise JsonError(502, detail=f"GeoServer did not return {item['layer']}: {exc}")
    features = fc.get("features") or []
    if not features:
        return gpd.GeoDataFrame({"geometry": []}, geometry="geometry", crs="EPSG:4326")
    return gpd.GeoDataFrame.from_features(features, crs="EPSG:4326")


def _full_coverage(layer: str) -> bytes | None:
    """The whole coverage at native resolution via WCS (no subset: projected rasters have no Lat/Long axes)."""
    for base in get_geoserver_candidates():
        try:
            r = requests.get(
                f"{base}/ows?service=WCS&version=2.0.1&request=GetCoverage&coverageId={layer}&format=image/tiff",
                timeout=180,
            )
            if r.ok and r.content[:4] in (b"II*\x00", b"MM\x00*", b"II+\x00", b"MM\x00+"):
                return r.content
        except requests.RequestException:
            continue
    return None


def read_raster(item: dict) -> bytes:
    content = _full_coverage(item["layer"])
    if content:
        return content
    if not item.get("bbox"):
        raise JsonError(502, detail=f"GeoServer did not return {item['layer']}")
    try:
        return fetch_coverage_tiff(item["layer"], tuple(item["bbox"]))
    except requests.RequestException as exc:
        raise JsonError(502, detail=f"GeoServer did not return {item['layer']}: {exc}")


def clip_raster_bytes(tiff: bytes, geom) -> tuple[bytes, dict]:
    with MemoryFile(tiff) as mem, mem.open() as src:
        shapes = reproject_geometries([mapping(geom)], src.crs)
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
    }
    with MemoryFile() as out_mem:
        with out_mem.open(**profile) as out:
            out.write(clipped)
        return out_mem.read(), stats


def clip_geoserver_raster(item: dict, geom) -> tuple[bytes, dict]:
    tiff = _full_coverage(item["layer"])
    if tiff is None:
        try:
            tiff = fetch_coverage_tiff(item["layer"], tuple(geom.bounds))
        except requests.RequestException as exc:
            raise JsonError(502, detail=f"GeoServer did not return {item['layer']}: {exc}")
    return clip_raster_bytes(tiff, geom)
