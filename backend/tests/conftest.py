"""Shared pytest fixtures: isolated SQLite DB, temp media/NAS dirs, and zero-dep ASGI client."""
import asyncio
from dataclasses import dataclass
import json
from pathlib import Path
import uuid

import pytest
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.api.service.auth import user_sync
from app.api.service.datasets import catalog, dataset_service, geoserver_publish, processing
from app.api.service.holistic import geo_utils
from app.database.config.dependency import db_dependency
from app.database.models import AuditLog, Dataset, User, User_Phase_Raster, User_Session
from app.database.models.base import Base
from app.main import app


@dataclass
class ASGIResponse:
    status_code: int
    headers: dict[str, str]
    body: bytes
    set_cookies: tuple[str, ...] = ()

    def json(self):
        return json.loads(self.body.decode("utf-8"))

    @property
    def text(self) -> str:
        return self.body.decode("utf-8", errors="replace")


def _encode_multipart(
    fields: dict[str, str],
    files: list[tuple[str, str, bytes, str]],
) -> tuple[bytes, str]:
    boundary = f"----pytestboundary{uuid.uuid4().hex}"
    chunks: list[bytes] = []
    for k, v in fields.items():
        chunks.append(
            f"--{boundary}\r\n"
            f'Content-Disposition: form-data; name="{k}"\r\n\r\n'
            f"{v}\r\n".encode("utf-8")
        )
    for field_name, filename, content, ctype in files:
        chunks.append(
            f"--{boundary}\r\n"
            f'Content-Disposition: form-data; name="{field_name}"; filename="{filename}"\r\n'
            f"Content-Type: {ctype}\r\n\r\n".encode("utf-8")
            + content
            + b"\r\n"
        )
    chunks.append(f"--{boundary}--\r\n".encode("utf-8"))
    return b"".join(chunks), f"multipart/form-data; boundary={boundary}"


class ASGIClient:
    """Minimal synchronous ASGI client for FastAPI without requiring httpx."""

    def __init__(self, asgi_app):
        self.app = asgi_app

    def request(
        self,
        method: str,
        path: str,
        *,
        json_body: dict | None = None,
        data: dict[str, str] | None = None,
        files: list[tuple[str, str, bytes, str]] | None = None,
        headers: dict[str, str] | None = None,
    ) -> ASGIResponse:
        raw_path, _, query_str = path.partition("?")
        req_headers: list[tuple[bytes, bytes]] = [(b"host", b"testserver")]
        if headers:
            for k, v in headers.items():
                req_headers.append((k.lower().encode("latin-1"), v.encode("latin-1")))

        body = b""
        if json_body is not None:
            body = json.dumps(json_body).encode("utf-8")
            req_headers.append((b"content-type", b"application/json"))
        elif data is not None or files is not None:
            body, ctype = _encode_multipart(data or {}, files or [])
            req_headers.append((b"content-type", ctype.encode("latin-1")))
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

        async def _call() -> ASGIResponse:
            sent = False
            status_code = 500
            resp_headers: dict[str, str] = {}
            set_cookies: list[str] = []
            resp_chunks: list[bytes] = []

            async def receive():
                nonlocal sent
                if not sent:
                    sent = True
                    return {"type": "http.request", "body": body, "more_body": False}
                return {"type": "http.disconnect"}

            async def send(message):
                nonlocal status_code, resp_headers
                if message["type"] == "http.response.start":
                    status_code = message["status"]
                    pairs = [(k.decode("latin-1").lower(), v.decode("latin-1")) for k, v in message.get("headers", [])]
                    resp_headers = {k: v for k, v in pairs}
                    set_cookies.extend(v for k, v in pairs if k == "set-cookie")
                elif message["type"] == "http.response.body":
                    resp_chunks.append(message.get("body", b""))

            await self.app(scope, receive, send)
            return ASGIResponse(
                status_code=status_code,
                headers=resp_headers,
                body=b"".join(resp_chunks),
                set_cookies=tuple(set_cookies),
            )

        return asyncio.run(_call())

    def get(self, path: str, **kw) -> ASGIResponse:
        return self.request("GET", path, **kw)

    def post(self, path: str, **kw) -> ASGIResponse:
        return self.request("POST", path, **kw)

    def patch(self, path: str, **kw) -> ASGIResponse:
        return self.request("PATCH", path, **kw)

    def delete(self, path: str, **kw) -> ASGIResponse:
        return self.request("DELETE", path, **kw)


@pytest.fixture()
def db_session(monkeypatch):
    engine = create_engine(
        "sqlite:///:memory:",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    tables = [User.__table__, User_Session.__table__, User_Phase_Raster.__table__, Dataset.__table__, AuditLog.__table__]
    Base.metadata.create_all(bind=engine, tables=tables)
    TestingSessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)

    monkeypatch.setattr("app.database.config.session.SessionLocal", TestingSessionLocal)
    monkeypatch.setattr(processing, "SessionLocal", TestingSessionLocal)

    dep_fn = db_dependency.__metadata__[0].dependency

    def _override_db():
        s = TestingSessionLocal()
        try:
            yield s
        finally:
            s.close()

    app.dependency_overrides[dep_fn] = _override_db
    db = TestingSessionLocal()
    try:
        yield db
    finally:
        db.close()
        app.dependency_overrides.pop(dep_fn, None)
        Base.metadata.drop_all(bind=engine, tables=tables)


@pytest.fixture()
def tmp_media(tmp_path: Path, monkeypatch) -> Path:
    media = tmp_path / "media"
    (media / "datasets").mkdir(parents=True)
    (media / "user").mkdir(parents=True)
    csv_path = media / "user" / "users.csv"
    csv_path.write_text("email,password,role,full_name,active\n", encoding="utf-8")

    for mod in (geo_utils, dataset_service, catalog, geoserver_publish):
        monkeypatch.setattr(mod, "MEDIA_DIR", media)
    monkeypatch.setattr(user_sync, "MEDIA_DIR", media)
    monkeypatch.setattr(user_sync, "USERS_CSV", csv_path)
    return media


@pytest.fixture()
def client(db_session, tmp_media) -> ASGIClient:
    return ASGIClient(app)
