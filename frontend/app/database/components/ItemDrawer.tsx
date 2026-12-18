"use client";

import { useEffect, useState } from "react";
import { Download, FileText, Map as MapIcon, Table2, X } from "lucide-react";
import { formatBytes } from "../../shared/services/datasetService";
import { browseCategoryLabel, canMap, KIND_LABEL, type DbItem } from "../items";
import DownloadDialog from "./DownloadDialog";
import { CategoryChip, formatDate, KindIcon } from "./ui";

/** Side panel with everything known about one item, and what can be done with it. */
export default function ItemDrawer({
  item, color, onClose, onViewOnMap, onOpenRows, onOpenDoc,
}: {
  item: DbItem;
  color: string;
  onClose: () => void;
  onViewOnMap: (item: DbItem) => void;
  onOpenRows: (item: DbItem) => void;
  onOpenDoc: (item: DbItem) => void;
}) {
  const [downloading, setDownloading] = useState(false);
  useEffect(() => {
    if (downloading) return; // Esc then closes only the download dialog
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, downloading]);

  const ds = item.dataset;
  const filename = ds?.original_filename ?? item.layer?.original_filename ?? null;
  const sizeBytes = ds?.size_bytes ?? item.layer?.size_bytes ?? null;
  const addedAt = ds?.created_at ?? item.layer?.created_at ?? null;
  const formatLabel = ds
    ? ds.source_format.toUpperCase()
    : filename?.includes(".")
      ? filename.split(".").pop()!.toUpperCase()
      : null;

  const fields: [string, string | null | undefined][] = [
    ["Category", browseCategoryLabel(item)],
    ["Parameter", item.criterion],
    ["Type", KIND_LABEL[item.kind]],
    ["Data type", item.dataTypeLabel !== KIND_LABEL[item.kind] ? item.dataTypeLabel : null],
    ["Source", item.sourceLabel],
    ["Origin", item.origin === "dss" ? "SLCR DSS calculated" : "Collected / external"],
    ["File", filename],
    ["Format", formatLabel],
    ["Size", sizeBytes != null ? formatBytes(sizeBytes) : null],
    [ds?.kind === "table" ? "Rows" : "Features", ds?.feature_count != null ? ds.feature_count.toLocaleString() : null],
    ["Added by", ds?.uploader_name],
    ["Added", addedAt ? formatDate(addedAt) : null],
    ["Layer", item.layer?.layer ?? ds?.geoserver_layer],
    ["Extent", item.bbox ? item.bbox.map((v) => v.toFixed(3)).join(", ") : null],
    ["Description", ds?.description],
    ["Remark", item.remark],
  ];

  const button = "inline-flex flex-1 items-center justify-center gap-2 rounded-lg px-3 py-2 text-sm font-semibold transition";

  return (
    <div className="fixed inset-0 z-[1200] flex justify-end" role="dialog" aria-modal="true" aria-label={item.title}>
      <button type="button" aria-label="Close details" onClick={onClose} className="absolute inset-0 bg-slate-900/30 backdrop-blur-[2px]" />
      <aside className="relative flex h-full w-full max-w-md flex-col bg-white shadow-2xl animate-[slideIn_.18s_ease-out]">
        <style>{"@keyframes slideIn{from{transform:translateX(24px);opacity:0}to{transform:none;opacity:1}}"}</style>
        <div className="h-1.5 shrink-0" style={{ background: color }} />
        <header className="flex items-start gap-3 border-b border-slate-100 p-5">
          <KindIcon kind={item.kind} size="lg" />
          <div className="min-w-0 flex-1">
            <h2 className="text-lg font-semibold leading-snug text-slate-900">{item.title}</h2>
            <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
              <CategoryChip label={browseCategoryLabel(item)} color={color} />
            </div>
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700">
            <X className="h-5 w-5" />
          </button>
        </header>

        <dl className="min-h-0 flex-1 divide-y divide-slate-100 overflow-y-auto px-5">
          {fields.filter(([, v]) => v).map(([k, v]) => (
            <div key={k} className="grid grid-cols-[120px_1fr] gap-3 py-2.5 text-sm">
              <dt className="text-slate-500">{k}</dt>
              <dd className="break-words font-medium text-slate-800">{v}</dd>
            </div>
          ))}
        </dl>

        <footer className="flex flex-wrap gap-2 border-t border-slate-100 bg-slate-50/70 p-4">
          {canMap(item) ? (
            <button type="button" onClick={() => { onClose(); onViewOnMap(item); }} className={`${button} bg-sky-700 text-white shadow-sm hover:bg-sky-800`}>
              <MapIcon className="h-4 w-4" /> View on map
            </button>
          ) : null}
          {item.kind === "table" || (item.kind === "vector" && ds) ? (
            <button type="button" onClick={() => onOpenRows(item)} className={`${button} border border-slate-300 bg-white text-slate-700 hover:bg-slate-100`}>
              <Table2 className="h-4 w-4" /> View table
            </button>
          ) : null}
          {item.kind === "file" ? (
            <button type="button" onClick={() => onOpenDoc(item)} className={`${button} bg-sky-700 text-white shadow-sm hover:bg-sky-800`}>
              <FileText className="h-4 w-4" /> Open document
            </button>
          ) : null}
          <button type="button" onClick={() => setDownloading(true)} className={`${button} border border-slate-300 bg-white text-slate-700 hover:bg-slate-100`}>
            <Download className="h-4 w-4" /> Download
          </button>
        </footer>
        {downloading ? <DownloadDialog item={item} clipArea={null} clipLabel="" onClose={() => setDownloading(false)} /> : null}
      </aside>
    </div>
  );
}
