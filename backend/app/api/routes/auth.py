from fastapi import APIRouter, Body, Request, Response, status
from app.api.exception.exceptions import JsonError
from app.database.config.dependency import db_dependency
from app.api.schema.auth_schema import (
    ForgotPasswordRequest, LoginRequest, RefreshRequest, RegisterRequest, ResetPasswordRequest,
)
from app.api.service.audit_service import Audit_service
from app.api.service.auth.auth_service import (
    Auth_service, REFRESH_COOKIE, clear_auth_cookies, current_user_dependency,
    optional_user_dependency, set_auth_cookies, user_out,
)
from app.api.service.security import enforce_rate_limit

router = APIRouter()


@router.post("/login")
def login(request: Request, db: db_dependency, response: Response, payload: LoginRequest):
    enforce_rate_limit(request, bucket="auth_login", limit=15, window_seconds=60)
    tokens = Auth_service.login(db, payload.email, payload.password, payload.portal)
    set_auth_cookies(response, tokens)
    return tokens


@router.post("/register", status_code=status.HTTP_201_CREATED)
def register(request: Request, db: db_dependency, response: Response, payload: RegisterRequest):
    enforce_rate_limit(request, bucket="auth_register", limit=10, window_seconds=300)
    result = Auth_service.register(db, payload.email, payload.password, payload.full_name, payload.portal)
    if result.get("approved") and result.get("access_token"):
        set_auth_cookies(response, result)
    return result


@router.post("/forgot-password")
async def forgot_password(request: Request, db: db_dependency, payload: ForgotPasswordRequest):
    enforce_rate_limit(request, bucket="auth_forgot", limit=5, window_seconds=300)
    return await Auth_service.forgot_password(db, payload.email, payload.portal)


@router.post("/reset-password")
def reset_password(request: Request, db: db_dependency, payload: ResetPasswordRequest):
    enforce_rate_limit(request, bucket="auth_reset", limit=10, window_seconds=300)
    return Auth_service.reset_password(db, payload.email, payload.code, payload.new_password, payload.portal)


@router.post("/refresh")
def refresh(request: Request, response: Response, db: db_dependency, payload: RefreshRequest | None = Body(default=None)):
    enforce_rate_limit(request, bucket="auth_refresh", limit=60, window_seconds=60)
    token = (payload.refresh_token if payload else None) or request.cookies.get(REFRESH_COOKIE)
    if not token:
        raise JsonError(401, detail="Missing refresh token")
    tokens = Auth_service.refresh(db, token)
    set_auth_cookies(response, tokens)
    return tokens


@router.get("/me")
def me(user: current_user_dependency):
    return user_out(user)


@router.post("/logout")
def logout(response: Response, db: db_dependency, user: optional_user_dependency):
    clear_auth_cookies(response)
    if user is not None:
        Audit_service.record(db, action="auth_logout", user=user)
    return {"ok": True}
