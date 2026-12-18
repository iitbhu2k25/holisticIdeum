// One list entry on the Database page: an uploaded dataset or a layer already on GeoServer,
// classified against the SRMT–DSS Master Data Dictionary (Pillars 1–7).
import { DATASET_CATEGORIES, type DatasetCategory } from "../shared/config";
import { matchDictionaryEntry, type DataOrigin } from "../shared/data-dictionary";
import type { Dataset, DatasetKind, DownloadFormat, GeoserverLayer } from "../shared/services/datasetService";
import { formatBytes } from "../shared/services/datasetService";

export type DbItem = {
  key: string;
  source: "upload" | "geoserver";
  title: string;
  kind: DatasetKind;
  pillarKey: DatasetCategory | "geoserver";
  pillarNumber: number;
  pillarLabel: string;
  criterion: string | null;
  origin: DataOrigin;
  dataTypeLabel: string;
  sourceLabel: string;
  remark: string;
  dictionaryEntryId: string | null;
  group: string;
  /** position of the group in the list: Pillars 1–7, then pre-existing GeoServer layers */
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
  const pillarNumber = catIndex >= 0 ? catIndex + 1 : 7;
  const pillarLabel = cat?.label ?? ds.category_label ?? ds.category;
  const matched = matchDictionaryEntry(ds.category, ds.criterion, ds.title);

  const ext = (ds.original_filename.split(".").pop() || "file").toUpperCase();
  const parts = [
    ds.kind === "file" ? ext : ds.source_format.toUpperCase(),
    formatBytes(ds.size_bytes),
  ];
  if (ds.feature_count != null && ds.kind !== "file") {
    parts.push(`${ds.feature_count.toLocaleString()} ${ds.kind === "table" ? "rows" : "features"}`);
  }
  if (ds.uploader_name) parts.push(`Source: ${ds.uploader_name}`);
  if (ds.criterion && !isOther) parts.unshift(ds.criterion);

  return {
    key: `ds-${ds.id}`,
    source: "upload",
    title: ds.title,
    kind: ds.kind,
    pillarKey: ds.category,
    pillarNumber,
    pillarLabel,
    criterion: ds.criterion,
    origin: matched?.origin ?? "external",
    dataTypeLabel: matched?.dataType ?? KIND_LABEL[ds.kind],
    sourceLabel: matched?.source ?? (ds.uploader_name || "Dataset"),
    remark: matched?.remark ?? "",
    dictionaryEntryId: matched?.id ?? null,
    group: isOther ? `${pillarNumber}. Base / Common Data · ${ds.criterion || "General"}` : `${pillarNumber}. ${pillarLabel}`,
    groupOrder: catIndex < 0 ? DATASET_CATEGORIES.length : catIndex,
    color: cat?.color ?? "#475569",
    meta: parts.join(" · "),
    bbox: ds.bbox,
    formats: ds.download_formats ?? [],
    dataset: ds,
  };
}

const readableName = (name: string) => {
  const words = name.replace(/_+/g, " ").trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
};

export function fromLayer(layer: GeoserverLayer): DbItem {
  const matched = matchDictionaryEntry(null, null, layer.title || layer.name);
  const isDssWs = layer.workspace === "raster_work" || layer.workspace.startsWith("dss_");
  return {
    key: `gs-${layer.layer}`,
    source: "geoserver",
    title: layer.title === layer.name ? readableName(layer.name) : layer.title,
    kind: layer.kind,
    pillarKey: matched?.pillarKey ?? "geoserver",
    pillarNumber: matched?.pillarNumber ?? 99,
    pillarLabel: matched?.pillarLabel ?? layer.group,
    criterion: matched?.cleanName ?? null,
    origin: matched?.origin ?? (isDssWs ? "dss" : "external"),
    dataTypeLabel: matched?.dataType ?? KIND_LABEL[layer.kind],
    sourceLabel: matched?.source ?? layer.group,
    remark: matched?.remark ?? "",
    dictionaryEntryId: matched?.id ?? null,
    group: layer.group,
    groupOrder: 100,
    color: GEOSERVER_COLORS[layer.workspace] ?? "#334155",
    meta: [layer.original_filename || layer.name, layer.size_bytes != null ? formatBytes(layer.size_bytes) : null].filter(Boolean).join(" · "),
    bbox: layer.bbox,
    formats: layer.download_formats ?? [],
    layer,
  };
}

export const canMap = (item: DbItem) => item.kind === "raster" || item.kind === "vector";

const byName = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" });

export type ItemGroup = { name: string; source: DbItem["source"]; color: string; items: DbItem[] };

/** Uploaded data first (Pillars 1–7 in order), then pre-existing GeoServer layers; names A–Z inside each group. */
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

/** Category an item is listed under when browsing; unmatched GeoServer layers go by their name prefix (e.g. "arth_irrigation"). */
export function browseCategory(item: DbItem): DatasetCategory | "geoserver" {
  if (item.pillarKey !== "geoserver") return item.pillarKey;
  const prefix = item.layer?.name.split("_")[0].toLowerCase();
  return DATASET_CATEGORIES.find((c) => c.key === prefix)?.key ?? "geoserver";
}

export const OTHER_LAYERS_LABEL = "Other map layers";

export function browseCategoryLabel(item: DbItem): string {
  const key = browseCategory(item);
  return DATASET_CATEGORIES.find((c) => c.key === key)?.label ?? item.layer?.group ?? OTHER_LAYERS_LABEL;
}

/** Every word typed must appear somewhere in the item; "_" and "-" count as spaces. */
export function matchesSearch(item: DbItem, search: string): boolean {
  const norm = (s: string) => s.toLowerCase().replace(/[_-]+/g, " ");
  const words = norm(search).split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const hay = norm([
    item.title, item.meta, item.group, browseCategoryLabel(item), item.criterion, item.sourceLabel, item.remark,
    KIND_LABEL[item.kind], item.dataset?.original_filename, item.dataset?.description,
  ].filter(Boolean).join(" "));
  return words.every((w) => hay.includes(w));
}

export const sortByTitle = (items: DbItem[]) => [...items].sort((a, b) => byName(a.title, b.title));
