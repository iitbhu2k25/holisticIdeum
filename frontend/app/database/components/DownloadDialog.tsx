"use client";

import { useEffect, useMemo, useState } from "react";
import { Download, FileSpreadsheet, Globe, Layers, Loader2, Scissors, X } from "lucide-react";
import { ClipArea, datasetService, formatBytes } from "../../shared/services/datasetService";
import { notify } from "../../shared/notifications/notify";
import { KIND_LABEL, type DbItem } from "../items";

type FormatMeta = {
  key: string;
  label: string;
  ext: string;
  description: string;
};

const FORMAT_DETAILS: Record<string, { ext: string; description: string }> = {
  original: { ext: "Original", description: "Unmodified source file exactly as archived in the repository" },
  geojson: { ext: ".geojson", description: "RFC 7946 GeoJSON (WGS84 EPSG:4326) for web GIS & QGIS" },
  gpkg: { ext: ".gpkg", description: "OGC GeoPackage SQLite spatial container" },
  shp: { ext: ".zip", description: "ESRI Shapefile archive (.shp, .shx, .dbf, .prj)" },
  kml: { ext: ".kml", description: "Keyhole Markup Language for Google Earth" },
  csv: { ext: ".csv", description: "Comma-separated values (tabular / WKT geometry)" },
  xlsx: { ext: ".xlsx", description: "Microsoft Excel spreadsheet workbook" },
  tif: { ext: ".tif", description: "Georeferenced Cloud-Optimised GeoTIFF raster" },
  json: { ext: ".json", description: "Structured JSON records" },
};

export default function DownloadDialog({
  item,
  clipArea,
  clipLabel,
  onClose,
}: {
  item: DbItem;
  clipArea: ClipArea | null;
  clipLabel: string;
  onClose: () => void;
}) {
  const canClip = !!clipArea && (item.kind === "raster" || item.kind === "vector") && item.formats.length > 0;

  const formatOptions = useMemo<FormatMeta[]>(() => {
    const out: FormatMeta[] = [];
    if (item.dataset) {
      const origExt = (item.dataset.original_filename.split(".").pop() || "file").toLowerCase();
      out.push({
        key: "original",
        label: `Original Source File (.${origExt})`,
        ext: `.${origExt}`,
        description: FORMAT_DETAILS.original.description,
      });
    }
    for (const f of item.formats) {
      const info = FORMAT_DETAILS[f.key] ?? { ext: `.${f.key}`, description: `Exported ${f.label} format` };
      out.push({
        key: f.key,
        label: f.label,
        ext: info.ext,
        description: info.description,
      });
    }
    return out;
  }, [item]);

  const [scope, setScope] = useState<"full" | "clip">(canClip ? "clip" : "full");
  const [selectedFormat, setSelectedFormat] = useState<string>(() => {
    if (canClip && item.formats.length) return item.formats[0].key;
    return formatOptions[0]?.key ?? "original";
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  // When switching to clipped scope, "original" is not valid (clips require an exported spatial format).
  const availableFormats = useMemo(
    () => (scope === "clip" ? formatOptions.filter((f) => f.key !== "original") : formatOptions),
    [scope, formatOptions],
  );

  useEffect(() => {
    if (!availableFormats.some((f) => f.key === selectedFormat) && availableFormats.length) {
      setSelectedFormat(availableFormats[0].key);
    }
  }, [availableFormats, selectedFormat]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !busy) onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [busy, onClose]);

  const handleDownload = async () => {
    setBusy(true);
    setError("");
    try {
      if (scope === "clip" && canClip) {
        if (item.dataset) {
          await datasetService.downloadClip(item.dataset, clipArea!, selectedFormat);
        } else if (item.layer) {
          await datasetService.geoserverDownloadClip(item.layer, clipArea!, selectedFormat);
        }
      } else {
        if (item.dataset) {
          await datasetService.download(item.dataset, selectedFormat);
        } else if (item.layer) {
          await datasetService.geoserverDownload(item.layer, selectedFormat);
        }
      }
      notify.success(`Downloading "${item.title}".`, { title: "Download started" });
      onClose();
    } catch (e) {
      const msg = e instanceof Error ? e.message : "Download failed";
      setError(msg);
      notify.error(msg, { title: "Download failed" });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[3200] flex items-center justify-center bg-slate-950/50 p-4"
      onClick={() => { if (!busy) onClose(); }}
      role="dialog"
      aria-modal="true"
      aria-labelledby="dl-modal-title"
    >
      <div
        className="w-full max-w-xl overflow-hidden rounded-md border border-slate-300 bg-white shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Institutional Header Bar */}
        <div className="flex items-center justify-between border-b border-slate-700 bg-slate-900 px-5 py-3.5 text-white">
          <div className="flex items-center gap-2.5">
            <Download className="h-4 w-4 text-sky-300" />
            <div>
              <h2 id="dl-modal-title" className="text-sm font-semibold tracking-wide">
                Dataset Export &amp; Download
              </h2>
              <p className="text-[11px] text-slate-300">SRMT–DSS Data Repository · SLCR, IIT (BHU)</p>
            </div>
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={onClose}
            aria-label="Close download dialog"
            className="rounded p-1 text-slate-300 hover:bg-slate-800 hover:text-white disabled:opacity-40"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="max-h-[78vh] space-y-5 overflow-y-auto p-5">
          {/* Metadata Summary Table */}
          <div className="rounded border border-slate-200 bg-slate-50">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-white px-3.5 py-2.5">
              <div className="min-w-0">
                <p className="truncate text-sm font-semibold text-slate-900" title={item.title}>
                  {item.title}
                </p>
                {item.remark ? (
                  <p className="mt-0.5 text-xs text-slate-500">{item.remark}</p>
                ) : null}
              </div>
              <span
                className={`shrink-0 rounded px-2 py-0.5 text-[11px] font-semibold ${
                  item.origin === "dss"
                    ? "border border-rose-200 bg-rose-50 text-rose-800"
                    : "border border-slate-200 bg-slate-100 text-slate-700"
                }`}
              >
                {item.origin === "dss" ? "SLCR DSS Calculated" : "Collected / External"}
              </span>
            </div>
            <dl className="grid grid-cols-2 gap-x-4 gap-y-2 px-3.5 py-2.5 text-xs sm:grid-cols-3">
              <div>
                <dt className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">Pillar / Category</dt>
                <dd className="mt-0.5 font-medium text-slate-800">
                  {item.pillarNumber <= 7 ? `${item.pillarNumber}. ${item.pillarLabel}` : item.group}
                </dd>
              </div>
              <div>
                <dt className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">Classification</dt>
                <dd className="mt-0.5 font-medium text-slate-800">{item.criterion || "General"}</dd>
              </div>
              <div>
                <dt className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">Data Type</dt>
                <dd className="mt-0.5 font-medium text-slate-800">{KIND_LABEL[item.kind]} · {item.dataTypeLabel}</dd>
              </div>
              <div>
                <dt className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">Source</dt>
                <dd className="mt-0.5 font-medium text-slate-800">{item.sourceLabel}</dd>
              </div>
              {item.dataset ? (
                <div>
                  <dt className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">File Size</dt>
                  <dd className="mt-0.5 font-medium text-slate-800">{formatBytes(item.dataset.size_bytes)}</dd>
                </div>
              ) : null}
              {item.dataset?.feature_count != null && item.kind !== "file" ? (
                <div>
                  <dt className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">Records</dt>
                  <dd className="mt-0.5 font-medium text-slate-800">
                    {item.dataset.feature_count.toLocaleString()} {item.kind === "table" ? "rows" : "features"}
                  </dd>
                </div>
              ) : null}
            </dl>
          </div>

          {/* Step 1: Spatial Extent */}
          <div>
            <p className="mb-2 flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-slate-600">
              <Globe className="h-3.5 w-3.5 text-slate-500" />
              1. Spatial Extent
            </p>
            <div className="grid gap-2 sm:grid-cols-2">
              <label
                className={`flex cursor-pointer items-start gap-2.5 rounded border p-3 ${
                  scope === "full"
                    ? "border-sky-700 bg-sky-50/50"
                    : "border-slate-200 bg-white hover:border-slate-300"
                }`}
              >
                <input
                  type="radio"
                  name="dl-scope"
                  checked={scope === "full"}
                  onChange={() => setScope("full")}
                  className="mt-0.5 accent-sky-700"
                />
                <div className="text-xs">
                  <p className="font-semibold text-slate-900">Full Dataset Extent</p>
                  <p className="mt-0.5 text-slate-500">Download complete study-area dataset</p>
                </div>
              </label>

              <label
                className={`flex items-start gap-2.5 rounded border p-3 ${
                  !canClip
                    ? "cursor-not-allowed border-slate-200 bg-slate-50 opacity-60"
                    : scope === "clip"
                      ? "cursor-pointer border-sky-700 bg-sky-50/50"
                      : "cursor-pointer border-slate-200 bg-white hover:border-slate-300"
                }`}
              >
                <input
                  type="radio"
                  name="dl-scope"
                  disabled={!canClip}
                  checked={scope === "clip"}
                  onChange={() => setScope("clip")}
                  className="mt-0.5 accent-sky-700"
                />
                <div className="min-w-0 text-xs">
                  <p className="flex items-center gap-1 font-semibold text-slate-900">
                    <Scissors className="h-3 w-3 text-orange-700" />
                    Clipped Subset
                  </p>
                  <p className="mt-0.5 truncate text-slate-500" title={clipLabel}>
                    {canClip ? clipLabel : "Select zones or draw area on map to enable"}
                  </p>
                </div>
              </label>
            </div>
          </div>

          {/* Step 2: Output Format */}
          <div>
            <p className="mb-2 flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-slate-600">
              {item.kind === "table" ? (
                <FileSpreadsheet className="h-3.5 w-3.5 text-slate-500" />
              ) : (
                <Layers className="h-3.5 w-3.5 text-slate-500" />
              )}
              2. Output File Format
            </p>
            <div className="divide-y divide-slate-200 rounded border border-slate-200">
              {availableFormats.map((fmt) => {
                const active = selectedFormat === fmt.key;
                return (
                  <label
                    key={fmt.key}
                    className={`flex cursor-pointer items-center gap-3 px-3.5 py-2.5 ${
                      active ? "bg-sky-50/60" : "bg-white hover:bg-slate-50"
                    }`}
                  >
                    <input
                      type="radio"
                      name="dl-format"
                      checked={active}
                      onChange={() => setSelectedFormat(fmt.key)}
                      className="accent-sky-700"
                    />
                    <div className="min-w-0 flex-1">
                      <p className="text-xs font-semibold text-slate-900">{fmt.label}</p>
                      <p className="text-[11px] text-slate-500">{fmt.description}</p>
                    </div>
                    <span className="shrink-0 rounded border border-slate-200 bg-slate-100 px-2 py-0.5 font-mono text-[11px] font-medium text-slate-700">
                      {fmt.ext}
                    </span>
                  </label>
                );
              })}
            </div>
          </div>

          {error ? (
            <div className="rounded border border-red-300 bg-red-50 px-3 py-2 text-xs text-red-800">
              {error}
            </div>
          ) : null}
        </div>

        {/* Footer Action Bar */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 bg-slate-50 px-5 py-3">
          <p className="text-[11px] text-slate-500">
            Format: <span className="font-semibold text-slate-700">{availableFormats.find((f) => f.key === selectedFormat)?.ext ?? selectedFormat}</span>
            {" · "}
            Extent: <span className="font-semibold text-slate-700">{scope === "clip" ? "Clipped" : "Full"}</span>
          </p>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={onClose}
              className="rounded border border-slate-300 bg-white px-3.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={busy || !availableFormats.length}
              onClick={handleDownload}
              className="inline-flex items-center gap-1.5 rounded bg-sky-800 px-4 py-1.5 text-xs font-semibold text-white hover:bg-sky-900 disabled:opacity-50"
            >
              {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Download className="h-3.5 w-3.5" />}
              {busy ? "Preparing file…" : "Download Dataset"}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
