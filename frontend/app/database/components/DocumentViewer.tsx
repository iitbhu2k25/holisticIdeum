"use client";

import { useEffect, useState } from "react";
import { Download, ExternalLink, FileText, X } from "lucide-react";
import { Dataset, datasetService, formatBytes } from "../../shared/services/datasetService";
import { notify } from "../../shared/notifications/notify";

/** Opens an uploaded document over the map: PDF viewer, image, text, or a download card. */
export default function DocumentViewer({ dataset, onClose }: { dataset: Dataset; onClose: () => void }) {
  const url = datasetService.fileUrl(dataset.id);
  const [text, setText] = useState<string | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    setText(null);
    setError("");
    if (dataset.preview !== "text") return;
    fetch(url)
      .then((r) => (r.ok ? r.text() : Promise.reject(new Error(`Could not open the file (${r.status})`))))
      .then((t) => setText(t.length > 500_000 ? `${t.slice(0, 500_000)}\n\n… (truncated — download for the full file)` : t))
      .catch((e) => setError(e.message));
  }, [dataset.id, dataset.preview, url]);

  const download = () =>
    datasetService
      .download(dataset)
      .then(() => notify.success(`Downloading "${dataset.title}".`, { title: "Download started" }))
      .catch((e) => notify.error(e instanceof Error ? e.message : "Download failed", { title: "Download failed" }));

  return (
    <div className="fixed inset-0 z-[3100] flex items-center justify-center bg-slate-950/50 p-4" onClick={onClose}>
      <div className="flex h-[85vh] w-full max-w-5xl flex-col overflow-hidden rounded-md border border-slate-300 bg-white shadow-xl" onClick={(e) => e.stopPropagation()}>
      <div className="flex items-center gap-3 border-b px-4 py-2.5">
        <FileText className="h-5 w-5 shrink-0 text-slate-500" />
        <div className="min-w-0 flex-1">
          <p className="truncate font-semibold text-slate-900" title={dataset.title}>{dataset.title}</p>
          <p className="truncate text-xs text-slate-500">
            {dataset.original_filename} · {formatBytes(dataset.size_bytes)}
            {dataset.uploader_name ? ` · added by ${dataset.uploader_name}` : ""} · {new Date(dataset.created_at).toLocaleDateString()}
          </p>
        </div>
        {dataset.preview ? (
          <a href={url} target="_blank" rel="noopener noreferrer" title="Open in a new tab" className="rounded p-1.5 text-slate-500 hover:bg-slate-100">
            <ExternalLink className="h-4 w-4" />
          </a>
        ) : null}
        <button type="button" onClick={download} title="Download" className="rounded p-1.5 text-slate-500 hover:bg-slate-100">
          <Download className="h-4 w-4" />
        </button>
        <button type="button" onClick={onClose} title="Close" className="rounded p-1.5 text-slate-500 hover:bg-slate-100">
          <X className="h-4 w-4" />
        </button>
      </div>

      <div className="min-h-0 flex-1 bg-slate-50">
        {dataset.preview === "pdf" ? <iframe src={url} title={dataset.title} className="h-full w-full border-0" /> : null}
        {dataset.preview === "image" ? (
          <div className="flex h-full items-center justify-center overflow-auto p-4">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={url} alt={dataset.title} className="max-h-full max-w-full object-contain shadow" />
          </div>
        ) : null}
        {dataset.preview === "text" ? (
          <pre className="h-full overflow-auto whitespace-pre-wrap p-4 font-mono text-xs text-slate-800">
            {error || (text ?? "Loading…")}
          </pre>
        ) : null}
        {!dataset.preview ? (
          <div className="flex h-full flex-col items-center justify-center gap-3 p-6 text-center">
            <FileText className="h-12 w-12 text-slate-300" />
            <p className="text-sm text-slate-600">
              <strong>.{dataset.original_filename.split(".").pop()}</strong> files can’t be shown in the browser.
            </p>
            <button type="button" onClick={download} className="inline-flex items-center gap-2 rounded-lg bg-sky-700 px-4 py-2 text-sm font-semibold text-white hover:bg-sky-800">
              <Download className="h-4 w-4" /> Download {formatBytes(dataset.size_bytes)}
            </button>
          </div>
        ) : null}
      </div>
      </div>
    </div>
  );
}
