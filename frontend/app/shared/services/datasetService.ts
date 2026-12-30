import { apiFetch, apiUpload, errorMessage, getAccessToken, refreshSession } from "../auth/authClient";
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

export type UploadProgress = {
  fraction: number;
  bytesUploaded: number;
  totalBytes: number;
  speedBps: number;
  etaSeconds?: number;
  chunkIndex: number;
  totalChunks: number;
};

const DEFAULT_CHUNK_BYTES = 8 * 1024 * 1024; // 8 MB — well under Cloudflare Tunnel's 100 MB cap
const CHUNK_TIMEOUT_MS = 120_000;
const CHUNK_MAX_RETRIES = 4;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function sendRawChunk(
  url: string,
  blob: Blob,
  onChunkLoaded: (loadedBytes: number) => void,
  registerXhr: (xhr: XMLHttpRequest | null) => void,
): Promise<{ status: number; body: any; retryAfterSec?: number }> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    registerXhr(xhr);
    xhr.open("PUT", url);
    xhr.withCredentials = true;
    xhr.timeout = CHUNK_TIMEOUT_MS;
    xhr.setRequestHeader("Content-Type", "application/octet-stream");
    const token = getAccessToken();
    if (token) xhr.setRequestHeader("Authorization", `Bearer ${token}`);
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) onChunkLoaded(e.loaded);
    };
    xhr.onload = () => {
      registerXhr(null);
      let body: any = null;
      try {
        body = JSON.parse(xhr.responseText);
      } catch {
        body = { detail: xhr.responseText };
      }
      const retryHeader = Number(xhr.getResponseHeader("Retry-After"));
      resolve({
        status: xhr.status,
        body,
        retryAfterSec: Number.isFinite(retryHeader) && retryHeader > 0 ? retryHeader : undefined,
      });
    };
    xhr.onerror = () => {
      registerXhr(null);
      reject(new Error("Network error while sending chunk"));
    };
    xhr.ontimeout = () => {
      registerXhr(null);
      reject(new Error("Chunk upload timed out"));
    };
    xhr.onabort = () => {
      registerXhr(null);
      reject(new DOMException("Upload cancelled", "AbortError"));
    };
    xhr.send(blob);
  });
}

function uploadDatasetChunked(
  files: File | File[],
  meta: { category: string; uploaderName: string; title: string; description?: string; criterion?: string; joinField?: string },
  onProgress: (p: UploadProgress) => void,
): { promise: Promise<{ status: number; body: any }>; abort: () => void } {
  const list = Array.isArray(files) ? files : [files];
  const totalBytes = list.reduce((sum, f) => sum + f.size, 0);
  let aborted = false;
  let activeXhr: XMLHttpRequest | null = null;
  let activeUploadId: string | null = null;

  const abort = () => {
    aborted = true;
    try {
      activeXhr?.abort();
    } catch {
      /* ignore */
    }
    if (activeUploadId) {
      const idToAbort = activeUploadId;
      activeUploadId = null;
      apiFetch(`/api/datasets/upload/${idToAbort}`, { method: "DELETE" }).catch(() => {});
    }
  };

  const promise = (async (): Promise<{ status: number; body: any }> => {
    // 1. Validate metadata, NAS, extensions, MIME & quota BEFORE uploading any bytes.
    const initRes = await apiFetch("/api/datasets/upload/init", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        category: meta.category,
        uploader_name: meta.uploaderName,
        title: meta.title,
        description: meta.description || null,
        criterion: meta.criterion || null,
        join_field: meta.joinField || null,
        files: list.map((f) => ({
          filename: f.name,
          size_bytes: f.size,
          content_type: f.type || null,
        })),
      }),
    });
    const initBody = await initRes.json().catch(() => ({}));
    if (!initRes.ok) {
      return { status: initRes.status, body: initBody };
    }

    const uploadId: string = initBody.upload_id;
    if (aborted) {
      apiFetch(`/api/datasets/upload/${encodeURIComponent(uploadId)}`, { method: "DELETE" }).catch(() => {});
      throw new Error("Upload cancelled");
    }
    activeUploadId = uploadId;
    const chunkSize = Math.max(512 * 1024, Math.min(Number(initBody.chunk_size) || DEFAULT_CHUNK_BYTES, 32 * 1024 * 1024));
    const totalChunks = Math.max(
      1,
      list.reduce((sum, f) => sum + Math.max(1, Math.ceil(f.size / chunkSize)), 0),
    );

    const startedAt = Date.now();
    let completedBytes = 0;
    let chunkNumber = 0;

    const report = (inFlightBytes: number) => {
      const uploaded = Math.min(totalBytes, completedBytes + inFlightBytes);
      const elapsedSec = Math.max(0.25, (Date.now() - startedAt) / 1000);
      const speedBps = uploaded / elapsedSec;
      const remaining = Math.max(0, totalBytes - uploaded);
      onProgress({
        fraction: totalBytes > 0 ? uploaded / totalBytes : 1,
        bytesUploaded: uploaded,
        totalBytes,
        speedBps,
        etaSeconds: speedBps > 0 ? remaining / speedBps : undefined,
        chunkIndex: Math.min(totalChunks, chunkNumber),
        totalChunks,
      });
    };

    try {
      // 2. Upload each file in small, retryable octet-stream chunks.
      for (let fileIdx = 0; fileIdx < list.length; fileIdx++) {
        const file = list[fileIdx];
        let offset = 0;
        if (file.size === 0) {
          chunkNumber += 1;
          report(0);
          continue;
        }
        while (offset < file.size) {
          if (aborted) throw new Error("Upload cancelled");
          const end = Math.min(file.size, offset + chunkSize);
          const slice = file.slice(offset, end);
          chunkNumber += 1;
          const url = `${BACKEND_URL}/api/datasets/upload/${encodeURIComponent(uploadId)}/chunk?file_index=${fileIdx}&offset=${offset}`;

          let chunkRes: { status: number; body: any; retryAfterSec?: number } | null = null;
          let refreshedOnce = false;
          for (let attempt = 1; attempt <= CHUNK_MAX_RETRIES; attempt++) {
            if (aborted) throw new Error("Upload cancelled");
            try {
              const res = await sendRawChunk(
                url,
                slice,
                (loaded) => report(loaded),
                (x) => {
                  activeXhr = x;
                },
              );
              if (res.status === 401 && !refreshedOnce) {
                refreshedOnce = true;
                if (await refreshSession()) {
                  attempt -= 1; // don't penalize retry count for a normal token expiry mid-upload
                  continue;
                }
              }
              if (res.status === 429 || res.status === 502 || res.status === 503 || res.status === 504) {
                if (attempt < CHUNK_MAX_RETRIES) {
                  const delayMs = res.retryAfterSec ? res.retryAfterSec * 1000 : Math.min(12_000, 1000 * 2 ** (attempt - 1));
                  await sleep(delayMs);
                  continue;
                }
              }
              chunkRes = res;
              break;
            } catch (err) {
              if (aborted || (err instanceof DOMException && err.name === "AbortError")) {
                throw new Error("Upload cancelled");
              }
              if (attempt >= CHUNK_MAX_RETRIES) {
                throw err;
              }
              await sleep(Math.min(10_000, 1000 * 2 ** (attempt - 1)));
            }
          }

          if (!chunkRes) throw new Error("Failed to upload chunk");
          if (chunkRes.status === 409 && typeof chunkRes.body?.received_bytes === "number") {
            const serverOffset = Math.max(0, Math.min(file.size, chunkRes.body.received_bytes));
            const fileStart = list.slice(0, fileIdx).reduce((s, f) => s + f.size, 0);
            completedBytes = fileStart + serverOffset;
            offset = serverOffset;
            report(0);
            continue;
          }
          if (chunkRes.status >= 400) {
            if (chunkRes.status !== 409) {
              apiFetch(`/api/datasets/upload/${encodeURIComponent(uploadId)}`, { method: "DELETE" }).catch(() => {});
              activeUploadId = null;
            }
            return { status: chunkRes.status, body: chunkRes.body };
          }
          completedBytes += end - offset;
          offset = end;
          report(0);
        }
      }

      if (aborted) throw new Error("Upload cancelled");

      // 3. Finalize: server checks integrity, magic bytes, ZIP safety, SHA-256 duplicates, moves to NAS & dispatches worker.
      const completeRes = await apiFetch(`/api/datasets/upload/${encodeURIComponent(uploadId)}/complete`, {
        method: "POST",
      });
      activeUploadId = null;
      const completeBody = await completeRes.json().catch(() => ({}));
      return { status: completeRes.status, body: completeBody };
    } catch (err) {
      if (activeUploadId) {
        apiFetch(`/api/datasets/upload/${encodeURIComponent(activeUploadId)}`, { method: "DELETE" }).catch(() => {});
        activeUploadId = null;
      }
      throw err;
    }
  })();

  return { promise, abort };
}

export const datasetService = {
  nasStatus: async (): Promise<NasStatus> =>
    json(await apiFetch(`/api/datasets/nas-status`), "Could not check NAS status"),

  list: async (filters: { category?: string; criterion?: string } = {}): Promise<Dataset[]> => {
    const params = new URLSearchParams(Object.entries(filters).filter(([, v]) => v) as [string, string][]);
    return json(await apiFetch(`/api/datasets?${params}`), "Could not load datasets");
  },

  get: async (id: number): Promise<Dataset> => json(await apiFetch(`/api/datasets/${id}`), "Could not load dataset"),

  /** Chunked, resumable upload with per-chunk retry, mid-upload token refresh, speed & ETA reporting. */
  uploadChunked: uploadDatasetChunked,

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
