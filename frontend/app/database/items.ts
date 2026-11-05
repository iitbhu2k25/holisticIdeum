// One list entry on the Database page: an uploaded dataset or a layer already on GeoServer.
import { DATASET_CATEGORIES } from "../shared/config";
import type { Dataset, DatasetKind, DownloadFormat, GeoserverLayer } from "../shared/services/datasetService";
import { formatBytes } from "../shared/services/datasetService";

export type DbItem = {
  key: string;
  source: "upload" | "geoserver";
  title: string;
  kind: DatasetKind;
  group: string;
  color: string;
  /** short format / size / uploader line */
  meta: string;
  bbox: [number, number, number, number] | null;
  formats: DownloadFormat[];
  dataset?: Dataset;
  layer?: GeoserverLayer;
};

const GEOSERVER_COLORS: Record<string, string> = {
  dss_vector: "#0369a1",
  dss_raster: "#b45309",
  raster_work: "#7e22ce",
};

export const KIND_LABEL: Record<DatasetKind, string> = {
  raster: "Raster",
  vector: "Vector",
  table: "Table",
  file: "Document",
};

export function fromDataset(ds: Dataset): DbItem {
  const cat = DATASET_CATEGORIES.find((c) => c.key === ds.category);
  const parts = [
    ds.kind === "file" ? (ds.original_filename.split(".").pop() || "file").toUpperCase() : ds.source_format,
    formatBytes(ds.size_bytes),
  ];
  if (ds.feature_count != null && ds.kind !== "file") parts.push(`${ds.feature_count.toLocaleString()} ${ds.kind === "table" ? "rows" : "features"}`);
  if (ds.uploader_name) parts.push(`by ${ds.uploader_name}`);
  return {
    key: `ds-${ds.id}`,
    source: "upload",
    title: ds.title,
    kind: ds.kind,
    group: cat?.label ?? ds.category_label ?? ds.category,
    color: cat?.color ?? "#64748b",
    meta: parts.join(" · "),
    bbox: ds.bbox,
    formats: ds.download_formats ?? [],
    dataset: ds,
  };
}

export function fromLayer(layer: GeoserverLayer): DbItem {
  return {
    key: `gs-${layer.layer}`,
    source: "geoserver",
    title: layer.title === layer.name ? layer.name.replace(/_/g, " ") : layer.title,
    kind: layer.kind,
    group: layer.group,
    color: GEOSERVER_COLORS[layer.workspace] ?? "#334155",
    meta: `${layer.workspace}:${layer.name}`,
    bbox: layer.bbox,
    formats: layer.download_formats ?? [],
    layer,
  };
}

export const canMap = (item: DbItem) => item.kind === "raster" || item.kind === "vector";
