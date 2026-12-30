"""Security, validation, and chunked-upload tests for dataset ingestion."""
import io
import zipfile

from app.api.service.auth.auth_service import Auth_service, hash_password
from app.api.service.datasets import dataset_service, geoserver_publish, upload_validator
from app.api.service.security import is_trusted_origin, reset_in_memory_limiters
from app.database.models import AuditLog, Dataset, User


def _create_user(db_session, email: str, role: str = "superuser") -> tuple[User, dict[str, str]]:
    user = User(
        email=email,
        hashed_password=hash_password("Password123"),
        full_name="Admin" if role == "superuser" else "User",
        role=role,
        is_active=True,
    )
    db_session.add(user)
    db_session.commit()
    db_session.refresh(user)
    token = Auth_service.tokens(user)["access_token"]
    return user, {"Authorization": f"Bearer {token}"}


def _mock_nas(monkeypatch, media_dir):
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


def _send_raw_request(client, method: str, path: str, body: bytes, headers: dict[str, str]):
    import asyncio
    raw_path, _, query_str = path.partition("?")
    req_headers = [(b"host", b"testserver")]
    for k, v in headers.items():
        req_headers.append((k.lower().encode("latin-1"), v.encode("latin-1")))
    req_headers.append((b"content-length", str(len(body)).encode("latin-1")))
    scope = {
        "type": "http",
        "asgi": {"version": "3.0"},
        "http_version": "1.1",
        "method": method.upper(),
        "scheme": "http",
        "path": raw_path,
        "raw_path": raw_path.encode("latin-1"),
        "query_string": query_str.encode("latin-1"),
        "headers": req_headers,
        "client": ("127.0.0.1", 50000),
        "server": ("testserver", 80),
    }

    async def _call():
        sent = False
        status_code = 500
        resp_headers = {}
        chunks = []

        async def receive():
            nonlocal sent
            if not sent:
                sent = True
                return {"type": "http.request", "body": body, "more_body": False}
            return {"type": "http.disconnect"}

        async def send(msg):
            nonlocal status_code, resp_headers
            if msg["type"] == "http.response.start":
                status_code = msg["status"]
                resp_headers = {k.decode("latin-1").lower(): v.decode("latin-1") for k, v in msg.get("headers", [])}
            elif msg["type"] == "http.response.body":
                chunks.append(msg.get("body", b""))

        await client.app(scope, receive, send)
        return status_code, resp_headers, b"".join(chunks)

    return asyncio.run(_call())


def test_filename_extension_and_double_extension_validation():
    assert upload_validator.validate_filename_and_ext("lulc_2025.tif") == ("lulc_2025.tif", ".tif")
    assert upload_validator.validate_filename_and_ext("report.pdf", declared_mime="application/pdf") == ("report.pdf", ".pdf")

    for bad in ("shell.sh", "malware.exe", "exploit.php", "page.html", "xss.svg", "payload.php.pdf", "fake.exe.tif"):
        try:
            upload_validator.validate_filename_and_ext(bad)
            raise AssertionError(f"Expected rejection for {bad}")
        except Exception as exc:
            assert getattr(exc, "status_code", None) == 400


def test_magic_byte_validation_blocks_spoofed_files():
    upload_validator.validate_magic_bytes(b"II*\x00\x08\x00\x00\x00", ".tif", "real.tif")
    upload_validator.validate_magic_bytes(b"II+\x00\x08\x00\x00\x00", ".tif", "big.tif")
    upload_validator.validate_magic_bytes(b"%PDF-1.7\n", ".pdf", "real.pdf")

    for data, ext in (
        (b"MZ\x90\x00fake-exe", ".tif"),
        (b"\x7fELFfake-bin", ".pdf"),
        (b"not a tiff at all", ".tif"),
        (b"<html><script>alert(1)</script></html>", ".csv"),
    ):
        try:
            upload_validator.validate_magic_bytes(data, ext, f"spoof{ext}")
            raise AssertionError(f"Expected magic byte rejection for {ext}")
        except Exception as exc:
            assert getattr(exc, "status_code", None) == 400


def test_zip_slip_and_executable_inside_zip_rejected(tmp_path):
    bad_zip = tmp_path / "slip.zip"
    with zipfile.ZipFile(bad_zip, "w") as zf:
        zf.writestr("../evil.shp", b"\x00\x00\x27\x0a")
    try:
        upload_validator.validate_zip_archive(bad_zip, require_shapefile=True, filename="slip.zip")
        raise AssertionError("Expected zip-slip rejection")
    except Exception as exc:
        assert getattr(exc, "status_code", None) == 400

    exe_zip = tmp_path / "exe.zip"
    with zipfile.ZipFile(exe_zip, "w") as zf:
        zf.writestr("dropper.exe", b"MZtest")
    try:
        upload_validator.validate_zip_archive(exe_zip, require_shapefile=False, filename="exe.zip")
        raise AssertionError("Expected executable-in-zip rejection")
    except Exception as exc:
        assert getattr(exc, "status_code", None) == 400


def test_chunked_upload_end_to_end_and_security(client, db_session, tmp_media, monkeypatch):
    reset_in_memory_limiters()
    _mock_nas(monkeypatch, tmp_media)
    monkeypatch.setattr(geoserver_publish, "publish_raster", lambda *a, **kw: "dss_uploads:test")

    admin1, h1 = _create_user(db_session, "chunk_admin1@example.com", role="superuser")
    _, h2 = _create_user(db_session, "chunk_admin2@example.com", role="superuser")

    payload = b"%PDF-1.4\n" + (b"X" * 1024) + b"\n%%EOF"
    part1, part2 = payload[:500], payload[500:]

    # 1. Init session
    init = client.post(
        "/api/datasets/upload/init",
        headers=h1,
        json_body={
            "category": "aviral",
            "criterion": "Rainfall",
            "title": "Chunked Report",
            "description": "Uploaded in two parts",
            "uploader_name": "Anas",
            "files": [{"filename": "report.pdf", "size_bytes": len(payload), "content_type": "application/pdf"}],
        },
    )
    assert init.status_code == 201
    upload_id = init.json()["upload_id"]

    # 2. Another admin cannot hijack this upload session
    code, _, _ = _send_raw_request(
        client,
        "PUT",
        f"/api/datasets/upload/{upload_id}/chunk?file_index=0&offset=0",
        part1,
        {**h2, "Content-Type": "application/octet-stream"},
    )
    assert code == 403

    # 3. Upload chunk 1 & chunk 2
    code1, _, _ = _send_raw_request(
        client,
        "PUT",
        f"/api/datasets/upload/{upload_id}/chunk?file_index=0&offset=0",
        part1,
        {**h1, "Content-Type": "application/octet-stream"},
    )
    assert code1 == 200
    code2, _, _ = _send_raw_request(
        client,
        "PUT",
        f"/api/datasets/upload/{upload_id}/chunk?file_index=0&offset={len(part1)}",
        part2,
        {**h1, "Content-Type": "application/octet-stream"},
    )
    assert code2 == 200

    # 4. Complete session
    done = client.post(f"/api/datasets/upload/{upload_id}/complete", headers=h1)
    assert done.status_code == 202
    ds_id = done.json()["id"]
    assert db_session.get(Dataset, ds_id) is not None
    assert db_session.query(AuditLog).filter(AuditLog.action == "dataset_upload").count() >= 1

    # 5. Spoofed magic bytes fail immediately on chunk 0
    bad_init = client.post(
        "/api/datasets/upload/init",
        headers=h1,
        json_body={
            "category": "aviral",
            "title": "Spoofed TIFF",
            "uploader_name": "Anas",
            "files": [{"filename": "fake.tif", "size_bytes": 16, "content_type": "image/tiff"}],
        },
    )
    assert bad_init.status_code == 201
    bad_id = bad_init.json()["upload_id"]
    bad_code, _, _ = _send_raw_request(
        client,
        "PUT",
        f"/api/datasets/upload/{bad_id}/chunk?file_index=0&offset=0",
        b"MZ\x90\x00123456789012",
        {**h1, "Content-Type": "application/octet-stream"},
    )
    assert bad_code == 400


def test_untrusted_origin_blocked_by_csrf_guard(client):
    assert is_trusted_origin("https://holistic.slcrdss.in") is True
    assert is_trusted_origin("https://evil-attacker.example.com") is False

    res = client.post(
        "/api/datasets/upload/init",
        headers={"Origin": "https://evil-attacker.example.com"},
        json_body={
            "category": "aviral",
            "title": "CSRF attempt",
            "uploader_name": "Mallory",
            "files": [{"filename": "a.pdf", "size_bytes": 10}],
        },
    )
    assert res.status_code == 403
    assert "untrusted origin" in res.json()["detail"].lower()
