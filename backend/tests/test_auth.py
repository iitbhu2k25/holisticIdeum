"""Unit and integration tests for authentication, approval flow, password reset, and users.csv sync."""
import csv

from app.api.service.auth import auth_service
from app.api.service.auth.user_sync import sync_users_from_csv, upsert_user_in_csv
from app.database.models import User


def _read_csv_rows(media_dir):
    with (media_dir / "user" / "users.csv").open(newline="", encoding="utf-8") as f:
        return list(csv.DictReader(f))


def test_password_and_jwt_helpers():
    hashed = auth_service.hash_password("Secret@123")
    assert auth_service.verify_password("Secret@123", hashed)
    assert not auth_service.verify_password("WrongPass", hashed)

    user = User(id=7, email="u@example.com", hashed_password=hashed, full_name="User", role="user", is_active=True)
    tokens = auth_service.Auth_service.tokens(user)
    payload = auth_service._decode(tokens["access_token"], auth_service.ACCESS)
    assert payload["sub"] == "7"
    assert payload["role"] == "user"


def test_csv_sync_uses_user_role_label_not_field_user(db_session, tmp_media):
    upsert_user_in_csv("alice@example.com", "Pass@1234", role="user", full_name="User", active=True)
    res = sync_users_from_csv(db_session, tmp_media / "user" / "users.csv")
    assert res["created"] == ["alice@example.com"]
    rows = _read_csv_rows(tmp_media)
    assert rows[0]["full_name"] == "User"
    assert "Field User" not in (tmp_media / "user" / "users.csv").read_text(encoding="utf-8")


def test_register_normal_user_is_active_immediately(client, db_session, tmp_media):
    res = client.post(
        "/api/auth/register",
        json_body={
            "email": "normal@example.com",
            "password": "Password123",
            "full_name": "Normal Person",
            "portal": "user",
        },
    )
    assert res.status_code == 201
    body = res.json()
    assert body["approved"] is True
    assert body["pending_approval"] is False
    assert "access_token" in body
    assert body["user"]["role"] == "user"

    rows = _read_csv_rows(tmp_media)
    assert len(rows) == 1
    assert rows[0]["email"] == "normal@example.com"
    assert rows[0]["active"] == "yes"

    # Cannot sign in on admin portal
    bad_portal = client.post(
        "/api/auth/login",
        json_body={"email": "normal@example.com", "password": "Password123", "portal": "admin"},
    )
    assert bad_portal.status_code == 401


def test_register_data_admin_requires_manual_approval(client, db_session, tmp_media):
    res = client.post(
        "/api/auth/register",
        json_body={
            "email": "newadmin@example.com",
            "password": "Password123",
            "full_name": "New Admin",
            "portal": "admin",
        },
    )
    assert res.status_code == 201
    body = res.json()
    assert body["approved"] is False
    assert body["pending_approval"] is True
    assert "access_token" not in body
    assert "approved" in body["message"].lower()

    rows = _read_csv_rows(tmp_media)
    assert rows[0]["role"] == "superuser"
    assert rows[0]["active"] == "no"

    # Login before pgAdmin approval is refused with 403
    blocked = client.post(
        "/api/auth/login",
        json_body={"email": "newadmin@example.com", "password": "Password123", "portal": "admin"},
    )
    assert blocked.status_code == 403
    assert "pending approval" in blocked.json()["detail"].lower()

    # Simulate manual approval in pgAdmin (setting is_active = True)
    admin = db_session.query(User).filter(User.email == "newadmin@example.com").first()
    admin.is_active = True
    db_session.commit()

    allowed = client.post(
        "/api/auth/login",
        json_body={"email": "newadmin@example.com", "password": "Password123", "portal": "admin"},
    )
    assert allowed.status_code == 200
    assert allowed.json()["user"]["role"] == "superuser"
    assert _read_csv_rows(tmp_media)[0]["active"] == "yes"


def test_forgot_and_reset_password_updates_db_and_csv(client, db_session, tmp_media, monkeypatch):
    client.post(
        "/api/auth/register",
        json_body={"email": "reset@example.com", "password": "OldPassword1", "full_name": "User", "portal": "user"},
    )

    sent_messages = []

    class FakeFastMail:
        def __init__(self, conf):
            self.conf = conf

        async def send_message(self, msg):
            sent_messages.append(msg)

    monkeypatch.setattr(auth_service, "FastMail", FakeFastMail)

    forgot = client.post("/api/auth/forgot-password", json_body={"email": "reset@example.com", "portal": "user"})
    assert forgot.status_code == 200
    assert len(sent_messages) == 1

    # Extract 6-digit code from email body
    import re
    m = re.search(r"\b(\d{6})\b", sent_messages[0].body)
    assert m is not None
    code = m.group(1)

    bad_reset = client.post(
        "/api/auth/reset-password",
        json_body={"email": "reset@example.com", "code": "000000", "new_password": "NewPassword1", "portal": "user"},
    )
    assert bad_reset.status_code == 400

    ok_reset = client.post(
        "/api/auth/reset-password",
        json_body={"email": "reset@example.com", "code": code, "new_password": "NewPassword1", "portal": "user"},
    )
    assert ok_reset.status_code == 200

    # Old password fails, new password works, users.csv updated
    assert client.post("/api/auth/login", json_body={"email": "reset@example.com", "password": "OldPassword1", "portal": "user"}).status_code == 401
    assert client.post("/api/auth/login", json_body={"email": "reset@example.com", "password": "NewPassword1", "portal": "user"}).status_code == 200
    assert _read_csv_rows(tmp_media)[0]["password"] == "NewPassword1"
