"""Tests for Phase 1-3 upgrades: healthchecks, HttpOnly cookies, audit log, Celery dispatch, TileJSON, and summary."""
from pathlib import Path
from types import SimpleNamespace

from fastapi import BackgroundTasks

from app.api.service.auth import auth_service
from app.api.service.datasets import dataset_service, object_storage
from app.database.models import Dataset, User
from app.database.models.model_audit import AuditLog
from app.database.models.model_dataset import KIND_RASTER, KIND_TABLE, STATUS_READY
from app.tasks import dataset_tasks


def test_health_liveness(client):
    res = client.get("/api/health")
    assert res.status_code == 200
    body = res.json()
    assert body["status"] == "ok"
    assert "environment" in body


def test_httponly_cookie_auth_login_refresh_and_logout(client, db_session):
    user = User(
        email="cookieuser@example.com",
        hashed_password=auth_service.hash_password("CookiePass@123"),
        full_name="Cookie User",
        role="user",
        is_active=True,
    )
    db_session.add(user)
    db_session.commit()

    login_res = client.post(
        "/api/auth/login",
        json_body={"email": "cookieuser@example.com", "password": "CookiePass@123", "portal": "user"},
    )
    assert login_res.status_code == 200
    cookies_joined = "\n".join(login_res.set_cookies)
    assert "dss_access_token=" in cookies_joined
    assert "HttpOnly" in cookies_joined
    assert "dss_refresh_token=" in cookies_joined
    assert "dss_role=user" in cookies_joined

    body = login_res.json()
    # Authenticate /me purely via HttpOnly cookie without Authorization header
    me_res = client.get("/api/auth/me", headers={"Cookie": f"dss_access_token={body['access_token']}"})
    assert me_res.status_code == 200
    assert me_res.json()["email"] == "cookieuser@example.com"

    # Refresh purely via HttpOnly refresh cookie
    refresh_res = client.post(
        "/api/auth/refresh",
        json_body={},
        headers={"Cookie": f"dss_refresh_token={body['refresh_token']}"},
    )
    assert refresh_res.status_code == 200
    assert "access_token" in refresh_res.json()

    # Logout clears cookies even without auth header
    logout_res = client.post("/api/auth/logout")
    assert logout_res.status_code == 200
    assert any("dss_access_token=\"\"" in c or "Max-Age=0" in c for c in logout_res.set_cookies)


def test_audit_log_records_login_and_requires_superuser(client, db_session):
    normal = User(
        email="audituser@example.com",
        hashed_password=auth_service.hash_password("UserPass@123"),
        full_name="Audit User",
        role="user",
        is_active=True,
    )
    admin = User(
        email="auditadmin@example.com",
        hashed_password=auth_service.hash_password("AdminPass@123"),
        full_name="Audit Admin",
        role="superuser",
        is_active=True,
    )
    db_session.add_all([normal, admin])
    db_session.commit()

    client.post(
        "/api/auth/login",
        json_body={"email": "audituser@example.com", "password": "UserPass@123", "portal": "user"},
    )
    rows = db_session.query(AuditLog).all()
    assert any(r.action == "auth_login" and r.actor_email == "audituser@example.com" for r in rows)

    user_tokens = auth_service.Auth_service.tokens(normal)
    denied = client.get("/api/audit", headers={"Authorization": f"Bearer {user_tokens['access_token']}"})
    assert denied.status_code == 403

    admin_tokens = auth_service.Auth_service.tokens(admin)
    allowed = client.get("/api/audit", headers={"Authorization": f"Bearer {admin_tokens['access_token']}"})
    assert allowed.status_code == 200
    assert len(allowed.json()) >= 1


def test_dispatch_dataset_processing_uses_celery_or_fallback(monkeypatch):
    bg = BackgroundTasks()
    monkeypatch.setattr(dataset_tasks, "Settings", lambda: SimpleNamespace(USE_CELERY_WORKER=False))
    assert dataset_tasks.dispatch_dataset_processing(42, bg) == "background"
    assert len(bg.tasks) == 1

    called = []
    monkeypatch.setattr(dataset_tasks, "Settings", lambda: SimpleNamespace(USE_CELERY_WORKER=True))
    monkeypatch.setattr(dataset_tasks.process_dataset_task, "delay", lambda did: called.append(did))
    assert dataset_tasks.dispatch_dataset_processing(99, BackgroundTasks()) == "celery"
    assert called == [99]


def test_dataset_summary_and_tilejson_endpoints(client, db_session, tmp_media, monkeypatch):
    csv_path = tmp_media / "datasets" / "stations.csv"
    csv_path.write_text("station,ph,flow\nS1,7.2,120\nS2,7.8,180\n", encoding="utf-8")

    table_ds = Dataset(
        title="River Quality",
        category="nirmal",
        kind=KIND_TABLE,
        source_format="csv",
        original_filename="stations.csv",
        file_hash="hash_table_1",
        size_bytes=csv_path.stat().st_size,
        source_path=str(csv_path),
        file_path=str(csv_path),
        status=STATUS_READY,
        feature_count=2,
        info={},
    )
    raster_ds = Dataset(
        title="DEM",
        category="aviral",
        kind=KIND_RASTER,
        source_format="geotiff",
        original_filename="dem.tif",
        file_hash="hash_raster_1",
        size_bytes=1024,
        source_path=str(tmp_media / "datasets" / "dem.tif"),
        file_path=str(tmp_media / "datasets" / "dem.tif"),
        status=STATUS_READY,
        bbox=[82.0, 25.0, 83.0, 26.0],
        geoserver_layer="dss_uploads:ds_99",
        info={"object_storage": {"s3_uri": "s3://slcr-datasets/datasets/aviral/99/dem.tif"}},
    )
    db_session.add_all([table_ds, raster_ds])
    db_session.commit()
    db_session.refresh(table_ds)
    db_session.refresh(raster_ds)

    summary_res = client.get(f"/api/datasets/{table_ds.id}/summary")
    assert summary_res.status_code == 200
    s_body = summary_res.json()
    assert s_body["row_count"] == 2
    ph_col = next(c for c in s_body["columns"] if c["name"] == "ph")
    assert ph_col["min"] == 7.2
    assert ph_col["max"] == 7.8

    monkeypatch.setattr(
        dataset_service,
        "Settings",
        lambda: SimpleNamespace(
            TITILER_URL="http://localhost:8082",
            MARTIN_URL="",
            GEOSERVER_EX_URL="http://localhost:9090/geoserver",
        ),
    )
    tile_res = client.get(f"/api/datasets/{raster_ds.id}/tilejson")
    assert tile_res.status_code == 200
    t_body = tile_res.json()
    assert t_body["provider"] == "titiler"
    assert "http://localhost:8082/cog/tiles/" in t_body["tiles"][0]


def test_object_storage_noop_when_unconfigured(monkeypatch, tmp_path):
    monkeypatch.setattr(
        object_storage,
        "Settings",
        lambda: SimpleNamespace(
            OBJECT_STORAGE_ENDPOINT="",
            OBJECT_STORAGE_ACCESS_KEY="",
            OBJECT_STORAGE_SECRET_KEY="",
            OBJECT_STORAGE_BUCKET="slcr-datasets",
            OBJECT_STORAGE_SECURE=False,
        ),
    )
    sample = tmp_path / "demo.tif"
    sample.write_bytes(b"tif")
    res = object_storage.mirror_file(sample, object_storage.object_key(1, "aviral", "demo.tif"))
    assert res == {"mirrored": False, "reason": "not_configured"}


def test_nas_status_handles_host_down_oserror(monkeypatch, tmp_media):
    def _boom(self):
        raise OSError(112, "Host is down")

    monkeypatch.setattr(Path, "exists", _boom)
    status = dataset_service.Dataset_service.nas_status()
    assert status["connected"] is False
    assert "Host is down" in status["message"] or "not mounted" in status["message"]
