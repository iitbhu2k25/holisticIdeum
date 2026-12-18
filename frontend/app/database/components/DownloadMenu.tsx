"use client";

import { useState } from "react";
import { Download } from "lucide-react";
import type { ClipArea } from "../../shared/services/datasetService";
import type { DbItem } from "../items";
import DownloadDialog from "./DownloadDialog";

/** Opens the professional dataset export & download dialog (full extent or clipped subset). */
export default function DownloadMenu({
  item,
  clipArea,
  clipLabel,
  variant = "icon",
}: {
  item: DbItem;
  clipArea: ClipArea | null;
  clipLabel: string;
  variant?: "icon" | "button" | "ghost";
}) {
  const [open, setOpen] = useState(false);

  return (
    <>
      {variant === "button" ? (
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="inline-flex items-center gap-1 rounded border border-sky-700 bg-sky-800 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-sky-900"
        >
          <Download className="h-3 w-3" />
          Download
        </button>
      ) : variant === "ghost" ? (
        <button
          type="button"
          title="Download"
          aria-label={`Download ${item.title}`}
          onClick={(e) => { e.stopPropagation(); setOpen(true); }}
          className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-500 transition hover:bg-slate-100 hover:text-slate-900"
        >
          <Download className="h-4 w-4" />
        </button>
      ) : (
        <button
          type="button"
          title="Export & Download Dataset"
          onClick={() => setOpen(true)}
          className="inline-flex items-center gap-1 rounded border border-slate-200 bg-white px-2 py-1 text-[11px] font-semibold text-slate-700 hover:border-sky-700 hover:bg-sky-50 hover:text-sky-800"
        >
          <Download className="h-3.5 w-3.5" />
          <span className="hidden sm:inline">Download</span>
        </button>
      )}
      {open ? (
        <DownloadDialog
          item={item}
          clipArea={clipArea}
          clipLabel={clipLabel}
          onClose={() => setOpen(false)}
        />
      ) : null}
    </>
  );
}
