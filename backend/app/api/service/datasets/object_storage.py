"""Optional S3 / MinIO object-storage adapter for cloud-native COG & GeoParquet serving."""
from pathlib import Path

from app.conf.logging import logger
from app.conf.settings import Settings


def is_configured() -> bool:
    s = Settings()
    return bool(s.OBJECT_STORAGE_ENDPOINT.strip() and s.OBJECT_STORAGE_ACCESS_KEY.strip() and s.OBJECT_STORAGE_SECRET_KEY.strip())


def object_key(dataset_id: int, category: str, filename: str) -> str:
    clean_name = Path(filename).name.replace(" ", "_")
    return f"datasets/{category}/{dataset_id}/{clean_name}"


def _s3_client():
    import boto3
    from botocore.client import Config

    s = Settings()
    scheme = "https" if s.OBJECT_STORAGE_SECURE else "http"
    endpoint = s.OBJECT_STORAGE_ENDPOINT.strip()
    if not endpoint.startswith(("http://", "https://")):
        endpoint = f"{scheme}://{endpoint}"
    return boto3.client(
        "s3",
        endpoint_url=endpoint,
        aws_access_key_id=s.OBJECT_STORAGE_ACCESS_KEY,
        aws_secret_access_key=s.OBJECT_STORAGE_SECRET_KEY,
        config=Config(signature_version="s3v4"),
    )


def mirror_file(local_path: Path, key: str) -> dict:
    """Mirror a processed asset (COG / GPKG / Parquet) to MinIO/S3 when configured."""
    if not is_configured():
        return {"mirrored": False, "reason": "not_configured"}
    try:
        client = _s3_client()
    except ImportError:
        return {"mirrored": False, "reason": "boto3_missing"}

    s = Settings()
    bucket = s.OBJECT_STORAGE_BUCKET
    try:
        existing = [b["Name"] for b in client.list_buckets().get("Buckets", [])]
        if bucket not in existing:
            client.create_bucket(Bucket=bucket)
        client.upload_file(str(local_path), bucket, key)
        return {"mirrored": True, "bucket": bucket, "key": key, "s3_uri": f"s3://{bucket}/{key}"}
    except Exception as exc:
        logger.warning("Object storage mirror skipped for %s: %s", key, exc)
        return {"mirrored": False, "reason": str(exc)}
