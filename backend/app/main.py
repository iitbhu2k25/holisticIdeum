import asyncio

from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse
from fastapi.middleware.cors import CORSMiddleware
import sentry_sdk
from app.api.routes import app_router, root_router
from app.api.exception.exceptions import JsonError
from prometheus_fastapi_instrumentator import Instrumentator
from contextlib import asynccontextmanager
from app.conf.redis.redis_async_manager import async_redis_manager
from app.conf.redis.redis_conf import close_redis
from app.conf.settings import Settings
from app.database.config.dependency import celery_session
from app.api.service.datasets.dataset_service import Dataset_service
from app.api.service.security import SecurityMiddleware, get_allowed_origins, get_cors_origin_regex


from app.conf.logging import logger

_settings = Settings()
if _settings.SENTRY_DSN:
    sentry_sdk.init(
        dsn=_settings.SENTRY_DSN,
        environment=_settings.ENVIRONMENT,
        traces_sample_rate=0.1,
    )


@asynccontextmanager
async def lifespan(app: FastAPI):
    logger.info("Starting application...")

    await async_redis_manager.initialize()
    logger.info("Redis ready")

    logger.info("Redis listener ready for websockets")

    # migrations and logins are run by start.sh, not on startup
    with celery_session() as db:
        Dataset_service.ensure_schema(db)
        interrupted = 0 if _settings.USE_CELERY_WORKER else Dataset_service.mark_interrupted(db)
    if interrupted:
        logger.warning("Marked %s interrupted dataset uploads as failed", interrupted)
    
    yield


    logger.info("Shutting down application...")
    await close_redis() 

app = FastAPI(
    title="Decision support system", 
    version="1.0.0",
    lifespan=lifespan
)




instrumentator = Instrumentator().instrument(app)
instrumentator.expose(app)

# Security middleware is added BEFORE CORSMiddleware so CORS wraps any 403/413 responses.
app.add_middleware(SecurityMiddleware)

app.add_middleware(
    CORSMiddleware,
    allow_origins=get_allowed_origins(),
    allow_origin_regex=get_cors_origin_regex(),
    allow_credentials=True,
    allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allow_headers=[
        "Authorization",
        "Content-Type",
        "Accept",
        "Origin",
        "X-Requested-With",
        "X-Chunk-SHA256",
    ],
    expose_headers=[
        "Content-Disposition",
        "X-Coverage",
        "X-Zone-Field",
        "X-Selected-Zones",
        "X-Matched-Criteria",
        "X-Stats",
        "Retry-After",
    ],
)


@app.exception_handler(JsonError)
async def json_error_handler(request: Request, exc: JsonError):
    return JSONResponse(status_code=exc.status_code, content=exc.content)



app.include_router(app_router, prefix="/api")
app.include_router(root_router)
