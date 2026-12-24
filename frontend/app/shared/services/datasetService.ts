import { apiFetch, apiUpload, errorMessage } from "../auth/authClient";
import { BACKEND_URL, type DatasetCategory } from "../config";

export type DatasetKind = "raster" | "vector" | "table" | "file";
export type DownloadFormat = { key: string; label: string };
export type DatasetStatus = "processing" | "ready" | "failed";

export type Dataset = {
  id: number;
  title: string;
  category: DatasetCategory;
  category_label: string;
  criterion: string | null;
  description?: string | null;
  kind: DatasetKind;
  source_format: string;
  original_filename: string;
  size_bytes: number;
  status: DatasetStatus;
  error: string | null;
  geoserver_layer: string | null;
  bbox: [number, number, number, number] | null;
  feature_count: number | null;
  info: Record<string, any>;
  /** name typed on the upload form */
  uploader_name: string | null;
  /** email of the admin account that uploaded it */
  uploaded_by: string | null;
  uploaded_by_id?: number | null;
  /** how a plain file opens in the viewer; null = download only */
  preview: "pdf" | "image" | "text" | null;
  download_formats: DownloadFormat[];
  created_at: string;
};

/** A layer that was already published on GeoServer before uploads existed. */
export type GeoserverLayer = {
  id: string;
  source: "geoserver";
  workspace: string;
  group: string;
  name: string;
  /** "<workspace>:<name>" */
  layer: string;
  title: string;
  kind: "raster" | "vector";
  bbox: [number, number, number, number] | null;
  size_bytes?: number | null;
  original_filename?: string | null;
  created_at?: string | null;
  download_formats: DownloadFormat[];
};

export type ClipArea = {
  selectedZones?: string[];
  polygon?: GeoJSON.Geometry | GeoJSON.Feature | null;
};

export type RasterClip = { kind: "raster"; tiff: ArrayBuffer; stats: { min: number | null; max: number | null; mean: number | null; pixels: number } };
export type VectorClip = { kind: "vector"; geojson: GeoJSON.FeatureCollection & { truncated?: boolean; count?: number } };
export type ClipResult = RasterClip | VectorClip;

/** Saves a response body as a file, using the server's file name when it sends one. */
async function saveResponse(res: Response, fallbackName: string) {
  if (!res.ok) throw new Error(await errorMessage(res, "Download failed"));
  const disposition = res.headers.get("Content-Disposition") || "";
  const star = /filename\*=(?:UTF-8'')?([^;]+)/i.exec(disposition);
  const plain = /filename="?([^";]+)"?/i.exec(disposition);
  const name = star ? decodeURIComponent(star[1].trim()) : plain ? plain[1] : fallbackName;
  saveBlob(await res.blob(), name);
}

export function saveBlob(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

const clipBody = (area: ClipArea, extra: Record<string, unknown> = {}) =>
  JSON.stringify({ selected_zones: area.selectedZones ?? [], polygon: area.polygon ?? null, ...extra });

async function readClip(res: Response): Promise<ClipResult> {
  if (!res.ok) throw new Error(await errorMessage(res, "Clip failed"));
  if ((res.headers.get("content-type") || "").includes("image/tiff")) {
    const stats = JSON.parse(res.headers.get("X-Stats") || "{}");
    return { kind: "raster", tiff: await res.arrayBuffer(), stats };
  }
  return { kind: "vector", geojson: await res.json() };
}

async function json<T>(res: Response, fallback: string): Promise<T> {
  if (!res.ok) throw new Error(await errorMessage(res, fallback));
  return res.json();
}

export type NasStatus = {
  connected: boolean;
  share: string;
  mounted_device: string | null;
  mount_point: string;
  fstype: string | null;
  writable: boolean;
  free_bytes: number | null;
  total_bytes: number | null;
  message: string;
};

export const datasetService = {
  nasStatus: async (): Promise<NasStatus> =>
    json(await apiFetch(`/api/datasets/nas-status`), "Could not check NAS status"),

  list: async (filters: { category?: string; criterion?: string } = {}): Promise<Dataset[]> => {
    const params = new URLSearchParams(Object.entries(filters).filter(([, v]) => v) as [string, string][]);
    return json(await apiFetch(`/api/datasets?${params}`), "Could not load datasets");
  },

  get: async (id: number): Promise<Dataset> => json(await apiFetch(`/api/datasets/${id}`), "Could not load dataset"),

  upload: (
    files: File | File[],
    meta: { category: string; uploaderName: string; title: string; description?: string; criterion?: string; joinField?: string },
    onProgress: (fraction: number) => void,
  ) => {
    const form = new FormData();
    const list = Array.isArray(files) ? files : [files];
    if (list.length === 1) form.append("file", list[0]);
    else for (const f of list) form.append("files", f);
    form.append("category", meta.category);
    form.append("uploader_name", meta.uploaderName);
    form.append("title", meta.title);
    if (meta.description) form.append("description", meta.description);
    if (meta.criterion) form.append("criterion", meta.criterion);
    if (meta.joinField) form.append("join_field", meta.joinField);
    return apiUpload("/api/datasets/upload", form, onProgress);
  },

  update: async (id: number, patch: Partial<Pick<Dataset, "title" | "category" | "criterion">>): Promise<Dataset> =>
    json(
      await apiFetch(`/api/datasets/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(patch),
      }),
      "Could not update dataset",
    ),

  retry: async (id: number): Promise<Dataset> =>
    json(await apiFetch(`/api/datasets/${id}/retry`, { method: "POST" }), "Could not retry"),

  remove: async (id: number): Promise<void> => {
    await json(await apiFetch(`/api/datasets/${id}`, { method: "DELETE" }), "Could not delete dataset");
  },

  /** Features inside the current view only; the server simplifies them for the zoom level. */
  features: async (
    id: number,
    bbox: [number, number, number, number],
    zoom: number,
    signal?: AbortSignal,
  ): Promise<GeoJSON.FeatureCollection & { truncated: boolean; count: number }> =>
    json(
      await apiFetch(`/api/datasets/${id}/features?bbox=${bbox.map((v) => v.toFixed(5)).join(",")}&zoom=${zoom}&limit=3000`, { signal }),
      "Could not load features",
    ),

  rows: async (id: number, offset = 0, limit = 100): Promise<{ columns: string[]; rows: Record<string, any>[]; total: number | null }> =>
    json(await apiFetch(`/api/datasets/${id}/rows?offset=${offset}&limit=${limit}`), "Could not load rows"),

  clip: async (id: number, area: ClipArea): Promise<ClipResult> =>
    readClip(await apiFetch(`/api/datasets/${id}/clip`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: clipBody(area),
    })),

  /** URL of the stored file; PDFs / images / text open in the browser. */
  fileUrl: (id: number) => `${BACKEND_URL}/api/datasets/${id}/file`,

  /** Whole dataset, as uploaded ("original") or converted to another format. */
  download: async (ds: Dataset, format = "original") =>
    saveResponse(await apiFetch(`/api/datasets/${ds.id}/download?format=${encodeURIComponent(format)}`), ds.original_filename),

  /** Only the part inside the zones / drawn area, in the chosen format. */
  downloadClip: async (ds: Dataset, area: ClipArea, format: string) =>
    saveResponse(
      await apiFetch(`/api/datasets/${ds.id}/clip`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: clipBody(area, { format }),
      }),
      `${ds.title}_clip.${format}`,
    ),

  // ---- layers already on GeoServer ----
  geoserverLayers: async (refresh = false): Promise<GeoserverLayer[]> =>
    json(await apiFetch(`/api/datasets/geoserver/layers${refresh ? "?refresh=true" : ""}`), "Could not load GeoServer layers"),

  geoserverClip: async (layer: GeoserverLayer, area: ClipArea): Promise<ClipResult> =>
    readClip(await apiFetch(`/api/datasets/geoserver/clip`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: clipBody(area, { layer: layer.layer }),
    })),

  geoserverDownload: async (layer: GeoserverLayer, format: string) =>
    saveResponse(
      await apiFetch(`/api/datasets/geoserver/download?layer=${encodeURIComponent(layer.layer)}&format=${encodeURIComponent(format)}`),
      `${layer.name}.${format}`,
    ),

  geoserverDownloadClip: async (layer: GeoserverLayer, area: ClipArea, format: string) =>
    saveResponse(
      await apiFetch(`/api/datasets/geoserver/clip`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: clipBody(area, { layer: layer.layer, format }),
      }),
      `${layer.name}_clip.${format}`,
    ),
};

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const units = ["KB", "MB", "GB"];
  let value = bytes / 1024;
  let i = 0;
  while (value >= 1024 && i < units.length - 1) {
    value /= 1024;
    i += 1;
  }
  return `${value.toFixed(value < 10 ? 1 : 0)} ${units[i]}`;
}
