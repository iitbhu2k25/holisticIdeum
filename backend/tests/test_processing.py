"""Unit tests for raster/CSV processing and catalog zip-stem indexing."""
from pathlib import Path
import zipfile

import numpy as np
import rasterio
from rasterio.transform import from_origin

from app.api.service.datasets import catalog, geoserver_publish, processing
from app.database.models import Dataset


def test_process_raster_keeps_original_stem_name(db_session, tmp_media, monkeypatch):
    monkeypatch.setattr(geoserver_publish, "publish_raster", lambda path, layer, stats: f"dss_uploads:{layer}")

    workdir = tmp_media / "datasets" / "Aviral Ganga" / "Raster" / "Slope Layer"
    workdir.mkdir(parents=True)
    src_tif = workdir / "varuna_slope.tif"
    arr = np.arange(100, dtype="float32").reshape((1, 10, 10))
    with rasterio.open(
        src_tif,
        "w",
        driver="GTiff",
        height=10,
        width=10,
        count=1,
        dtype="float32",
        crs="EPSG:4326",
        transform=from_origin(82.9, 25.4, 0.01, 0.01),
    ) as dst:
        dst.write(arr)

    ds = Dataset(
        title="Slope Layer",
        category="aviral",
        kind="raster",
        source_format="geotiff",
        original_filename="varuna_slope.tif",
        file_hash="abc123raster",
        size_bytes=src_tif.stat().st_size,
        source_path=str(src_tif),
    )
    db_session.add(ds)
    db_session.commit()

    processing.process_dataset(ds.id)
    db_session.refresh(ds)

    assert ds.status == "ready"
    assert Path(ds.file_path).name == "varuna_slope.tif"
    assert Path(ds.file_path).exists()
    assert ds.info["stats"]["min"] == 0.0
    assert ds.info["stats"]["max"] == 99.0


def test_process_csv_points_and_table(db_session, tmp_media, monkeypatch):
    monkeypatch.setattr(geoserver_publish, "publish_vector", lambda gpkg, layer, tbl: f"dss_uploads:{layer}")
    monkeypatch.setattr(processing, "fetch_area_geojson", lambda: {"features": []})

    pts_dir = tmp_media / "datasets" / "Nirmal Ganga" / "Vector" / "Points CSV"
    pts_dir.mkdir(parents=True)
    pts_csv = pts_dir / "samples.csv"
    pts_csv.write_text("site,lat,lon,ph\nS1,25.31,82.97,7.2\nS2,25.32,82.99,7.4\n", encoding="utf-8")

    ds_pts = Dataset(
        title="Points CSV",
        category="nirmal",
        kind="vector",
        source_format="csv",
        original_filename="samples.csv",
        file_hash="csvpts1",
        size_bytes=pts_csv.stat().st_size,
        source_path=str(pts_csv),
    )
    db_session.add(ds_pts)
    db_session.commit()

    processing.process_dataset(ds_pts.id)
    db_session.refresh(ds_pts)
    assert ds_pts.status == "ready"
    assert ds_pts.kind == "vector"
    assert ds_pts.feature_count == 2
    assert ds_pts.info["csv_mode"] == "points"

    tbl_dir = tmp_media / "datasets" / "Jan Ganga" / "Table" / "Plain Table"
    tbl_dir.mkdir(parents=True)
    tbl_csv = tbl_dir / "summary.csv"
    tbl_csv.write_text("item,count\nWells,12\nPonds,8\n", encoding="utf-8")

    ds_tbl = Dataset(
        title="Plain Table",
        category="jan",
        kind="vector",
        source_format="csv",
        original_filename="summary.csv",
        file_hash="csvtbl1",
        size_bytes=tbl_csv.stat().st_size,
        source_path=str(tbl_csv),
    )
    db_session.add(ds_tbl)
    db_session.commit()

    processing.process_dataset(ds_tbl.id)
    db_session.refresh(ds_tbl)
    assert ds_tbl.status == "ready"
    assert ds_tbl.kind == "table"
    assert ds_tbl.feature_count == 2


def test_catalog_media_index_resolves_zip_internal_shp_stem(tmp_media):
    shp_zip_dir = tmp_media / "gwa_data" / "shp_zip"
    shp_zip_dir.mkdir(parents=True)

    with zipfile.ZipFile(shp_zip_dir / "Stretches.zip", "w") as zf:
        zf.writestr("Stretches2.shp", b"dummy")
    with zipfile.ZipFile(shp_zip_dir / "Stretches1.zip", "w") as zf:
        zf.writestr("Stretches.shp", b"dummy")

    idx = catalog._media_index()
    assert idx[("dss_vector", "stretches2")].name == "Stretches.zip"
    assert idx[("dss_vector", "stretches")].name == "Stretches1.zip"
