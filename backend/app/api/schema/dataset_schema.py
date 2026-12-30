from typing import Any, Optional
from pydantic import BaseModel, Field

from app.api.schema.holistic_schema import ZoneRequest


class DatasetClipRequest(ZoneRequest):
    """selected_zones, a drawn polygon (GeoJSON geometry / Feature / FeatureCollection), or both."""
    polygon: Optional[dict[str, Any]] = None
    # set to download the clipped part as a file (geojson, gpkg, shp, kml, csv, xlsx, tif) instead of viewing it
    format: Optional[str] = None


class GeoserverClipRequest(DatasetClipRequest):
    layer: str  # "<workspace>:<layer>" from /api/datasets/geoserver/layers


class DatasetPatch(BaseModel):
    title: Optional[str] = None
    category: Optional[str] = None
    criterion: Optional[str] = None
    description: Optional[str] = None
    uploader_name: Optional[str] = None


class UploadFileSpec(BaseModel):
    filename: str = Field(..., min_length=1, max_length=255)
    size_bytes: int = Field(..., ge=0)
    content_type: Optional[str] = Field(default=None, max_length=150)


class ChunkedUploadInitRequest(BaseModel):
    category: str = Field(..., min_length=1, max_length=40)
    criterion: Optional[str] = Field(default=None, max_length=255)
    title: str = Field(..., min_length=1, max_length=255)
    description: Optional[str] = Field(default=None, max_length=10000)
    uploader_name: str = Field(..., min_length=1, max_length=255)
    join_field: Optional[str] = Field(default=None, max_length=255)
    files: list[UploadFileSpec] = Field(..., min_length=1, max_length=20)

