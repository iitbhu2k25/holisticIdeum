"""Unit and integration tests for NAS status, folder naming, description.txt, shapefile rules, permissions, and soft-delete."""
import io
from pathlib import Path
import zipfile

import geopandas as gpd
from shapely.geometry import Point

from app.api.service.auth.auth_service import Auth_service, hash_password
from app.api.service.datasets import dataset_service, geoserver_publish, processing
from app.database.models import Dataset, User


def _create_user(db_session, email: str, role: str = "user", active: bool = True) -> tuple[User, dict[str, str]]:
    user = User(
        email=email,
        hashed_password=hash_password("Password123"),
        full_name="Data Admin" if role == "superuser" else "User",
        role=role,
        is_active=active,
    )
    db_session.add(user)
    db_session.commit()
    db_session.refresh(user)
    token = Auth_service.tokens(user)["access_token"]
    return user, {"Authorization": f"Bearer {token}"}


def _make_shapefile_parts(tmp_path: Path, stem: str = "stations") -> dict[str, bytes]:
    shp_dir = tmp_path / f"gen_{stem}"
    shp_dir.mkdir(exist_ok=True)
    gdf = gpd.GeoDataFrame(
        {"name": ["Station A", "Station B"], "val": [1.5, 2.5]},
        geometry=[Point(82.97, 25.31), Point(83.01, 25.33)],
        crs="EPSG:4326",
    )
    shp_path = shp_dir / f"{stem}.shp"
    gdf.to_file(shp_path, driver="ESRI Shapefile", engine="pyogrio")
    (shp_dir / f"{stem}.cpg").write_text("UTF-8", encoding="utf-8")
    return {
        ext: (shp_dir / f"{stem}{ext}").read_bytes()
        for ext in (".cpg", ".dbf", ".shp", ".prj", ".shx")
    }


def _make_shapefile_zip(parts: dict[str, bytes], stem: str = "stations", omit: set[str] | None = None) -> bytes:
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as zf:
        for ext, data in parts.items():
            if omit and ext in omit:
                continue
            zf.writestr(f"{stem}{ext}", data)
    return buf.getvalue()


def _mock_nas_connected(monkeypatch, media_dir: Path):
    monkeypatch.setattr(
        dataset_service.Dataset_service,
        "nas_status",
        staticmethod(lambda: {
            "connected": True,
            "share": "//iit_bhu.local/holistic_database",
            "mounted_device": "//172.16.32.35/holistic_database",
            "mount_point": str(media_dir / "datasets"),
            "fstype": "cifs",
            "writable": True,
            "free_bytes": 10**12,
            "total_bytes": 2 * 10**12,
            "message": "Connected to //iit_bhu.local/holistic_database",
        }),
    )


def test_safe_fs_name_and_shp_stem():
    assert dataset_service._safe_fs_name("Base / Common Data", "fallback") == "Base - Common Data"
    assert dataset_service._safe_fs_name("a/b:c*d?e<f>g|h", "fallback") == "a_b_c_d_e_f_g_h"
    assert dataset_service._safe_fs_name("...", "fallback") == "fallback"
    assert dataset_service._shp_base_stem("rivers.shp.xml") == ("rivers", ".xml")
    assert dataset_service._shp_base_stem("rivers.dbf") == ("rivers", ".dbf")


def test_nas_disconnected_blocks_upload(client, db_session, tmp_media):
    _, admin_headers = _create_user(db_session, "admin@example.com", role="superuser")
    status_res = client.get("/api/datasets/nas-status", headers=admin_headers)
    assert status_res.status_code == 200
    assert status_res.json()["connected"] is False

    upload_res = client.post(
        "/api/datasets/upload",
        headers=admin_headers,
        data={"category": "aviral", "uploader_name": "Anas", "title": "My Report"},
        files=[("file", "report.pdf", b"%PDF-1.4 test", "application/pdf")],
    )
    assert upload_res.status_code == 503


def test_pdf_upload_folder_hierarchy_description_and_soft_delete(client, db_session, tmp_media, monkeypatch):
    _mock_nas_connected(monkeypatch, tmp_media)
    monkeypatch.setattr(geoserver_publish, "unpublish", lambda *a, **kw: None)

    admin1, h1 = _create_user(db_session, "admin1@example.com", role="superuser")
    _, h2 = _create_user(db_session, "admin2@example.com", role="superuser")
    _, user_headers = _create_user(db_session, "viewer@example.com", role="user")

    # Missing title rejected
    no_title = client.post(
        "/api/datasets/upload",
        headers=h1,
        data={"category": "aviral", "uploader_name": "Admin One", "title": "   "},
        files=[("file", "report.pdf", b"%PDF-1.4 test", "application/pdf")],
    )
    assert no_title.status_code == 400

    # Normal user forbidden from upload and nas-status
    assert client.get("/api/datasets/nas-status", headers=user_headers).status_code == 403
    assert client.post(
        "/api/datasets/upload",
        headers=user_headers,
        data={"category": "aviral", "uploader_name": "Viewer", "title": "Blocked"},
        files=[("file", "report.pdf", b"%PDF-1.4 test", "application/pdf")],
    ).status_code == 403

    # Valid upload by admin1
    up = client.post(
        "/api/datasets/upload",
        headers=h1,
        data={
            "category": "aviral",
            "criterion": "Rainfall",
            "uploader_name": "Admin One",
            "title": "Monsoon Report 2026",
            "description": "Annual rainfall summary for Varuna basin.",
        },
        files=[("file", "varuna_rain_2026.pdf", b"%PDF-1.4 rain content", "application/pdf")],
    )
    assert up.status_code == 202
    ds_id = up.json()["id"]

    expected_dir = tmp_media / "datasets" / "Aviral Ganga" / "Rainfall" / "Monsoon Report 2026"
    assert (expected_dir / "varuna_rain_2026.pdf").exists()
    assert (expected_dir / "description.txt").read_text(encoding="utf-8").strip() == "Annual rainfall summary for Varuna basin."

    # Duplicate rejected
    dup = client.post(
        "/api/datasets/upload",
        headers=h1,
        data={"category": "aviral", "uploader_name": "Admin One", "title": "Duplicate"},
        files=[("file", "varuna_rain_2026.pdf", b"%PDF-1.4 rain content", "application/pdf")],
    )
    assert dup.status_code == 409

    # Normal user and other admin cannot delete
    assert client.delete(f"/api/datasets/{ds_id}", headers=user_headers).status_code == 403
    assert client.delete(f"/api/datasets/{ds_id}", headers=h2).status_code == 403

    # Uploader deletes -> soft-deleted into deleted/ folder on NAS
    deleted = client.delete(f"/api/datasets/{ds_id}", headers=h1)
    assert deleted.status_code == 200
    assert db_session.get(Dataset, ds_id) is None
    assert not expected_dir.exists()

    archived_dir = tmp_media / "datasets" / "deleted" / "Aviral Ganga" / "Rainfall" / "Monsoon Report 2026"
    assert (archived_dir / "varuna_rain_2026.pdf").exists()
    assert (archived_dir / "description.txt").exists()


def test_shapefile_zip_and_single_folder_validation(client, db_session, tmp_media, tmp_path, monkeypatch):
    _mock_nas_connected(monkeypatch, tmp_media)
    monkeypatch.setattr(geoserver_publish, "publish_vector", lambda gpkg, layer, tbl: f"dss_uploads:{layer}")

    _, admin_headers = _create_user(db_session, "shpadmin@example.com", role="superuser")
    parts = _make_shapefile_parts(tmp_path, "stations")

    # 1. Lone .shp rejected
    lone_shp = client.post(
        "/api/datasets/upload",
        headers=admin_headers,
        data={"category": "nirmal", "uploader_name": "Anas", "title": "Lone SHP"},
        files=[("file", "stations.shp", parts[".shp"], "application/octet-stream")],
    )
    assert lone_shp.status_code == 400

    # 2. Incomplete folder missing .cpg rejected
    incomplete = client.post(
        "/api/datasets/upload",
        headers=admin_headers,
        data={"category": "nirmal", "uploader_name": "Anas", "title": "Missing CPG"},
        files=[
            ("files", f"stations{ext}", parts[ext], "application/octet-stream")
            for ext in (".dbf", ".shp", ".prj", ".shx")
        ],
    )
    assert incomplete.status_code == 400
    assert ".cpg" in incomplete.json()["detail"]

    # 3. Incomplete zip missing .prj rejected
    bad_zip = _make_shapefile_zip(parts, "stations", omit={".prj"})
    bad_zip_res = client.post(
        "/api/datasets/upload",
        headers=admin_headers,
        data={"category": "nirmal", "uploader_name": "Anas", "title": "Bad Zip"},
        files=[("file", "stations.zip", bad_zip, "application/zip")],
    )
    assert bad_zip_res.status_code == 400
    assert ".prj" in bad_zip_res.json()["detail"]

    # 4. Complete 5-file shapefile folder -> stored in one folder & original download returns zip
    good_folder = client.post(
        "/api/datasets/upload",
        headers=admin_headers,
        data={"category": "nirmal", "criterion": "River Water Quality", "uploader_name": "Anas", "title": "Monitoring Stations"},
        files=[
            ("files", f"stations{ext}", parts[ext], "application/octet-stream")
            for ext in (".cpg", ".dbf", ".shp", ".prj", ".shx")
        ],
    )
    assert good_folder.status_code == 202
    ds_id = good_folder.json()["id"]

    folder = tmp_media / "datasets" / "Nirmal Ganga" / "River Water Quality" / "Monitoring Stations"
    for ext in (".cpg", ".dbf", ".shp", ".prj", ".shx"):
        assert (folder / f"stations{ext}").exists()
    assert (folder / "data.gpkg").exists()

    ds = db_session.get(Dataset, ds_id)
    assert ds.status == "ready"
    assert ds.kind == "vector"
    assert ds.feature_count == 2

    dl = client.get(f"/api/datasets/{ds_id}/download?format=original", headers=admin_headers)
    assert dl.status_code == 200
    with zipfile.ZipFile(io.BytesIO(dl.body)) as zf:
        assert set(zf.namelist()) >= {f"stations{ext}" for ext in (".cpg", ".dbf", ".shp", ".prj", ".shx")}
