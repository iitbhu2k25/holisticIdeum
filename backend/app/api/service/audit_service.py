"""Audit trail helpers for recording security and dataset mutations."""
from sqlalchemy.orm import Session

from app.conf.logging import logger
from app.database.models.model_audit import AuditLog
from app.database.models.model_user import User


class Audit_service:
    """Persist structured audit records without breaking core operations if logging fails."""

    @staticmethod
    def record(
        db: Session,
        *,
        action: str,
        user: User | None = None,
        actor_email: str | None = None,
        actor_role: str | None = None,
        target_type: str | None = None,
        target_id: str | int | None = None,
        status: str = "success",
        detail: dict | None = None,
    ) -> None:
        try:
            entry = AuditLog(
                actor_id=user.id if user is not None else None,
                actor_email=user.email if user is not None else actor_email,
                actor_role=user.role if user is not None else actor_role,
                action=action,
                target_type=target_type,
                target_id=str(target_id) if target_id is not None else None,
                status=status,
                detail=detail or {},
            )
            db.add(entry)
            db.commit()
        except Exception as exc:
            db.rollback()
            logger.warning("Audit log write skipped (%s): %s", action, exc)
