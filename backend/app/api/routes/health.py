"""Liveness, readiness, and superuser audit-trail endpoints."""
import requests
from fastapi import APIRouter
from sqlalchemy import text

from app.conf.redis.redis_conf import _singleton
from app.conf.settings import Settings
from app.api.service.auth.auth_service import superuser_dependency
from app.api.service.datasets.dataset_service import Dataset_service
from app.database.config.dependency import db_dependency
from app.database.models.model_audit import AuditLog

router = APIRouter()


@router.get("/health")
def liveness():
    settings = Settings()
    return {
        "status": "ok",
        "environment": settings.ENVIRONMENT,
        "celery_worker_enabled": settings.USE_CELERY_WORKER,
    }


@router.get("/health/ready")
async def readiness(db: db_dependency):
    settings = Settings()
    checks: dict[str, dict] = {}

    # Postgres
    try:
        db.execute(text("SELECT 1"))
        checks["database"] = {"ok": True}
    except Exception as exc:
        checks["database"] = {"ok": False, "error": str(exc)}

    # Redis
    try:
        redis_ok = await _singleton.health_check() if _singleton._initialized else False
        checks["redis"] = {"ok": bool(redis_ok)}
    except Exception as exc:
        checks["redis"] = {"ok": False, "error": str(exc)}

    # NAS storage
    nas = Dataset_service.nas_status()
    checks["nas"] = {"ok": bool(nas.get("connected")), "message": nas.get("message")}

    # GeoServer
    try:
        resp = requests.get(
            f"{settings.GEOSERVER_URL.rstrip('/')}/rest/about/version.json",
            auth=(settings.GEOSERVER_USERNAME, settings.GEOSERVER_PASSWORD),
            timeout=3,
        )
        checks["geoserver"] = {"ok": resp.status_code == 200, "status_code": resp.status_code}
    except Exception as exc:
        checks["geoserver"] = {"ok": False, "error": str(exc)}

    core_ok = checks["database"]["ok"] and checks["redis"]["ok"]
    all_ok = core_ok and checks["nas"]["ok"] and checks["geoserver"]["ok"]
    return {
        "status": "ok" if all_ok else ("degraded" if core_ok else "down"),
        "checks": checks,
    }


@router.get("/audit")
def list_audit_logs(db: db_dependency, user: superuser_dependency, limit: int = 100):
    limit = max(1, min(limit, 500))
    rows = db.query(AuditLog).order_by(AuditLog.id.desc()).limit(limit).all()
    return [
        {
            "id": r.id,
            "created_at": r.created_at.isoformat() if r.created_at else None,
            "actor_email": r.actor_email,
            "actor_role": r.actor_role,
            "action": r.action,
            "target_type": r.target_type,
            "target_id": r.target_id,
            "status": r.status,
            "detail": r.detail,
        }
        for r in rows
    ]
