import os
from pydantic_settings import BaseSettings
from decouple import config
from sqlalchemy import URL
from pydantic import AnyHttpUrl,Field,computed_field
from fastapi_mail import ConnectionConfig
def get_db_url(drivername,username,password,host,database,port)->str:
    return URL.create(
        drivername=drivername,
        username=username,
        password=password,
        host=host,
        database=database,
        port=port,
    )

class Settings(BaseSettings):
    # geoserver
    GEOSERVER_URL:str
    GEOSERVER_USERNAME:str
    GEOSERVER_PASSWORD:str
    GEOSERVER_EX_URL:str    
    # postgres
    
    POSTGRES_DB:str
    POSTGRES_HOST:str
    POSTGRES_USER:str
    POSTGRES_PASSWORD:str
    POSTGRES_PORT:int
    BASE_DIR : str="/home/app"
    SECRET_KEY :str
    VERIFY_KEY :str
    ALGORITHM :str
    ACCESS_TOKEN_EXPIRE_MINUTES :int
    REFRESH_TOKEN_EXPIRE_DAYS:int
    REDIS_PASSWORD:str
    REDIS_USERNAME:str
    REDIS_PORT:int
    REDIS_HOST:str
    MAIL_USERNAME :str
    MAIL_PASSWORD:str
    MAIL_FROM:str
    MAIL_FROM_NAME:str
    CELERY_BROKER_URL:str
    CELERY_RESULT_BACKEND:str
    #media path
    BASE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    MEDIA_DIR:str = os.path.dirname(BASE_DIR)+'/media'
    TEMP_DIR:str = MEDIA_DIR+'/temp'

    subdistrict_path:str
    villages_path :str
    road_path:str
    elivation_path:str
    MODELED_WATER:str
    VERIFY_URL:str
    ADMIN_EMAIL:str
    DOMAIN:str
    ENVIRONMENT: str = "development"
    SENTRY_DSN: str = ""
    COOKIE_DOMAIN: str = ""
    COOKIE_SECURE: bool = False
    USE_CELERY_WORKER: bool = False
    OBJECT_STORAGE_ENDPOINT: str = ""
    OBJECT_STORAGE_ACCESS_KEY: str = ""
    OBJECT_STORAGE_SECRET_KEY: str = ""
    OBJECT_STORAGE_BUCKET: str = "slcr-datasets"
    OBJECT_STORAGE_SECURE: bool = False
    TITILER_URL: str = ""
    MARTIN_URL: str = ""
    # Upload & chunked transfer settings (keeps each HTTP body well under Cloudflare's 100 MB limit)
    MAX_UPLOAD_BYTES: int = 1024 ** 3  # 1 GB
    UPLOAD_CHUNK_BYTES: int = 8 * 1024 * 1024  # 8 MB per chunk
    MAX_SINGLE_UPLOAD_BYTES: int = 95 * 1024 * 1024  # 95 MB hard cap for legacy single-POST upload
    UPLOAD_SESSION_TTL_SECONDS: int = 6 * 3600  # 6 hours
    # Security, CORS, rate limiting & heavy-request protection
    CORS_ALLOWED_ORIGINS: str = ""  # comma-separated extra origins
    CORS_ALLOW_DEV_WILDCARDS: bool = True  # auto-ignored in production unless explicit
    ADMIN_ALLOWED_IPS: str = ""  # optional comma-separated IPs/CIDRs allowed for upload/admin writes
    ADMIN_ALLOWED_COUNTRIES: str = ""  # optional comma-separated ISO-2 country codes (CF-IPCountry)
    RATE_LIMIT_ENABLED: bool = True
    MAX_CONCURRENT_UPLOADS_PER_USER: int = 2
    MAX_CONCURRENT_UPLOADS_GLOBAL: int = 6
    MAX_CONCURRENT_HEAVY_REQUESTS: int = 4
    # Optional remote GPU server (env-only config; prefer SSH key over password)
    GPU_ENABLED: bool = False
    GPU_SSH_ALIAS: str = "holisticgpu"
    GPU_SSH_HOST: str = "holisticgpu.slcrdss.xyz"
    GPU_SSH_USER: str = "hp"
    GPU_SSH_PORT: int = 22
    GPU_SSH_KEY_PATH: str = ""
    GPU_SSH_PASSWORD: str = ""
    GPU_MONITOR_CMD: str = "nvidia-smi"
    DATABSE_URL:AnyHttpUrl = Field(get_db_url(
        drivername="postgresql+psycopg2",
        username=config("POSTGRES_USER"),
        password=config("POSTGRES_PASSWORD"),
        host=config("POSTGRES_HOST"),
        database=config("POSTGRES_DB"),
        port=config("POSTGRES_PORT"),
    ),validate_default=False)


    @computed_field
    @property
    def email_conf(self)->ConnectionConfig:
        return ConnectionConfig(
            MAIL_USERNAME = self.MAIL_USERNAME,
            MAIL_PASSWORD = self.MAIL_PASSWORD,
            MAIL_FROM = self.MAIL_FROM,
            MAIL_PORT = 587,
            MAIL_SERVER = "smtp.gmail.com",
            MAIL_FROM_NAME=self.MAIL_FROM_NAME,
            MAIL_STARTTLS = True,
            MAIL_SSL_TLS = False,
            USE_CREDENTIALS = True,
            VALIDATE_CERTS = True
        )
    class config:
        env_file = ".env"

