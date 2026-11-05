"use client";

import { useEffect, useRef, useState } from "react";
import { Download, Loader2 } from "lucide-react";
import { ClipArea, datasetService } from "../../shared/services/datasetService";
import type { DbItem } from "../items";

/** Download the whole dataset (original or converted) or only the part inside the clip area. */
export default function DownloadMenu({ item, clipArea, clipLabel }: { item: DbItem; clipArea: ClipArea | null; clipLabel: string }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [open]);

  const run = async (task: () => Promise<void>) => {
    setBusy(true);
    setError("");
    setOpen(false);
    try {
      await task();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Download failed");
    } finally {
      setBusy(false);
    }
  };

  const whole = (format: string) =>
    run(() => (item.dataset ? datasetService.download(item.dataset, format) : datasetService.geoserverDownload(item.layer!, format)));
  const clipped = (format: string) =>
    run(() =>
      item.dataset
        ? datasetService.downloadClip(item.dataset, clipArea!, format)
        : datasetService.geoserverDownloadClip(item.layer!, clipArea!, format),
    );

  const canClip = !!clipArea && (item.kind === "raster" || item.kind === "vector");

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        title="Download"
        onClick={() => setOpen((o) => !o)}
        disabled={busy}
        className="rounded p-1.5 text-slate-500 hover:bg-slate-100 disabled:opacity-50"
      >
        {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}
      </button>
      {open ? (
        <div className="absolute right-0 top-full z-[1200] mt-1 w-56 overflow-hidden rounded-lg border border-slate-200 bg-white py-1 text-xs shadow-xl">
          <p className="px-3 pb-1 pt-1.5 text-[10px] font-bold uppercase tracking-wide text-slate-400">Whole dataset</p>
          {item.dataset ? (
            <button type="button" onClick={() => whole("original")} className="block w-full px-3 py-1.5 text-left hover:bg-slate-50">
              Original file <span className="text-slate-400">({item.dataset.original_filename.split(".").pop()})</span>
            </button>
          ) : null}
          {item.formats.map((f) => (
            <button key={f.key} type="button" onClick={() => whole(f.key)} className="block w-full px-3 py-1.5 text-left hover:bg-slate-50">
              {f.label} <span className="text-slate-400">.{f.key}</span>
            </button>
          ))}
          {canClip && item.formats.length ? (
            <>
              <p className="mt-1 border-t px-3 pb-1 pt-2 text-[10px] font-bold uppercase tracking-wide text-orange-500">Clipped · {clipLabel}</p>
              {item.formats.map((f) => (
                <button key={`c-${f.key}`} type="button" onClick={() => clipped(f.key)} className="block w-full px-3 py-1.5 text-left hover:bg-orange-50">
                  {f.label} <span className="text-slate-400">.{f.key}</span>
                </button>
              ))}
            </>
          ) : null}
        </div>
      ) : null}
      {error ? <p className="absolute right-0 top-full z-[1200] mt-1 w-56 rounded bg-red-50 p-2 text-[11px] text-red-700 shadow">{error}</p> : null}
    </div>
  );
}
