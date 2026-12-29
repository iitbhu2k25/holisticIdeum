"""Write datasets (or clipped parts of them) out in the format a user asks to download.

Every writer puts its output in a fresh temporary folder and returns the file path; the route
streams it with FileResponse and deletes the folder afterwards, so a large layer is never held
in memory as one bytes object.
"""
import re
import shutil
import tempfile
import zipfile
from pathlib import Path

import geopandas as gpd
import pandas as pd

from app.api.exception.exceptions import JsonError

VECTOR_FORMATS = {
    "geojson": ("GeoJSON", ".geojson", "application/geo+json"),
    "gpkg": ("GeoPackage", ".gpkg", "application/geopackage+sqlite3"),
    "shp": ("Shapefile (zip)", ".zip", "application/zip"),
    "kml": ("KML", ".kml", "application/vnd.google-earth.kml+xml"),
    "parquet": ("GeoParquet", ".parquet", "application/vnd.apache.parquet"),
    "csv": ("CSV (WKT geometry)", ".csv", "text/csv"),
    "xlsx": ("Excel", ".xlsx", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"),
}
RASTER_FORMATS = {
    "tif": ("GeoTIFF", ".tif", "image/tiff"),
}
TABLE_FORMATS = {
    "csv": ("CSV", ".csv", "text/csv"),
    "xlsx": ("Excel", ".xlsx", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"),
    "json": ("JSON", ".json", "application/json"),
    "parquet": ("Parquet", ".parquet", "application/vnd.apache.parquet"),
}
EXCEL_MAX_ROWS = 1_048_575


def formats_for(kind: str) -> dict:
    return {"raster": RASTER_FORMATS, "vector": VECTOR_FORMATS, "table": TABLE_FORMATS}.get(kind, {})


def format_choices(kind: str) -> list[dict]:
    return [{"key": k, "label": v[0]} for k, v in formats_for(kind).items()]


def safe_name(title: str) -> str:
    name = re.sub(r"[^\w\-. ]+", "_", title or "data").strip(" ._")
    return (name or "data")[:120]


def new_tempdir() -> Path:
    return Path(tempfile.mkdtemp(prefix="dss_export_"))


def cleanup(path: Path):
    shutil.rmtree(path, ignore_errors=True)


def _check(kind: str, fmt: str) -> tuple[str, str, str]:
    choices = formats_for(kind)
    if fmt not in choices:
        raise JsonError(400, detail=f"Cannot export {kind} data as '{fmt}'", formats=list(choices))
    return choices[fmt]


def write_vector(gdf: gpd.GeoDataFrame, fmt: str, title: str) -> tuple[Path, str, str]:
    """Returns (file, download name, media type). The file lives in its own temp folder."""
    _, ext, media = _check("vector", fmt)
    base = safe_name(title)
    tmp = new_tempdir()
    out = tmp / f"{base}{ext}"
    try:
        if gdf.crs is None:
            gdf = gdf.set_crs("EPSG:4326")
        if fmt == "geojson":
            gdf.to_crs("EPSG:4326").to_file(out, driver="GeoJSON", engine="pyogrio")
        elif fmt == "gpkg":
            gdf.to_file(out, layer="data", driver="GPKG", engine="pyogrio")
        elif fmt == "kml":
            gdf.to_crs("EPSG:4326").to_file(out, driver="KML", engine="pyogrio")
        elif fmt == "parquet":
            try:
                gdf.to_crs("EPSG:4326").to_parquet(out)
            except ImportError as exc:
                raise JsonError(501, detail=f"GeoParquet export requires pyarrow: {exc}")
        elif fmt == "shp":
            shp_dir = tmp / "shp"
            shp_dir.mkdir()
            gdf.to_file(shp_dir / f"{base}.shp", driver="ESRI Shapefile", engine="pyogrio")
            with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as zf:
                for part in shp_dir.iterdir():
                    zf.write(part, part.name)
        elif fmt in ("csv", "xlsx"):
            df = pd.DataFrame(gdf.drop(columns=gdf.geometry.name))
            df["geometry_wkt"] = gdf.geometry.to_wkt()
            _write_table(df, fmt, out)
        return out, out.name, media
    except JsonError:
        cleanup(tmp)
        raise
    except Exception as exc:
        cleanup(tmp)
        raise JsonError(500, detail=f"Could not write {fmt}: {exc}")


def _write_table(df: pd.DataFrame, fmt: str, out: Path):
    if fmt == "csv":
        df.to_csv(out, index=False)
    elif fmt == "xlsx":
        if len(df) > EXCEL_MAX_ROWS:
            raise JsonError(400, detail="Too many rows for Excel; download as CSV instead")
        df.to_excel(out, index=False)
    elif fmt == "json":
        df.to_json(out, orient="records", date_format="iso")
    elif fmt == "parquet":
        try:
            df.to_parquet(out, index=False)
        except ImportError as exc:
            raise JsonError(501, detail=f"Parquet export requires pyarrow: {exc}")


def write_table(df: pd.DataFrame, fmt: str, title: str) -> tuple[Path, str, str]:
    _, ext, media = _check("table", fmt)
    tmp = new_tempdir()
    out = tmp / f"{safe_name(title)}{ext}"
    try:
        _write_table(df, fmt, out)
    except Exception:
        cleanup(tmp)
        raise
    return out, out.name, media


def write_bytes(content: bytes, filename: str) -> Path:
    tmp = new_tempdir()
    out = tmp / filename
    out.write_bytes(content)
    return out
