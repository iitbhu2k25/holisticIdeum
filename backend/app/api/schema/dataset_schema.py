from typing import Any, Optional
from pydantic import BaseModel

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
