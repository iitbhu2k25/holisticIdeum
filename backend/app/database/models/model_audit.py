from typing import Optional

from sqlalchemy import ForeignKey, Integer, JSON, String
from sqlalchemy.orm import Mapped, mapped_column

from app.database.models.base import Base


class AuditLog(Base):
    """Append-only operational audit trail for authentication and dataset lifecycle actions."""

    __tablename__ = "audit_logs"

    actor_id: Mapped[Optional[int]] = mapped_column(
        Integer, ForeignKey("users.id", ondelete="SET NULL"), index=True, nullable=True
    )
    actor_email: Mapped[Optional[str]] = mapped_column(String(255), index=True, nullable=True)
    actor_role: Mapped[Optional[str]] = mapped_column(String(30), nullable=True)
    action: Mapped[str] = mapped_column(String(60), index=True, nullable=False)
    target_type: Mapped[Optional[str]] = mapped_column(String(60), nullable=True)
    target_id: Mapped[Optional[str]] = mapped_column(String(100), nullable=True)
    status: Mapped[str] = mapped_column(String(20), nullable=False, default="success")
    detail: Mapped[dict] = mapped_column(JSON, nullable=False, default=dict)
