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
  /** position of the group in the list: uploaded categories in Ganga order, then pre-existing layers */
  groupOrder: number;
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
  const catIndex = DATASET_CATEGORIES.findIndex((c) => c.key === ds.category);
  const cat = DATASET_CATEGORIES[catIndex];
  const isOther = ds.category === "other";
  const parts = [
    ds.kind === "file" ? (ds.original_filename.split(".").pop() || "file").toUpperCase() : ds.source_format,
    formatBytes(ds.size_bytes),
  ];
  if (ds.feature_count != null && ds.kind !== "file") parts.push(`${ds.feature_count.toLocaleString()} ${ds.kind === "table" ? "rows" : "features"}`);
  if (ds.uploader_name) parts.push(`by ${ds.uploader_name}`);
  // the criterion leads the line for Ganga categories; for Other it is the group name itself
  if (ds.criterion && !isOther) parts.unshift(ds.criterion);
  return {
    key: `ds-${ds.id}`,
    source: "upload",
    title: ds.title,
    kind: ds.kind,
    group: isOther ? `Other · ${ds.criterion || "General"}` : cat?.label ?? ds.category_label ?? ds.category,
    groupOrder: catIndex < 0 ? DATASET_CATEGORIES.length : catIndex,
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
    groupOrder: 100,
    color: GEOSERVER_COLORS[layer.workspace] ?? "#334155",
    meta: `${layer.workspace}:${layer.name}`,
    bbox: layer.bbox,
    formats: layer.download_formats ?? [],
    layer,
  };
}

export const canMap = (item: DbItem) => item.kind === "raster" || item.kind === "vector";

const byName = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" });

export type ItemGroup = { name: string; source: DbItem["source"]; color: string; items: DbItem[] };

/** Uploaded data first (Aviral → Jeevant, then each Other type A–Z), then pre-existing layers; names A–Z inside each group. */
export function groupItems(items: DbItem[]): ItemGroup[] {
  const map = new Map<string, ItemGroup & { order: number }>();
  for (const i of items) {
    const id = `${i.source}|${i.group}`;
    const g = map.get(id) ?? { name: i.group, source: i.source, color: i.source === "upload" ? i.color : "#475569", items: [], order: i.groupOrder };
    g.items.push(i);
    map.set(id, g);
  }
  const groups = [...map.values()];
  groups.sort((a, b) =>
    (a.source === b.source ? 0 : a.source === "upload" ? -1 : 1) || a.order - b.order || byName(a.name, b.name));
  for (const g of groups) g.items.sort((a, b) => byName(a.title, b.title));
  return groups;
}
