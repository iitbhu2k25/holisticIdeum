"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Database, FileText, Loader2, LocateFixed, Search, Table2, X } from "lucide-react";
import { DATASET_CATEGORIES } from "../../shared/config";
import { RowsDialog } from "../../shared/components/DatasetCatalog";
import type { ViewStatus } from "../../shared/map/DatasetLayer";
import DocumentViewer from "../../database/components/DocumentViewer";
import KindBadge from "../../database/components/KindBadge";
import { browseCategory, browseCategoryLabel, canMap, matchesSearch, OTHER_LAYERS_LABEL, sortByTitle, type DbItem } from "../../database/items";

/** "Database" button in the master panel: opens a search over all data, ticked layers go on the main map. */
export default function DatabaseSearch({
  open, onOpenChange, items, loading, error, visibleKeys, onToggle, onClear, onZoomTo, statuses, clipLabel,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  items: DbItem[];
  loading: boolean;
  error: string;
  visibleKeys: string[];
  onToggle: (key: string) => void;
  onClear: () => void;
  onZoomTo: (bbox: [number, number, number, number]) => void;
  statuses: Record<string, ViewStatus>;
  clipLabel: string;
}) {
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState("all");
  const [docFor, setDocFor] = useState<DbItem | null>(null);
  const [rowsFor, setRowsFor] = useState<DbItem | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  // the master panel clips overflow, so the search is portalled and placed above the button
  const anchor = open ? button.current?.getBoundingClientRect() : null;

  useEffect(() => {
    if (!open || docFor || rowsFor) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onOpenChange(false); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, docFor, rowsFor, onOpenChange]);

  const results = useMemo(
    () => sortByTitle(items.filter((i) => (category === "all" || browseCategory(i) === category) && matchesSearch(i, search))),
    [items, category, search],
  );

  return (
    <>
      <button ref={button} type="button" aria-expanded={open} onClick={() => onOpenChange(!open)}
        className={`mt-2 flex w-full items-center gap-2 rounded-lg border px-3 py-2 text-left text-xs font-semibold ${
          open ? "border-blue-300/70 bg-blue-500/30 text-white" : "border-blue-400/30 bg-white/5 text-blue-100 hover:bg-white/10"
        }`}>
        <Database className="h-4 w-4 shrink-0 text-blue-300" />
        <span className="flex-1">Database</span>
        {visibleKeys.length ? <span className="rounded bg-blue-500 px-1.5 py-0.5 text-[10px] text-white">{visibleKeys.length} on map</span> : null}
        <Search className="h-3.5 w-3.5 shrink-0 text-blue-200" />
      </button>

      {open && anchor ? createPortal(
        <div role="dialog" aria-label="Search the database"
          className="fixed z-[2000] flex -translate-x-1/2 flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-2xl"
          style={{
            left: anchor.left + anchor.width / 2,
            bottom: window.innerHeight - anchor.top + 8,
            width: "min(540px, 94vw)",
            height: Math.max(260, Math.min(480, anchor.top - 24)),
          }}>
          <div className="flex items-center gap-2 border-b border-slate-200 p-3">
            <label className="flex min-w-0 flex-1 items-center gap-2 rounded-md border border-slate-300 px-2.5 py-1.5 focus-within:border-sky-600">
              <Search className="h-4 w-4 shrink-0 text-slate-400" />
              <input autoFocus value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Search data" placeholder="Search data" className="w-full bg-transparent text-sm text-slate-900 outline-none" />
            </label>
            <select aria-label="Category" value={category} onChange={(e) => setCategory(e.target.value)} className="w-40 rounded-md border border-slate-300 bg-white px-2 py-1.5 text-sm text-slate-700">
              <option value="all">All categories</option>
              {DATASET_CATEGORIES.map((c) => <option key={c.key} value={c.key}>{c.label}</option>)}
              <option value="geoserver">{OTHER_LAYERS_LABEL}</option>
            </select>
            <button type="button" aria-label="Close database" onClick={() => onOpenChange(false)} className="rounded p-1 text-slate-500 hover:bg-slate-100"><X className="h-4 w-4" /></button>
          </div>

          {error ? <p role="alert" className="border-b border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">{error}</p> : null}

          <ul className="min-h-0 flex-1 overflow-y-auto">
            {results.map((item) => {
              const on = visibleKeys.includes(item.key);
              const st = on ? statuses[item.key] : undefined;
              const text = (
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[13px] font-medium text-slate-900" title={item.title}>{item.title}</span>
                  <span className="block truncate text-xs text-slate-500">{browseCategoryLabel(item)}</span>
                  {st?.error ? <span className="block text-xs text-red-700">{st.error}</span> : null}
                </span>
              );
              return (
                <li key={item.key} className={`flex items-center gap-2 border-b border-slate-100 px-3 py-2 ${on ? "bg-sky-50" : "hover:bg-slate-50"}`}>
                  {canMap(item) ? (
                    <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-2.5">
                      <input type="checkbox" checked={on} onChange={() => onToggle(item.key)} className="h-4 w-4 shrink-0 accent-sky-700" />
                      {text}
                    </label>
                  ) : (
                    <button type="button" onClick={() => (item.kind === "table" ? setRowsFor(item) : setDocFor(item))} className="flex min-w-0 flex-1 items-center gap-2.5 text-left">
                      {item.kind === "table" ? <Table2 className="h-4 w-4 shrink-0 text-slate-400" /> : <FileText className="h-4 w-4 shrink-0 text-slate-400" />}
                      {text}
                    </button>
                  )}
                  {st?.loading ? <Loader2 className="h-4 w-4 shrink-0 animate-spin text-slate-400" /> : null}
                  {on && item.bbox ? (
                    <button type="button" title="Zoom to layer" aria-label={`Zoom to ${item.title}`} onClick={() => onZoomTo(item.bbox!)} className="rounded p-1 text-slate-500 hover:bg-white"><LocateFixed className="h-4 w-4" /></button>
                  ) : null}
                  <KindBadge kind={item.kind} />
                </li>
              );
            })}
            {!results.length ? <li className="px-3 py-10 text-center text-sm text-slate-500">{loading ? "Loading data…" : "No data matches your search."}</li> : null}
          </ul>

          <div className="flex items-center justify-between gap-3 border-t border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-600">
            <span className="truncate">{results.length} result{results.length === 1 ? "" : "s"} · {clipLabel}</span>
            {visibleKeys.length ? <button type="button" onClick={onClear} className="shrink-0 font-medium text-sky-800 hover:underline">Remove all from map</button> : null}
          </div>
        </div>,
        document.body,
      ) : null}

      {docFor?.dataset ? createPortal(<DocumentViewer dataset={docFor.dataset} onClose={() => setDocFor(null)} />, document.body) : null}
      {rowsFor?.dataset ? createPortal(<RowsDialog dataset={rowsFor.dataset} onClose={() => setRowsFor(null)} />, document.body) : null}
    </>
  );
}
