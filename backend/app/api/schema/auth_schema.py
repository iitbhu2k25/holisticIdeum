from typing import Literal, Optional
from pydantic import BaseModel


class LoginRequest(BaseModel):
    email: str
    password: str
    # which sign-in page was used: superusers sign in on the admin page, everyone else on the user page
    portal: Literal["user", "admin"] = "user"


class RegisterRequest(BaseModel):
    email: str
    password: str
    full_name: Optional[str] = None
    portal: Literal["user", "admin"] = "user"


class ForgotPasswordRequest(BaseModel):
    email: str
    portal: Literal["user", "admin"] = "user"


class ResetPasswordRequest(BaseModel):
    email: str
    code: str
    new_password: str
    portal: Literal["user", "admin"] = "user"


class RefreshRequest(BaseModel):
    refresh_token: Optional[str] = None
