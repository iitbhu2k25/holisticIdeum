"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle, CheckCircle2, ChevronDown, ChevronsDownUp, ChevronsUpDown, CloudUpload, FileUp, Loader2, RefreshCw,
  RotateCcw, Trash2, XCircle,
} from "lucide-react";
import { DATASET_CATEGORIES } from "../../shared/config";
import { getDictionaryCriteriaGroups } from "../../shared/data-dictionary";
import { Dataset, datasetService, formatBytes } from "../../shared/services/datasetService";
import { loadDatasets } from "../../shared/components/DatasetCatalog";
import { useAuth } from "../../shared/auth/useAuth";

const MAX_BYTES = 1024 ** 3;
// any file is accepted; geo formats become map layers, everything else is kept as a document
const OTHER = "__other__";
const NAME_KEY = "dss_uploader_name";

type QueueItem = {
  key: string;
  file: File;
  progress: number;
  state: "waiting" | "uploading" | "done" | "duplicate" | "error";
  message?: string;
};

const FORMAT_HELP = [
  ["Raster", "GeoTIFF (.tif) with a coordinate system"],
  ["Shapefile", ".zip containing .shp, .shx, .dbf and .prj"],
  ["Vector", "GeoJSON, GeoPackage (.gpkg) or KML"],
  ["CSV / Excel", "lat/lon columns → points; otherwise a column with zone names (A, B, …) is joined to the zones; otherwise kept as a table"],
  ["Any other file", "PDF, Word, PowerPoint, images, text … are stored as they are; PDFs and images open in the Database viewer, the rest can be downloaded"],
];

function StatusBadge({ ds }: { ds: Dataset }) {
  if (ds.status === "ready") return <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-xs font-medium text-emerald-700"><CheckCircle2 className="h-3 w-3" />Ready</span>;
  if (ds.status === "failed") return <span className="inline-flex items-center gap-1 rounded-full bg-red-50 px-2 py-0.5 text-xs font-medium text-red-700"><XCircle className="h-3 w-3" />Failed</span>;
  return <span className="inline-flex items-center gap-1 rounded-full bg-sky-50 px-2 py-0.5 text-xs font-medium text-sky-700"><Loader2 className="h-3 w-3 animate-spin" />Processing</span>;
}

function datasetNote(ds: Dataset): string {
  const i = ds.info || {};
  if (i.csv_mode === "points") return `Points from ${i.lat_column}/${i.lon_column}${i.skipped_rows ? `, ${i.skipped_rows} rows without coordinates skipped` : ""}`;
  if (i.csv_mode === "zone_join") {
    const missed = i.unmatched_values?.length ? `; not matched: ${i.unmatched_values.slice(0, 5).join(", ")}${i.unmatched_values.length > 5 ? "…" : ""}` : "";
    return `Joined to zones on "${i.join_column}" (${i.matched_rows} rows)${missed}`;
  }
  if (i.csv_mode === "table") return "No coordinates or zone names found — kept as a table";
  if (ds.kind === "file") return ds.preview ? `Document · opens in the Database viewer` : "Document · download only";
  if (ds.kind === "raster" && i.crs) return `${i.width}×${i.height} px · ${i.bands} band · ${i.crs}`;
  if (i.geometry_types) return i.geometry_types.join(", ");
  return "";
}

export default function DatasetAdminPage() {
  const { user } = useAuth();
  const [category, setCategory] = useState<string>(DATASET_CATEGORIES[0].key);
  const [criterion, setCriterion] = useState("");
  const [otherCriterion, setOtherCriterion] = useState("");
  const [title, setTitle] = useState("");
  const [uploaderName, setUploaderName] = useState("");
  const [joinField, setJoinField] = useState("");
  const [queue, setQueue] = useState<QueueItem[]>([]);
  const [dragging, setDragging] = useState(false);
  const [datasets, setDatasets] = useState<Dataset[]>([]);
  const [listError, setListError] = useState("");
  const [filter, setFilter] = useState<string>("all");
  // category groups start collapsed; this holds the ones opened
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const fileInput = useRef<HTMLInputElement>(null);
  const uploading = queue.some((q) => q.state === "uploading");
  const isOther = category === "other";

  const criteriaGroups = useMemo(() => getDictionaryCriteriaGroups(category), [category]);
  const selectedEntry = useMemo(() => {
    for (const g of criteriaGroups) {
      const found = g.items.find((i) => i.value === criterion);
      if (found) return found;
    }
    return null;
  }, [criteriaGroups, criterion]);

  const refresh = useCallback(async () => {
    try {
      setDatasets(await loadDatasets(true));
      setListError("");
    } catch (err) {
      setListError(err instanceof Error ? err.message : "Could not load datasets");
    }
  }, []);

  useEffect(() => { void refresh(); }, [refresh]);

  // remember who is uploading on this computer
  useEffect(() => {
    try { setUploaderName(localStorage.getItem(NAME_KEY) || ""); } catch { /* storage unavailable */ }
  }, []);
  useEffect(() => {
    try { if (uploaderName.trim()) localStorage.setItem(NAME_KEY, uploaderName.trim()); } catch { /* storage unavailable */ }
  }, [uploaderName]);

  // poll while anything is still being processed
  useEffect(() => {
    if (!datasets.some((d) => d.status === "processing")) return;
    const t = setInterval(refresh, 3000);
    return () => clearInterval(t);
  }, [datasets, refresh]);

  const addFiles = (files: FileList | File[]) => {
    const items: QueueItem[] = Array.from(files).map((file) => ({
      key: `${file.name}-${file.size}-${file.lastModified}`,
      file,
      progress: 0,
      state: file.size > MAX_BYTES ? "error" : "waiting",
      message: file.size > MAX_BYTES ? "Larger than the 1 GB limit" : undefined,
    }));
    // finished rows are dropped, so choosing the same file again re-queues it (and shows the duplicate notice)
    setQueue((prev) => {
      const pending = prev.filter((p) => p.state === "uploading" || p.state === "waiting");
      return [...pending, ...items.filter((i) => !pending.some((p) => p.key === i.key))];
    });
  };

  const patch = (key: string, change: Partial<QueueItem>) =>
    setQueue((prev) => prev.map((q) => (q.key === key ? { ...q, ...change } : q)));

  const startUpload = async () => {
    const chosenCriterion = criterion === OTHER ? otherCriterion.trim() : criterion;
    const waiting = queue.filter((q) => q.state === "waiting");
    for (const item of waiting) {
      patch(item.key, { state: "uploading", progress: 0 });
      try {
        const { promise } = datasetService.upload(
          item.file,
          {
            category,
            uploaderName: uploaderName.trim(),
            criterion: chosenCriterion || undefined,
            title: waiting.length === 1 && title.trim() ? title.trim() : undefined,
            joinField: joinField.trim() || undefined,
          },
          (p) => patch(item.key, { progress: p }),
        );
        const { status, body } = await promise;
        if (status === 409) patch(item.key, { state: "duplicate", message: body?.detail });
        else if (status >= 400) patch(item.key, { state: "error", message: body?.detail || `Upload failed (${status})` });
        else patch(item.key, { state: "done", progress: 1, message: "Uploaded — processing on the server" });
      } catch (err) {
        patch(item.key, { state: "error", message: err instanceof Error ? err.message : "Upload failed" });
      }
    }
    setTitle("");
    await refresh();
  };

  const remove = async (ds: Dataset) => {
    if (!confirm(`Delete "${ds.title}"? This removes the file and its map layer for everyone.`)) return;
    try {
      await datasetService.remove(ds.id);
      await refresh();
    } catch (err) {
      alert(err instanceof Error ? err.message : "Delete failed");
    }
  };

  const retry = async (ds: Dataset) => {
    await datasetService.retry(ds.id).catch((err) => alert(err.message));
    await refresh();
  };

  // types already used under Other, offered as suggestions so the same type is spelled the same way
  const otherTypes = useMemo(
    () => Array.from(new Set(datasets.filter((d) => d.category === "other" && d.criterion).map((d) => d.criterion as string))).sort(),
    [datasets],
  );

  const shown = filter === "all" ? datasets : datasets.filter((d) => d.category === filter);
  // Ganga order, then each Other type A–Z; titles A–Z inside a group
  const groups = useMemo(() => {
    const byName = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" });
    const map = new Map<string, { name: string; color: string; order: number; items: Dataset[] }>();
    for (const ds of shown) {
      const idx = DATASET_CATEGORIES.findIndex((c) => c.key === ds.category);
      const cat = DATASET_CATEGORIES[idx];
      const name = ds.category === "other" ? `Base / Common Data · ${ds.criterion || "General"}` : cat?.label ?? ds.category_label;
      const g = map.get(name) ?? { name, color: cat?.color ?? "#64748b", order: idx < 0 ? DATASET_CATEGORIES.length : idx, items: [] };
      g.items.push(ds);
      map.set(name, g);
    }
    const out = [...map.values()].sort((a, b) => a.order - b.order || byName(a.name, b.name));
    for (const g of out) g.items.sort((a, b) => byName(a.title, b.title));
    return out;
  }, [shown]);
  const toggleGroup = (name: string) =>
    setExpanded((prev) => { const n = new Set(prev); if (n.has(name)) n.delete(name); else n.add(name); return n; });
  const allCollapsed = groups.every((g) => !expanded.has(g.name));

  const hasCsv = queue.some((q) => q.state === "waiting" && /\.(csv|xlsx)$/i.test(q.file.name));

  return (
    <div className="mx-auto max-w-6xl px-4 py-8">
      <div className="mb-6 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Data upload</h1>
          <p className="text-sm text-slate-500">
            Upload data by Ganga category. Once processed it appears in the Holistic and Split modules for every user.
          </p>
        </div>
        <div className="flex items-center gap-2 text-sm">
          <span className="text-slate-500">{user?.email}</span>
        </div>
      </div>

      <div className="grid gap-6 lg:grid-cols-[380px_1fr]">
        {/* ── upload form ── */}
        <section className="h-fit space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <label className="block">
            <span className="mb-1 block text-xs font-semibold uppercase tracking-wide text-slate-500">
              Uploaded by <span className="text-red-500">*</span>
            </span>
            <input
              value={uploaderName}
              onChange={(e) => setUploaderName(e.target.value)}
              placeholder="Your full name"
              autoComplete="name"
              className={`w-full rounded-lg border px-3 py-2 text-sm ${uploaderName.trim() ? "border-slate-300" : "border-amber-400 bg-amber-50/40"}`}
            />
            {!uploaderName.trim() ? <span className="mt-1 block text-[11px] text-amber-700">Enter your name before uploading</span> : null}
          </label>

          <div>
            <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">Classification Pillar (1–7)</p>
            <div className="grid grid-cols-2 gap-2">
              {DATASET_CATEGORIES.map((c, idx) => (
                <button
                  key={c.key}
                  type="button"
                  onClick={() => { setCategory(c.key); setCriterion(""); setOtherCriterion(""); }}
                  className={`rounded-md border px-2.5 py-2 text-left text-xs font-semibold ${
                    category === c.key ? "border-transparent text-white" : "border-slate-200 text-slate-700 hover:bg-slate-50"
                  } ${c.key === "other" ? "col-span-2" : ""}`}
                  style={category === c.key ? { background: c.color } : undefined}
                >
                  {idx + 1}. {c.label}
                </button>
              ))}
            </div>
          </div>

          <label className="block">
            <span className="mb-1 block text-xs font-semibold uppercase tracking-wide text-slate-500">
              Parameter / Data Classification {isOther ? <span className="text-red-500">*</span> : null}
            </span>
            <select
              value={criterion}
              onChange={(e) => setCriterion(e.target.value)}
              className={`w-full rounded-lg border px-3 py-2 text-sm ${isOther && !criterion ? "border-amber-400 bg-amber-50/40" : "border-slate-300"}`}
            >
              <option value="">{isOther ? "— select base / common layer —" : "— none —"}</option>
              {criteriaGroups.map((g) => (
                <optgroup key={g.parent} label={g.parent}>
                  {g.items.map((item) => (
                    <option key={item.value} value={item.value}>
                      {item.label}{item.origin === "dss" ? " [SLCR DSS]" : ""}
                    </option>
                  ))}
                </optgroup>
              ))}
              <option value={OTHER}>Other / Custom…</option>
            </select>
            {selectedEntry ? (
              <span className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[11px] text-slate-600">
                <span className={`rounded px-1.5 py-0.5 font-semibold ${selectedEntry.origin === "dss" ? "bg-rose-50 text-rose-700 ring-1 ring-rose-200" : "bg-slate-100 text-slate-700"}`}>
                  {selectedEntry.origin === "dss" ? "SLCR DSS Calculated" : "Collected / External"}
                </span>
                <span>{selectedEntry.dataType}</span>
                <span>· {selectedEntry.source}</span>
              </span>
            ) : null}
            {criterion === OTHER ? (
              <>
                <input
                  value={otherCriterion}
                  onChange={(e) => setOtherCriterion(e.target.value)}
                  placeholder={isOther ? "e.g. Base boundary, Orthoimagery" : "Parameter / criterion name"}
                  list="other-types"
                  className="mt-2 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
                <datalist id="other-types">
                  {otherTypes.map((t) => <option key={t} value={t} />)}
                </datalist>
              </>
            ) : null}
            {isOther && (!criterion || (criterion === OTHER && !otherCriterion.trim())) ? (
              <span className="mt-1 block text-[11px] text-amber-700">Select or specify which base/common data layer this is</span>
            ) : null}
          </label>

          <label className="block">
            <span className="mb-1 block text-xs font-semibold uppercase tracking-wide text-slate-500">Title <span className="font-normal normal-case text-slate-400">(optional, single file)</span></span>
            <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Defaults to the file name" className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
          </label>

          <div
            onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
            onDragLeave={() => setDragging(false)}
            onDrop={(e) => { e.preventDefault(); setDragging(false); addFiles(e.dataTransfer.files); }}
            onClick={() => fileInput.current?.click()}
            className={`flex cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed px-4 py-8 text-center transition ${
              dragging ? "border-sky-500 bg-sky-50" : "border-slate-300 hover:border-sky-400 hover:bg-slate-50"
            }`}
          >
            <CloudUpload className="mb-2 h-8 w-8 text-sky-600" />
            <p className="text-sm font-medium text-slate-700">Drop files here or click to choose</p>
            <p className="mt-1 text-xs text-slate-500">TIFF · zipped shapefile · GeoJSON · GPKG · KML · CSV · Excel · PDF · any document — up to 1 GB each</p>
            <input ref={fileInput} type="file" multiple className="hidden" onChange={(e) => { if (e.target.files) addFiles(e.target.files); e.target.value = ""; }} />
          </div>

          {hasCsv ? (
            <label className="block">
              <span className="mb-1 block text-xs font-semibold uppercase tracking-wide text-slate-500">CSV zone column <span className="font-normal normal-case text-slate-400">(optional)</span></span>
              <input value={joinField} onChange={(e) => setJoinField(e.target.value)} placeholder="Auto-detected if empty" className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
            </label>
          ) : null}

          {queue.length ? (
            <ul className="space-y-2">
              {queue.map((q) => (
                <li key={q.key} className="rounded-lg border border-slate-200 p-2 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="flex min-w-0 items-center gap-1.5 font-medium text-slate-700">
                      <FileUp className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                      <span className="truncate">{q.file.name}</span>
                    </span>
                    <span className="shrink-0 text-slate-400">{formatBytes(q.file.size)}</span>
                  </div>
                  {q.state === "uploading" || q.state === "done" ? (
                    <div className="mt-1.5 h-1.5 overflow-hidden rounded bg-slate-100">
                      <div className="h-full bg-sky-600 transition-all" style={{ width: `${Math.round(q.progress * 100)}%` }} />
                    </div>
                  ) : null}
                  {q.state === "duplicate" ? (
                    <p className="mt-1.5 flex gap-1 rounded bg-amber-50 p-1.5 text-amber-800"><AlertTriangle className="h-3.5 w-3.5 shrink-0" />{q.message}</p>
                  ) : null}
                  {q.state === "error" ? <p className="mt-1.5 text-red-600">{q.message}</p> : null}
                  {q.state === "done" ? <p className="mt-1 text-emerald-700">{q.message}</p> : null}
                </li>
              ))}
            </ul>
          ) : null}

          <div className="flex gap-2">
            <button
              type="button"
              onClick={startUpload}
              disabled={uploading || !uploaderName.trim() || !queue.some((q) => q.state === "waiting") || (isOther && (!criterion || (criterion === OTHER && !otherCriterion.trim()))) || (criterion === OTHER && !otherCriterion.trim())}
              className="flex flex-1 items-center justify-center gap-2 rounded-lg bg-sky-700 py-2.5 text-sm font-semibold text-white hover:bg-sky-800 disabled:opacity-50"
            >
              {uploading ? <Loader2 className="h-4 w-4 animate-spin" /> : <CloudUpload className="h-4 w-4" />}
              Upload {queue.filter((q) => q.state === "waiting").length || ""}
            </button>
            {queue.length && !uploading ? (
              <button type="button" onClick={() => setQueue([])} className="rounded-lg border border-slate-300 px-3 text-sm text-slate-600 hover:bg-slate-50">Clear</button>
            ) : null}
          </div>

          <details className="text-xs text-slate-500">
            <summary className="cursor-pointer font-medium text-slate-600">Supported formats</summary>
            <dl className="mt-2 space-y-1">
              {FORMAT_HELP.map(([k, v]) => (
                <div key={k}><dt className="inline font-semibold text-slate-700">{k}: </dt><dd className="inline">{v}</dd></div>
              ))}
            </dl>
          </details>
        </section>

        {/* ── dataset list ── */}
        <section className="rounded-2xl border border-slate-200 bg-white shadow-sm">
          <div className="flex flex-wrap items-center gap-2 border-b border-slate-100 px-4 py-3">
            {[{ key: "all", label: "All" }, ...DATASET_CATEGORIES].map((c) => {
              const count = c.key === "all" ? datasets.length : datasets.filter((d) => d.category === c.key).length;
              return (
                <button
                  key={c.key}
                  type="button"
                  onClick={() => setFilter(c.key)}
                  className={`rounded-full px-3 py-1 text-xs font-medium ${filter === c.key ? "bg-slate-900 text-white" : "bg-slate-100 text-slate-600 hover:bg-slate-200"}`}
                >
                  {c.label} <span className="opacity-60">{count}</span>
                </button>
              );
            })}
            <button type="button" onClick={refresh} title="Refresh" className="ml-auto rounded p-1.5 text-slate-500 hover:bg-slate-100">
              <RefreshCw className="h-4 w-4" />
            </button>
          </div>

          {listError ? <p className="p-4 text-sm text-red-600">{listError}</p> : null}
          {!shown.length && !listError ? <p className="p-8 text-center text-sm text-slate-400">No datasets uploaded yet.</p> : null}

          {groups.length ? (
            <div className="flex justify-end px-4 pt-2">
              <button type="button" onClick={() => setExpanded(allCollapsed ? new Set(groups.map((g) => g.name)) : new Set())}
                className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-500 hover:text-slate-800">
                {allCollapsed ? <ChevronsUpDown className="h-3.5 w-3.5" /> : <ChevronsDownUp className="h-3.5 w-3.5" />}
                {allCollapsed ? "Expand all" : "Collapse all"}
              </button>
            </div>
          ) : null}

          {groups.map((g) => {
            const open = expanded.has(g.name);
            const processing = g.items.filter((d) => d.status === "processing").length;
            const failed = g.items.filter((d) => d.status === "failed").length;
            return (
          <section key={g.name} className="border-b border-slate-100 last:border-b-0">
            <button type="button" onClick={() => toggleGroup(g.name)} aria-expanded={open}
              className="flex w-full items-center gap-2 px-4 py-2.5 text-left hover:bg-slate-50">
              <span className="h-4 w-1 shrink-0 rounded-full" style={{ background: g.color }} />
              <span className="text-sm font-semibold text-slate-800">{g.name}</span>
              <span className="rounded-full bg-slate-100 px-2 text-[11px] font-semibold text-slate-500">{g.items.length}</span>
              {processing ? <span className="inline-flex items-center gap-1 text-[11px] text-sky-700"><Loader2 className="h-3 w-3 animate-spin" />{processing} processing</span> : null}
              {failed ? <span className="text-[11px] font-medium text-red-600">{failed} failed</span> : null}
              <ChevronDown className={`ml-auto h-4 w-4 text-slate-400 transition-transform ${open ? "" : "-rotate-90"}`} />
            </button>
            {open ? (
          <ul className="divide-y divide-slate-100 border-t border-slate-100">
            {g.items.map((ds) => (
              <li key={ds.id} className="flex flex-wrap items-start gap-3 px-4 py-3">
                <span className="mt-1.5 h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: DATASET_CATEGORIES.find((c) => c.key === ds.category)?.color }} />
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="font-medium text-slate-900">{ds.title}</p>
                    <StatusBadge ds={ds} />
                    <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[11px] uppercase text-slate-500">{ds.kind}</span>
                  </div>
                  <p className="mt-0.5 text-xs text-slate-500">
                    {ds.category_label}{ds.criterion ? ` · ${ds.criterion}` : ""} · {ds.original_filename} · {formatBytes(ds.size_bytes)}
                    {ds.feature_count != null ? ` · ${ds.feature_count.toLocaleString()} ${ds.kind === "table" ? "rows" : "features"}` : ""}
                  </p>
                  {datasetNote(ds) ? <p className="mt-0.5 text-xs text-slate-400">{datasetNote(ds)}</p> : null}
                  {ds.error ? <p className="mt-1 rounded bg-red-50 px-2 py-1 text-xs text-red-700">{ds.error}</p> : null}
                  <p className="mt-0.5 text-[11px] text-slate-400">
                    {new Date(ds.created_at).toLocaleString()}
                    {ds.uploader_name ? <> · uploaded by <span className="font-medium text-slate-600">{ds.uploader_name}</span></> : null}
                    {ds.uploaded_by ? ` (${ds.uploaded_by})` : ""}
                  </p>
                </div>
                <div className="flex items-center gap-1">
                  {ds.status === "failed" ? (
                    <button type="button" onClick={() => retry(ds)} title="Process again" className="rounded p-1.5 text-slate-500 hover:bg-slate-100">
                      <RotateCcw className="h-4 w-4" />
                    </button>
                  ) : null}
                  <button type="button" onClick={() => remove(ds)} title="Delete" className="rounded p-1.5 text-slate-500 hover:bg-red-50 hover:text-red-600">
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              </li>
            ))}
          </ul>
            ) : null}
          </section>
            );
          })}
        </section>
      </div>
    </div>
  );
}
