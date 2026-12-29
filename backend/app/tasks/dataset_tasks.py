"""Background worker tasks for dataset ingestion, COG conversion, and spatial indexing."""
from fastapi import BackgroundTasks

from app.celery_app import celery_app
from app.conf.logging import logger
from app.conf.settings import Settings


@celery_app.task(name="datasets.process", bind=True, max_retries=2, default_retry_delay=10)
def process_dataset_task(self, dataset_id: int) -> dict:
    """Execute GIS normalization and GeoServer publishing inside a dedicated Celery worker."""
    from app.api.service.datasets.dataset_service import Dataset_service

    Dataset_service.process(dataset_id)
    return {"dataset_id": dataset_id, "status": "completed"}


def dispatch_dataset_processing(dataset_id: int, background: BackgroundTasks) -> str:
    """Send heavy GIS processing to Celery when enabled, falling back cleanly to FastAPI BackgroundTasks."""
    if Settings().USE_CELERY_WORKER:
        try:
            process_dataset_task.delay(dataset_id)
            return "celery"
        except Exception as exc:
            logger.warning("Celery dispatch failed for dataset %s (%s); using in-process background task", dataset_id, exc)
    from app.api.service.datasets.dataset_service import Dataset_service

    background.add_task(Dataset_service.process, dataset_id)
    return "background"
