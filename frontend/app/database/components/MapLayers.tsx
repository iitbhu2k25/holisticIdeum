"use client";

import { useEffect, useMemo, useState } from "react";
import { GeoJSON, WMSTileLayer } from "react-leaflet";
import { GEOSERVER_URL } from "../../shared/config";
import ClipResultLayer from "../../shared/map/ClipResultLayer";
import DatasetLayer, { type ViewStatus } from "../../shared/map/DatasetLayer";
import { ClipResult, datasetService, GeoserverLayer } from "../../shared/services/datasetService";
import type { DbItem } from "../items";

/** A pre-existing GeoServer layer: WMS tiles, or the part inside the clip area. */
function GeoserverLayerView({ layer, clipZones, onStatus }: { layer: GeoserverLayer; clipZones: string[]; onStatus: (s: ViewStatus) => void }) {
  const [result, setResult] = useState<ClipResult | null>(null);
  const key = clipZones.join("|");

  useEffect(() => {
    if (!clipZones.length) {
      setResult(null);
      onStatus({ loading: false });
      return;
    }
    let cancelled = false;
    onStatus({ loading: true });
    datasetService
      .geoserverClip(layer, { selectedZones: clipZones })
      .then((r) => {
        if (cancelled) return;
        setResult(r);
        onStatus({ loading: false, count: r.kind === "vector" ? r.geojson.features.length : undefined });
      })
      .catch((err) => {
        if (cancelled) return;
        setResult(null);
        onStatus({ loading: false, error: err.message });
      });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [layer.layer, key]);

  if (!clipZones.length) {
    return (
      <WMSTileLayer
        url={`${GEOSERVER_URL}/${layer.workspace}/wms`}
        params={{ layers: layer.layer, format: "image/png", transparent: true, version: "1.1.1", tiled: true } as any}
        opacity={0.85}
        zIndex={440}
      />
    );
  }
  return result ? <ClipResultLayer result={result} title={layer.title} fit={false} /> : null;
}

export function ItemLayer({ item, clipZones, onStatus }: { item: DbItem; clipZones: string[]; onStatus: (s: ViewStatus) => void }) {
  if (item.dataset) return <DatasetLayer dataset={item.dataset} clipZones={clipZones} onStatus={onStatus} />;
  if (item.layer) return <GeoserverLayerView layer={item.layer} clipZones={clipZones} onStatus={onStatus} />;
  return null;
}

/** The study-area zones; clicking one adds / removes it from the clip area. */
export function ZonesLayer({
  areaGeojson,
  selectedZones,
  zoneName,
  clickable,
  onZoneClick,
}: {
  areaGeojson: GeoJSON.FeatureCollection | null;
  selectedZones: string[];
  zoneName: (feature: any) => string;
  clickable: boolean;
  onZoneClick: (zone: string) => void;
}) {
  // only real zones: the Area layer also carries helper features without a zone name (e.g. an extent box)
  const zoneFeatures = useMemo(
    () => (areaGeojson ? { ...areaGeojson, features: areaGeojson.features.filter((f) => zoneName(f)) } : null),
    [areaGeojson, zoneName],
  );
  if (!zoneFeatures?.features.length) return null;
  return (
    <GeoJSON
      // re-created when the selection changes so styles and click handlers stay current
      key={`zones-${selectedZones.join("|")}-${clickable}`}
      data={zoneFeatures as any}
      style={(feature) => {
        const selected = selectedZones.includes(zoneName(feature));
        return {
          color: selected ? "#1d4ed8" : "#475569",
          weight: selected ? 2.5 : 1.4,
          fillColor: selected ? "#3b82f6" : "#94a3b8",
          fillOpacity: selected ? 0.12 : 0.03,
        };
      }}
      onEachFeature={(feature, layer) => {
        const name = zoneName(feature);
        layer.bindTooltip(`Zone ${name}${clickable ? " · click to " + (selectedZones.includes(name) ? "remove" : "add") : ""}`, { sticky: true });
        if (clickable) layer.on("click", () => onZoneClick(name));
      }}
    />
  );
}
