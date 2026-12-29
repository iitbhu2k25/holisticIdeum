from datetime import datetime, timedelta, timezone
import re
import secrets
from typing import Annotated

import bcrypt
from fastapi import Depends, Request, Response
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from fastapi_mail import FastMail, MessageSchema, MessageType
import jwt
from sqlalchemy.orm import Session

from app.api.exception.exceptions import JsonError
from app.api.service.audit_service import Audit_service
from app.conf.logging import logger
from app.conf.settings import Settings
from app.database.config.dependency import db_dependency
from app.database.models import User
from app.database.models.model_user import ROLE_SUPERUSER, ROLE_USER

settings = Settings()
bearer = HTTPBearer(auto_error=False)

ACCESS = "access"
REFRESH = "refresh"
ACCESS_COOKIE = "dss_access_token"
REFRESH_COOKIE = "dss_refresh_token"
ROLE_COOKIE = "dss_role"
EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
RESET_TTL_MINUTES = 15


def set_auth_cookies(response: Response, tokens: dict) -> None:
    """Attach HttpOnly session cookies (plus readable dss_role for Next.js middleware)."""
    s = Settings()
    domain = s.COOKIE_DOMAIN.strip() or None
    secure = bool(s.COOKIE_SECURE or s.ENVIRONMENT == "production")
    common = {"httponly": True, "samesite": "lax", "secure": secure}
    if domain:
        common["domain"] = domain
    response.set_cookie(
        key=ACCESS_COOKIE,
        value=tokens["access_token"],
        max_age=s.ACCESS_TOKEN_EXPIRE_MINUTES * 60,
        path="/",
        **common,
    )
    response.set_cookie(
        key=REFRESH_COOKIE,
        value=tokens["refresh_token"],
        max_age=s.REFRESH_TOKEN_EXPIRE_DAYS * 86400,
        path="/api/auth",
        **common,
    )
    role_kwargs = {"httponly": False, "samesite": "lax", "secure": secure, "path": "/"}
    if domain:
        role_kwargs["domain"] = domain
    response.set_cookie(
        key=ROLE_COOKIE,
        value=tokens["user"]["role"],
        max_age=s.REFRESH_TOKEN_EXPIRE_DAYS * 86400,
        **role_kwargs,
    )


def clear_auth_cookies(response: Response) -> None:
    """Remove auth cookies across paths and configured cookie domain."""
    s = Settings()
    domain = s.COOKIE_DOMAIN.strip() or None
    kwargs = {"domain": domain} if domain else {}
    response.delete_cookie(key=ACCESS_COOKIE, path="/", **kwargs)
    response.delete_cookie(key=REFRESH_COOKIE, path="/api/auth", **kwargs)
    response.delete_cookie(key=ROLE_COOKIE, path="/", **kwargs)


def hash_password(password: str) -> str:
    return bcrypt.hashpw(password.encode(), bcrypt.gensalt()).decode()


def verify_password(password: str, hashed: str) -> bool:
    try:
        return bcrypt.checkpw(password.encode(), hashed.encode())
    except ValueError:
        return False


def _token(user: User, kind: str, lifetime: timedelta) -> str:
    now = datetime.now(timezone.utc)
    payload = {"sub": str(user.id), "role": user.role, "type": kind, "iat": now, "exp": now + lifetime}
    return jwt.encode(payload, settings.SECRET_KEY, algorithm=settings.ALGORITHM)


def _decode(token: str, kind: str) -> dict:
    try:
        payload = jwt.decode(token, settings.SECRET_KEY, algorithms=[settings.ALGORITHM])
    except jwt.ExpiredSignatureError:
        raise JsonError(401, detail="Token expired")
    except jwt.InvalidTokenError:
        raise JsonError(401, detail="Invalid token")
    if payload.get("type") != kind:
        raise JsonError(401, detail="Invalid token type")
    return payload


def _active_user(db: Session, user_id) -> User:
    user = db.get(User, int(user_id))
    if user is None or not user.is_active:
        raise JsonError(401, detail="User not found or disabled")
    return user


def user_out(user: User) -> dict:
    return {"id": user.id, "email": user.email, "full_name": user.full_name, "role": user.role}


class Auth_service:

    def tokens(user: User) -> dict:
        return {
            "access_token": _token(user, ACCESS, timedelta(minutes=settings.ACCESS_TOKEN_EXPIRE_MINUTES)),
            "refresh_token": _token(user, REFRESH, timedelta(days=settings.REFRESH_TOKEN_EXPIRE_DAYS)),
            "token_type": "bearer",
            "expires_in": settings.ACCESS_TOKEN_EXPIRE_MINUTES * 60,
            "user": user_out(user),
        }

    def login(db: Session, email: str, password: str, portal: str = "user") -> dict:
        user = db.query(User).filter(User.email == email.strip().lower()).first()
        if (
            user is None
            or not verify_password(password, user.hashed_password)
            or (portal == "admin" and not user.is_superuser)
            or (portal == "user" and user.is_superuser)
        ):
            raise JsonError(401, detail="Email or password is incorrect")
        if not user.is_active:
            if user.is_superuser:
                raise JsonError(
                    403,
                    detail="Your Data Admin account is pending approval. Please wait until an administrator approves your account.",
                )
            raise JsonError(403, detail="Your account is inactive. Please contact an administrator.")
        user.last_login = datetime.now()
        db.commit()
        from app.api.service.auth.user_sync import upsert_user_in_csv
        upsert_user_in_csv(email=user.email, role=user.role, full_name=user.full_name, active=True)
        Audit_service.record(db, action="auth_login", user=user, detail={"portal": portal})
        return Auth_service.tokens(user)

    def register(db: Session, email: str, password: str, full_name: str | None, portal: str = "user") -> dict:
        norm_email = email.strip().lower()
        if not EMAIL_RE.match(norm_email):
            raise JsonError(400, detail="Enter a valid email address")
        if len(password) < 8:
            raise JsonError(400, detail="Password must be at least 8 characters")
        if db.query(User).filter(User.email == norm_email).first() is not None:
            raise JsonError(409, detail="An account with this email already exists")

        is_admin = portal == "admin"
        role = ROLE_SUPERUSER if is_admin else ROLE_USER
        clean_name = (full_name or "").strip()[:255] or ("Data Admin" if is_admin else "User")
        active = not is_admin  # normal users are active immediately; Data Admins wait for pgAdmin approval

        user = User(
            email=norm_email,
            hashed_password=hash_password(password),
            full_name=clean_name,
            role=role,
            is_active=active,
        )
        db.add(user)
        db.commit()
        db.refresh(user)

        from app.api.service.auth.user_sync import upsert_user_in_csv
        upsert_user_in_csv(email=norm_email, password=password, role=role, full_name=clean_name, active=active)
        Audit_service.record(
            db,
            action="auth_register",
            user=user,
            detail={"portal": portal, "pending_approval": not active},
        )

        if is_admin:
            return {
                "approved": False,
                "pending_approval": True,
                "user": user_out(user),
                "message": "Registration submitted. Please wait while your Data Admin account is approved before you can upload data.",
            }
        return {
            **Auth_service.tokens(user),
            "approved": True,
            "pending_approval": False,
            "message": "Account created successfully.",
        }

    async def forgot_password(db: Session, email: str, portal: str = "user") -> dict:
        norm_email = email.strip().lower()
        user = db.query(User).filter(User.email == norm_email).first()
        generic = {"ok": True, "message": "If an account exists for that email, a password reset code has been sent."}
        if user is None or (portal == "admin" and not user.is_superuser) or (portal == "user" and user.is_superuser):
            return generic

        code = f"{secrets.randbelow(900000) + 100000}"
        user.reset_code_hash = hash_password(code)
        user.reset_code_expires_at = datetime.utcnow() + timedelta(minutes=RESET_TTL_MINUTES)
        db.commit()

        role_label = "Data Admin" if user.is_superuser else "User"
        body = (
            f"Hello {user.full_name or user.email},\n\n"
            f"Your {role_label} password reset verification code is: {code}\n\n"
            f"This code expires in {RESET_TTL_MINUTES} minutes.\n"
            "If you did not request a password reset, you can ignore this email.\n"
        )
        try:
            msg = MessageSchema(
                subject="SLCR DSS Password Reset Code",
                recipients=[user.email],
                body=body,
                subtype=MessageType.plain,
            )
            await FastMail(Settings().email_conf).send_message(msg)
        except Exception as exc:
            logger.error("Failed to send password reset email to %s: %s", user.email, exc)
            raise JsonError(502, detail="Could not send reset email. Please check server mail configuration.")
        return generic

    def reset_password(db: Session, email: str, code: str, new_password: str, portal: str = "user") -> dict:
        norm_email = email.strip().lower()
        if len(new_password) < 8:
            raise JsonError(400, detail="New password must be at least 8 characters")
        user = db.query(User).filter(User.email == norm_email).first()
        if (
            user is None
            or (portal == "admin" and not user.is_superuser)
            or (portal == "user" and user.is_superuser)
            or not user.reset_code_hash
            or not user.reset_code_expires_at
            or user.reset_code_expires_at < datetime.utcnow()
            or not verify_password(code.strip(), user.reset_code_hash)
        ):
            raise JsonError(400, detail="Invalid or expired reset code")

        user.hashed_password = hash_password(new_password)
        user.reset_code_hash = None
        user.reset_code_expires_at = None
        db.commit()

        from app.api.service.auth.user_sync import upsert_user_in_csv
        upsert_user_in_csv(
            email=user.email,
            password=new_password,
            role=user.role,
            full_name=user.full_name,
            active=user.is_active,
        )
        Audit_service.record(db, action="auth_password_reset", user=user, detail={"portal": portal})
        return {"ok": True, "message": "Password updated successfully. You can now sign in."}

    def refresh(db: Session, refresh_token: str) -> dict:
        payload = _decode(refresh_token, REFRESH)
        return Auth_service.tokens(_active_user(db, payload["sub"]))


def _extract_access_token(request: Request, credentials: HTTPAuthorizationCredentials | None) -> str | None:
    if credentials is not None and credentials.credentials:
        return credentials.credentials
    return request.cookies.get(ACCESS_COOKIE) or None


def get_current_user(
    request: Request,
    db: db_dependency,
    credentials: HTTPAuthorizationCredentials | None = Depends(bearer),
) -> User:
    token = _extract_access_token(request, credentials)
    if not token:
        raise JsonError(401, detail="Not authenticated")
    payload = _decode(token, ACCESS)
    return _active_user(db, payload["sub"])


def get_optional_user(
    request: Request,
    db: db_dependency,
    credentials: HTTPAuthorizationCredentials | None = Depends(bearer),
) -> User | None:
    """For public endpoints that behave a little differently for a signed-in user; a bad token is still an error."""
    token = _extract_access_token(request, credentials)
    if not token:
        return None
    payload = _decode(token, ACCESS)
    return _active_user(db, payload["sub"])


def get_superuser(user: User = Depends(get_current_user)) -> User:
    if not user.is_superuser:
        raise JsonError(403, detail="Superuser access required")
    return user


current_user_dependency = Annotated[User, Depends(get_current_user)]
optional_user_dependency = Annotated[User | None, Depends(get_optional_user)]
superuser_dependency = Annotated[User, Depends(get_superuser)]
