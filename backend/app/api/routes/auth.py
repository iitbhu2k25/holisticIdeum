from fastapi import APIRouter, status
from app.database.config.dependency import db_dependency
from app.api.schema.auth_schema import (
    ForgotPasswordRequest, LoginRequest, RefreshRequest, RegisterRequest, ResetPasswordRequest,
)
from app.api.service.auth.auth_service import Auth_service, current_user_dependency, user_out

router = APIRouter()


@router.post("/login")
def login(db: db_dependency, payload: LoginRequest):
    return Auth_service.login(db, payload.email, payload.password, payload.portal)

@router.post("/register", status_code=status.HTTP_201_CREATED)
def register(db: db_dependency, payload: RegisterRequest):
    return Auth_service.register(db, payload.email, payload.password, payload.full_name, payload.portal)

@router.post("/forgot-password")
async def forgot_password(db: db_dependency, payload: ForgotPasswordRequest):
    return await Auth_service.forgot_password(db, payload.email, payload.portal)

@router.post("/reset-password")
def reset_password(db: db_dependency, payload: ResetPasswordRequest):
    return Auth_service.reset_password(db, payload.email, payload.code, payload.new_password, payload.portal)

@router.post("/refresh")
def refresh(db: db_dependency, payload: RefreshRequest):
    return Auth_service.refresh(db, payload.refresh_token)

@router.get("/me")
def me(user: current_user_dependency):
    return user_out(user)

@router.post("/logout")
def logout(user: current_user_dependency):
    # Tokens are stateless; the client drops them.
    return {"ok": True}
