"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertTriangle, ArrowLeft, CheckCircle2, ChevronDown, CloudUpload, Database, File as FileIcon, HardDrive, Info, Layers, Loader2,
  RefreshCw, RotateCcw, Search, SearchX, Trash2, UserRound, X, XCircle,
} from "lucide-react";
import { DATASET_CATEGORIES } from "../../shared/config";
import { getDictionaryCriteriaGroups } from "../../shared/data-dictionary";
import { Dataset, datasetService, formatBytes, type NasStatus } from "../../shared/services/datasetService";
import { loadDatasets } from "../../shared/components/DatasetCatalog";
import { useAuth } from "../../shared/auth/useAuth";
import { CategoryChip, formatDate, KindIcon, StatCard } from "../../database/components/ui";

const MAX_BYTES = 1024 ** 3;
// any file is accepted; geo formats become map layers, everything else is kept as a document
const OTHER = "__other__";
const NAME_KEY = "dss_uploader_name";

type QueueItem = {
  key: string;
  files: File[];
  name: string;
  size: number;
  kindNote?: string;
  progress: number;
  state: "waiting" | "uploading" | "done" | "duplicate" | "error";
  message?: string;
};

const SHP_REQUIRED_EXTS = [".cpg", ".dbf", ".shp", ".prj", ".shx"] as const;
const SHP_COMPANION_EXTS = new Set<string>([...SHP_REQUIRED_EXTS, ".sbn", ".sbx", ".qpj", ".xml", ".fix", ".aih", ".ain", ".atx", ".mxs"]);

function splitShpName(file: File): { dir: string; stem: string; ext: string } {
  const rel = file.webkitRelativePath || "";
  const dir = rel.includes("/") ? rel.slice(0, rel.lastIndexOf("/")) : "";
  const lower = file.name.toLowerCase();
  if (lower.endsWith(".shp.xml")) return { dir, stem: file.name.slice(0, -8), ext: ".xml" };
  const dot = file.name.lastIndexOf(".");
  return dot > 0 ? { dir, stem: file.name.slice(0, dot), ext: file.name.slice(dot).toLowerCase() } : { dir, stem: file.name, ext: "" };
}

async function readDroppedEntries(dataTransfer: DataTransfer): Promise<File[]> {
  const items = Array.from(dataTransfer.items || []);
  const entries = items
    .map((item) => (item as DataTransferItem & { webkitGetAsEntry?: () => FileSystemEntry | null }).webkitGetAsEntry?.())
    .filter((e): e is FileSystemEntry => !!e);
  if (!entries.length) return Array.from(dataTransfer.files || []);

  const walk = async (entry: FileSystemEntry): Promise<File[]> => {
    if (entry.isFile) {
      return new Promise((resolve) => {
        (entry as FileSystemFileEntry).file((f) => resolve([f]), () => resolve([]));
      });
    }
    if (entry.isDirectory) {
      const reader = (entry as FileSystemDirectoryEntry).createReader();
      const allEntries: FileSystemEntry[] = [];
      const readBatch = (): Promise<FileSystemEntry[]> =>
        new Promise((resolve) => reader.readEntries((batch) => resolve(batch), () => resolve([])));
      while (true) {
        const batch = await readBatch();
        if (!batch.length) break;
        allEntries.push(...batch);
      }
      const nested = await Promise.all(allEntries.map(walk));
      return nested.flat();
    }
    return [];
  };

  return (await Promise.all(entries.map(walk))).flat();
}
type StatusFilter = "all" | Dataset["status"];
type AdminEntry = {
  id: string;
  title: string;
  category: string;
  categoryLabel: string;
  criterion: string | null;
  kind: Dataset["kind"];
  status: Dataset["status"];
  sizeBytes: number | null;
  createdAt: string;
  filename: string;
  addedBy: string;
  dataset?: Dataset;
};

const FORMAT_HELP = [
  ["Raster", "GeoTIFF (.tif) with a coordinate system"],
  ["Shapefile", ".zip (with .shp, .shx, .dbf, .prj) or a single folder containing .cpg, .dbf, .shp, .prj, and .shx"],
  ["Vector", "GeoJSON, GeoPackage (.gpkg) or KML"],
  ["CSV / Excel", "lat/lon columns → points; otherwise a column with zone names (A, B, …) is joined to the zones; otherwise kept as a table"],
  ["Any other file", "PDF, Word, PowerPoint, images, text … are stored as they are; PDFs and images open in the Database viewer, the rest can be downloaded"],
];
const FORMAT_TAGS = ["GeoTIFF", "Shapefile (.zip / folder)", "GeoJSON", "GPKG", "KML", "CSV", "Excel", "PDF", "Any document"];

const CATEGORY_COLOR = new Map<string, string>(DATASET_CATEGORIES.map((c) => [c.key, c.color]));

function StatusBadge({ status }: { status: Dataset["status"] }) {
  const base = "inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-medium ring-1 ring-inset";
  if (status === "ready") return <span className={`${base} bg-emerald-50 text-emerald-700 ring-emerald-200`}><CheckCircle2 className="h-3 w-3" />Ready</span>;
  if (status === "failed") return <span className={`${base} bg-red-50 text-red-700 ring-red-200`}><XCircle className="h-3 w-3" />Failed</span>;
  return <span className={`${base} bg-sky-50 text-sky-700 ring-sky-200`}><Loader2 className="h-3 w-3 animate-spin" />Processing</span>;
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

/** Numbered step heading on the upload form. */
function Step({ n, title, hint, children }: { n: number; title: string; hint?: string; children: ReactNode }) {
  return (
    <section className="relative pl-10">
      <span className="absolute left-0 top-0 inline-flex h-7 w-7 items-center justify-center rounded-full bg-slate-900 text-xs font-semibold text-white">{n}</span>
      <h3 className="text-sm font-semibold text-slate-900">{title}</h3>
      {hint ? <p className="text-xs text-slate-500">{hint}</p> : null}
      <div className="mt-2.5">{children}</div>
    </section>
  );
}

const INPUT = "w-full rounded-lg border bg-white px-3 py-2 text-sm text-slate-900 outline-none transition placeholder:text-slate-400 focus:border-sky-500 focus:ring-4 focus:ring-sky-500/10";

export default function DatasetAdminPage() {
  const router = useRouter();
  const { user } = useAuth();
  const goBack = () => {
    if (typeof window !== "undefined" && window.history.length > 1 && !document.referrer.includes("/admin/login")) {
      router.back();
    } else {
      router.push("/database");
    }
  };
  const [category, setCategory] = useState<string>(DATASET_CATEGORIES[0].key);
  const [criterion, setCriterion] = useState("");
  const [otherCriterion, setOtherCriterion] = useState("");
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [uploaderName, setUploaderName] = useState("");
  const [joinField, setJoinField] = useState("");
  const [queue, setQueue] = useState<QueueItem[]>([]);
  const [dragging, setDragging] = useState(false);
  const [datasets, setDatasets] = useState<Dataset[]>([]);
  const [nasStatus, setNasStatus] = useState<NasStatus | null>(null);
  const [nasLoading, setNasLoading] = useState(true);
  const [listError, setListError] = useState("");
  const [listLoading, setListLoading] = useState(true);
  const [filter, setFilter] = useState<string>("all");
  const [status, setStatus] = useState<StatusFilter>("all");
  const [search, setSearch] = useState("");
  const fileInput = useRef<HTMLInputElement>(null);
  const folderInput = useRef<HTMLInputElement>(null);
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
    setNasLoading(true);
    const [dsRes, nasRes] = await Promise.allSettled([
      loadDatasets(true),
      datasetService.nasStatus(),
    ]);
    if (dsRes.status === "fulfilled") {
      setDatasets(dsRes.value);
      setListError("");
    } else {
      setListError(dsRes.reason instanceof Error ? dsRes.reason.message : "Could not load datasets");
    }
    if (nasRes.status === "fulfilled") {
      setNasStatus(nasRes.value);
    } else {
      setNasStatus({
        connected: false,
        share: "//iit_bhu.local/holistic_database",
        mounted_device: null,
        mount_point: "/home/app/media/datasets",
        fstype: null,
        writable: false,
        free_bytes: null,
        total_bytes: null,
        message: nasRes.reason instanceof Error ? nasRes.reason.message : "Could not check NAS status",
      });
    }
    setNasLoading(false);
    setListLoading(false);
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
    const raw = Array.from(files);
    const shpGroups = new Map<string, { stem: string; files: File[] }>();
    const singles: File[] = [];

    for (const file of raw) {
      const { dir, stem, ext } = splitShpName(file);
      if (SHP_COMPANION_EXTS.has(ext) && ext !== ".xml") {
        const gKey = `${dir}::${stem.toLowerCase()}`;
        const g = shpGroups.get(gKey) ?? { stem, files: [] };
        g.files.push(file);
        shpGroups.set(gKey, g);
      } else {
        singles.push(file);
      }
    }

    // Attach .shp.xml to its matching shapefile group if present
    const remainingSingles: File[] = [];
    for (const file of singles) {
      const { dir, stem, ext } = splitShpName(file);
      const gKey = `${dir}::${stem.toLowerCase()}`;
      if (ext === ".xml" && shpGroups.has(gKey)) {
        shpGroups.get(gKey)!.files.push(file);
      } else {
        remainingSingles.push(file);
      }
    }

    const items: QueueItem[] = [];
    for (const [gKey, group] of shpGroups) {
      const exts = new Set(group.files.map((f) => splitShpName(f).ext));
      const missing = SHP_REQUIRED_EXTS.filter((req) => !exts.has(req));
      const totalSize = group.files.reduce((sum, f) => sum + f.size, 0);
      const shpFile = group.files.find((f) => splitShpName(f).ext === ".shp");
      const displayName = shpFile ? shpFile.name : `${group.stem}.shp`;
      const errorMsg = missing.length
        ? `Missing ${missing.join(", ")} — upload a .zip or include .cpg, .dbf, .shp, .prj, and .shx in one folder`
        : totalSize > MAX_BYTES
          ? "Larger than the 1 GB limit"
          : undefined;
      items.push({
        key: `shp-${gKey}-${totalSize}`,
        files: group.files,
        name: displayName,
        size: totalSize,
        kindNote: `Shapefile folder · ${group.files.length} files`,
        progress: 0,
        state: errorMsg ? "error" : "waiting",
        message: errorMsg,
      });
    }

    for (const file of remainingSingles) {
      items.push({
        key: `${file.name}-${file.size}-${file.lastModified}`,
        files: [file],
        name: file.name,
        size: file.size,
        progress: 0,
        state: file.size > MAX_BYTES ? "error" : "waiting",
        message: file.size > MAX_BYTES ? "Larger than the 1 GB limit" : undefined,
      });
    }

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
          item.files,
          {
            category,
            uploaderName: uploaderName.trim(),
            title: title.trim(),
            description: description.trim() || undefined,
            criterion: chosenCriterion || undefined,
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
    setDescription("");
    await refresh();
  };

  const remove = async (ds: Dataset) => {
    if (!confirm(`Delete "${ds.title}"? This removes it from the active Database and moves its files to the deleted folder on the NAS.`)) return;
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

  const allEntries = useMemo<AdminEntry[]>(() => {
    return datasets.map((ds) => ({
      id: `ds-${ds.id}`,
      title: ds.title,
      category: ds.category,
      categoryLabel: DATASET_CATEGORIES.find((c) => c.key === ds.category)?.label ?? ds.category_label,
      criterion: ds.criterion,
      kind: ds.kind,
      status: ds.status,
      sizeBytes: ds.size_bytes,
      createdAt: ds.created_at,
      filename: ds.original_filename,
      addedBy: ds.uploader_name || ds.uploaded_by || "—",
      dataset: ds,
    }));
  }, [datasets]);

  const statusCount = (s: Dataset["status"]) => allEntries.filter((d) => d.status === s).length;
  const totalBytes = allEntries.reduce((n, d) => n + (d.sizeBytes || 0), 0);

  // newest first; search covers title, file, parameter and contributor
  const shown = useMemo(() => {
    const words = search.toLowerCase().split(/\s+/).filter(Boolean);
    return allEntries
      .filter((d) => (filter === "all" || d.category === filter) && (status === "all" || d.status === status))
      .filter((d) => {
        const hay = [d.title, d.filename, d.criterion, d.dataset?.description, d.addedBy, d.categoryLabel].filter(Boolean).join(" ").toLowerCase();
        return words.every((w) => hay.includes(w));
      })
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || a.title.localeCompare(b.title));
  }, [allEntries, filter, status, search]);

  const hasCsv = queue.some((q) => q.state === "waiting" && q.files.length === 1 && /\.(csv|xlsx)$/i.test(q.name));
  const waitingCount = queue.filter((q) => q.state === "waiting").length;
  const criterionMissing = (isOther && !criterion) || (criterion === OTHER && !otherCriterion.trim());
  const titleMissing = !title.trim();
  const nasReady = nasStatus?.connected ?? false;
  const canUpload = !uploading && nasReady && !!uploaderName.trim() && !criterionMissing && !titleMissing && waitingCount > 0;
  const blocker = !nasLoading && !nasReady ? "Database storage is disconnected"
    : !uploaderName.trim() ? "Enter your name in step 1"
    : criterionMissing ? "Choose the parameter in step 3"
    : titleMissing ? "Enter a title in step 4"
    : !waitingCount ? "Add at least one file" : "";
  const filtered = filter !== "all" || status !== "all" || !!search.trim();

  return (
    <div className="min-h-[calc(100vh-96px)] bg-slate-50">
      <header className="relative overflow-hidden border-b border-slate-200 bg-white">
        <div aria-hidden className="pointer-events-none absolute inset-0 opacity-60 [background-image:linear-gradient(#e2e8f0_1px,transparent_1px),linear-gradient(90deg,#e2e8f0_1px,transparent_1px)] [background-size:28px_28px] [mask-image:linear-gradient(to_bottom,black,transparent)]" />
        <div className="relative mx-auto flex max-w-[1600px] flex-wrap items-center justify-between gap-4 px-4 py-6 sm:px-6">
          <div className="flex items-center gap-4">
            <span className="inline-flex h-12 w-12 items-center justify-center rounded-2xl bg-gradient-to-br from-emerald-500 to-sky-700 text-white shadow-lg shadow-emerald-700/20">
              <CloudUpload className="h-6 w-6" />
            </span>
            <div>
              <p className="text-xs font-medium uppercase tracking-wider text-emerald-700">Data management</p>
              <h1 className="text-2xl font-semibold tracking-tight text-slate-900">Data upload</h1>
              <p className="mt-0.5 text-sm text-slate-500">Add data by Ganga pillar. Once processed it appears in the Database, Holistic and Split modules for every user.</p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" onClick={goBack}
              className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-sm font-medium text-slate-700 shadow-sm transition hover:bg-slate-50">
              <ArrowLeft className="h-4 w-4" /> Back
            </button>
            <span
              title={nasLoading ? "Checking database connection" : nasStatus?.connected ? "Connected to database" : nasStatus?.message || "Disconnected"}
              className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-semibold shadow-sm ${
                nasLoading
                  ? "border-slate-200 bg-white text-slate-600"
                  : nasStatus?.connected
                    ? "border-emerald-200 bg-emerald-50 text-emerald-800"
                    : "border-red-200 bg-red-50 text-red-700"
              }`}
            >
              <span className={`h-2 w-2 rounded-full ${nasLoading ? "bg-slate-400 animate-pulse" : nasStatus?.connected ? "bg-emerald-500" : "bg-red-500"}`} />
              {nasLoading
                ? "Checking…"
                : nasStatus?.connected
                  ? "Connected to database"
                  : "Disconnected"}
            </span>
            {user?.email ? (
              <span className="hidden items-center gap-2 rounded-full border border-slate-200 bg-white py-1 pl-1 pr-3 text-xs text-slate-600 shadow-sm sm:inline-flex">
                <span className="inline-flex h-6 w-6 items-center justify-center rounded-full bg-slate-100 text-slate-500"><UserRound className="h-3.5 w-3.5" /></span>
                {user.email}
              </span>
            ) : null}
            <Link href="/database" className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-sm font-medium text-slate-700 shadow-sm transition hover:bg-slate-50">
              <Database className="h-4 w-4" /> Open database
            </Link>
          </div>
        </div>
      </header>

      <div className="mx-auto max-w-[1600px] space-y-5 px-4 py-6 sm:px-6">
        {!nasLoading && nasStatus && !nasStatus.connected ? (
          <p role="alert" className="flex items-center gap-2 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
            <AlertTriangle className="h-4 w-4 shrink-0" />
            <span>
              <strong>Disconnected:</strong> {nasStatus.message}. Uploads are disabled until connected to database storage.
            </span>
          </p>
        ) : null}
        {/* Overview: status cards filter the list */}
        <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">
          <StatCard icon={Layers} label="All data" value={listLoading ? "…" : allEntries.length} tone="bg-slate-900 text-white"
            active={status === "all"} onClick={() => setStatus("all")} />
          <StatCard icon={CheckCircle2} label="Ready" value={listLoading ? "…" : statusCount("ready")} tone="bg-emerald-100 text-emerald-700"
            active={status === "ready"} onClick={() => setStatus(status === "ready" ? "all" : "ready")} />
          <StatCard icon={Loader2} label="Processing" value={listLoading ? "…" : statusCount("processing")} tone="bg-sky-100 text-sky-700"
            active={status === "processing"} onClick={() => setStatus(status === "processing" ? "all" : "processing")} />
          <StatCard icon={XCircle} label="Failed" value={listLoading ? "…" : statusCount("failed")} tone="bg-red-100 text-red-700"
            hint={statusCount("failed") ? "Needs attention" : undefined}
            active={status === "failed"} onClick={() => setStatus(status === "failed" ? "all" : "failed")} />
          <StatCard icon={HardDrive} label="Storage used" value={listLoading ? "…" : formatBytes(totalBytes)} hint="All data" tone="bg-amber-100 text-amber-700" />
        </div>

        <div className="grid items-start gap-5 lg:grid-cols-[420px_1fr]">
          {/* ── upload form ── */}
          <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm lg:sticky lg:top-4">
            <div className="border-b border-slate-100 px-5 py-4">
              <h2 className="font-semibold text-slate-900">New upload</h2>
              <p className="text-xs text-slate-500">Four steps: who, pillar, parameter, files.</p>
            </div>
            <div className="space-y-6 p-5">
              <Step n={1} title="Uploaded by" hint="Saved on this computer for next time.">
                <input
                  value={uploaderName}
                  onChange={(e) => setUploaderName(e.target.value)}
                  placeholder="Your full name"
                  autoComplete="name"
                  aria-label="Uploaded by"
                  className={`${INPUT} ${uploaderName.trim() ? "border-slate-200" : "border-amber-300 bg-amber-50/50"}`}
                />
              </Step>

              <Step n={2} title="Classification pillar">
                <div className="grid grid-cols-2 gap-2">
                  {DATASET_CATEGORIES.map((c, idx) => {
                    const on = category === c.key;
                    return (
                      <button
                        key={c.key}
                        type="button"
                        aria-pressed={on}
                        onClick={() => { setCategory(c.key); setCriterion(""); setOtherCriterion(""); }}
                        className={`flex items-center gap-2 rounded-lg border px-2.5 py-2 text-left text-xs font-medium transition ${
                          on ? "text-slate-900 shadow-sm" : "border-slate-200 text-slate-600 hover:border-slate-300 hover:bg-slate-50"
                        } ${c.key === "other" ? "col-span-2" : ""}`}
                        style={on ? { borderColor: c.color, background: `${c.color}12`, boxShadow: `0 0 0 3px ${c.color}22` } : undefined}
                      >
                        <span className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-md text-[10px] font-bold text-white" style={{ background: c.color }}>{idx + 1}</span>
                        <span className="truncate">{c.label}</span>
                        {on ? <CheckCircle2 className="ml-auto h-3.5 w-3.5 shrink-0" style={{ color: c.color }} /> : null}
                      </button>
                    );
                  })}
                </div>
              </Step>

              <Step n={3} title="Parameter / data classification" hint={isOther ? "Required for Base / Common Data." : "Optional."}>
                <select
                  value={criterion}
                  onChange={(e) => setCriterion(e.target.value)}
                  aria-label="Parameter"
                  className={`${INPUT} ${isOther && !criterion ? "border-amber-300 bg-amber-50/50" : "border-slate-200"}`}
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
                  <div className="mt-2 flex flex-wrap items-center gap-1.5 rounded-lg bg-slate-50 p-2 text-[11px] text-slate-600">
                    <span className={`rounded-md px-1.5 py-0.5 font-semibold ring-1 ring-inset ${selectedEntry.origin === "dss" ? "bg-rose-50 text-rose-700 ring-rose-200" : "bg-white text-slate-700 ring-slate-200"}`}>
                      {selectedEntry.origin === "dss" ? "SLCR DSS Calculated" : "Collected / External"}
                    </span>
                    <span>{selectedEntry.dataType}</span>
                    <span className="text-slate-400">·</span>
                    <span>{selectedEntry.source}</span>
                  </div>
                ) : null}
                {criterion === OTHER ? (
                  <>
                    <input
                      value={otherCriterion}
                      onChange={(e) => setOtherCriterion(e.target.value)}
                      placeholder={isOther ? "e.g. Base boundary, Orthoimagery" : "Parameter / criterion name"}
                      list="other-types"
                      aria-label="Custom parameter"
                      className={`${INPUT} mt-2 border-slate-200`}
                    />
                    <datalist id="other-types">
                      {otherTypes.map((t) => <option key={t} value={t} />)}
                    </datalist>
                  </>
                ) : null}
              </Step>

              <Step n={4} title="Files" hint="Up to 1 GB each. Shapefiles must be .zip or a folder with .cpg, .dbf, .shp, .prj, and .shx.">
                <div
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); fileInput.current?.click(); } }}
                  onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
                  onDragLeave={() => setDragging(false)}
                  onDrop={async (e) => {
                    e.preventDefault();
                    setDragging(false);
                    const files = await readDroppedEntries(e.dataTransfer);
                    if (files.length) addFiles(files);
                  }}
                  onClick={() => fileInput.current?.click()}
                  className={`group flex cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed px-4 py-7 text-center outline-none transition focus-visible:ring-4 focus-visible:ring-sky-500/20 ${
                    dragging ? "scale-[1.01] border-sky-500 bg-sky-50" : "border-slate-200 bg-slate-50/60 hover:border-sky-400 hover:bg-sky-50/40"
                  }`}
                >
                  <span className={`mb-3 inline-flex h-12 w-12 items-center justify-center rounded-2xl shadow-sm ring-1 ring-slate-200 transition ${dragging ? "bg-sky-600 text-white" : "bg-white text-sky-600 group-hover:-translate-y-0.5"}`}>
                    <CloudUpload className="h-6 w-6" />
                  </span>
                  <p className="text-sm font-medium text-slate-800">
                    {dragging ? "Drop to add" : (
                      <>
                        Drag files or folder here,{" "}
                        <span className="text-sky-700 underline underline-offset-2">browse files</span>
                        {" or "}
                        <button
                          type="button"
                          onClick={(e) => { e.stopPropagation(); folderInput.current?.click(); }}
                          className="text-sky-700 underline underline-offset-2 hover:text-sky-900"
                        >
                          select shapefile folder
                        </button>
                      </>
                    )}
                  </p>
                  <div className="mt-3 flex flex-wrap justify-center gap-1">
                    {FORMAT_TAGS.map((t) => (
                      <span key={t} className="rounded-md bg-white px-1.5 py-0.5 text-[10px] font-medium text-slate-500 ring-1 ring-inset ring-slate-200">{t}</span>
                    ))}
                  </div>
                  <input ref={fileInput} type="file" multiple className="hidden" onChange={(e) => { if (e.target.files) addFiles(e.target.files); e.target.value = ""; }} />
                  <input
                    ref={folderInput}
                    type="file"
                    multiple
                    {...({ webkitdirectory: "", directory: "" } as Record<string, string>)}
                    className="hidden"
                    onChange={(e) => { if (e.target.files) addFiles(e.target.files); e.target.value = ""; }}
                  />
                </div>

                {queue.length ? (
                  <ul className="mt-3 space-y-2">
                    {queue.map((q) => (
                      <li key={q.key} className={`rounded-lg border p-2.5 text-xs ${
                        q.state === "error" ? "border-red-200 bg-red-50/40" : q.state === "duplicate" ? "border-amber-200 bg-amber-50/40" : q.state === "done" ? "border-emerald-200 bg-emerald-50/40" : "border-slate-200"
                      }`}>
                        <div className="flex items-center gap-2.5">
                          <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-slate-100 text-slate-500">
                            {q.state === "uploading" ? <Loader2 className="h-4 w-4 animate-spin text-sky-600" />
                              : q.state === "done" ? <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                              : q.state === "error" ? <XCircle className="h-4 w-4 text-red-600" />
                              : q.state === "duplicate" ? <AlertTriangle className="h-4 w-4 text-amber-600" />
                              : <FileIcon className="h-4 w-4" />}
                          </span>
                          <div className="min-w-0 flex-1">
                            <p className="truncate font-medium text-slate-800" title={q.name}>{q.name}</p>
                            <p className="text-[11px] text-slate-400">
                              {formatBytes(q.size)}
                              {q.kindNote ? ` · ${q.kindNote}` : ""}
                              {q.state === "uploading" ? ` · ${Math.round(q.progress * 100)}%` : q.state === "waiting" ? " · Ready to upload" : ""}
                            </p>
                          </div>
                          {q.state === "waiting" || q.state === "error" ? (
                            <button type="button" aria-label={`Remove ${q.name}`} onClick={() => setQueue((prev) => prev.filter((p) => p.key !== q.key))}
                              className="rounded-md p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"><X className="h-3.5 w-3.5" /></button>
                          ) : null}
                        </div>
                        {q.state === "uploading" || q.state === "done" ? (
                          <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-slate-100">
                            <div className={`h-full rounded-full transition-all ${q.state === "done" ? "bg-emerald-500" : "bg-gradient-to-r from-sky-500 to-indigo-500"}`} style={{ width: `${Math.round(q.progress * 100)}%` }} />
                          </div>
                        ) : null}
                        {q.message ? (
                          <p className={`mt-1.5 ${q.state === "error" ? "text-red-700" : q.state === "duplicate" ? "text-amber-800" : "text-emerald-700"}`}>{q.message}</p>
                        ) : null}
                      </li>
                    ))}
                  </ul>
                ) : null}

                <label className="mt-3 block">
                  <span className="mb-1 block text-xs font-medium text-slate-600">Title <span className="text-red-600">*</span></span>
                  <input
                    required
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    placeholder="Enter dataset / folder title"
                    aria-label="Title"
                    className={`${INPUT} ${title.trim() ? "border-slate-200" : "border-amber-300 bg-amber-50/50"}`}
                  />
                </label>
                <label className="mt-3 block">
                  <span className="mb-1 block text-xs font-medium text-slate-600">Description <span className="font-normal text-slate-400">(optional · saved as .txt)</span></span>
                  <textarea
                    rows={3}
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                    placeholder="Add notes or description about this data"
                    aria-label="Description"
                    className={`${INPUT} border-slate-200 resize-y`}
                  />
                </label>
                {hasCsv ? (
                  <label className="mt-3 block">
                    <span className="mb-1 block text-xs font-medium text-slate-600">CSV zone column <span className="font-normal text-slate-400">(optional)</span></span>
                    <input value={joinField} onChange={(e) => setJoinField(e.target.value)} placeholder="Auto-detected if empty" className={`${INPUT} border-slate-200`} />
                  </label>
                ) : null}
              </Step>

              <details className="group rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-500">
                <summary className="flex cursor-pointer list-none items-center gap-1.5 font-medium text-slate-600">
                  <Info className="h-3.5 w-3.5" /> How each format is handled
                  <ChevronDown className="ml-auto h-3.5 w-3.5 transition group-open:rotate-180" />
                </summary>
                <dl className="mt-2 space-y-1.5">
                  {FORMAT_HELP.map(([k, v]) => (
                    <div key={k}><dt className="inline font-semibold text-slate-700">{k}: </dt><dd className="inline">{v}</dd></div>
                  ))}
                </dl>
              </details>
            </div>

            <div className="flex items-center gap-2 border-t border-slate-100 bg-slate-50/70 px-5 py-4">
              <button
                type="button"
                onClick={startUpload}
                disabled={!canUpload}
                className="flex flex-1 items-center justify-center gap-2 rounded-lg bg-slate-900 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-slate-800 disabled:cursor-not-allowed disabled:bg-slate-300"
              >
                {uploading ? <Loader2 className="h-4 w-4 animate-spin" /> : <CloudUpload className="h-4 w-4" />}
                {uploading ? "Uploading…" : waitingCount > 1 ? `Upload ${waitingCount} files` : "Upload"}
              </button>
              {queue.length && !uploading ? (
                <button type="button" onClick={() => setQueue([])} className="rounded-lg border border-slate-200 bg-white px-3 py-2.5 text-sm text-slate-600 hover:bg-slate-50">Clear</button>
              ) : null}
            </div>
            {blocker && !uploading ? <p className="-mt-2 bg-slate-50/70 px-5 pb-3 text-[11px] text-slate-500">{blocker}</p> : null}
          </section>

          {/* ── dataset list ── */}
          <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
            <div className="flex flex-wrap items-center gap-2 border-b border-slate-100 p-3">
              <h2 className="mr-auto px-1 font-semibold text-slate-900">All datasets</h2>
              <label className="flex min-w-[200px] flex-1 items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 transition focus-within:border-sky-500 focus-within:bg-white focus-within:ring-4 focus-within:ring-sky-500/10 sm:flex-none">
                <Search className="h-4 w-4 shrink-0 text-slate-400" />
                <input value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Search datasets" placeholder="Search datasets…"
                  className="w-full bg-transparent text-sm outline-none placeholder:text-slate-400" />
                {search ? <button type="button" aria-label="Clear search" onClick={() => setSearch("")} className="text-slate-400 hover:text-slate-700"><X className="h-4 w-4" /></button> : null}
              </label>
              <select aria-label="Pillar" value={filter} onChange={(e) => setFilter(e.target.value)}
                className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-700">
                <option value="all">All pillars ({allEntries.length})</option>
                {DATASET_CATEGORIES.map((c) => (
                  <option key={c.key} value={c.key}>{c.label} ({allEntries.filter((d) => d.category === c.key).length})</option>
                ))}
              </select>
              <button type="button" onClick={() => void refresh()} title="Refresh" aria-label="Refresh" className="rounded-lg p-2 text-slate-500 hover:bg-slate-100">
                <RefreshCw className="h-4 w-4" />
              </button>
            </div>

            {listError ? (
              <p role="alert" className="m-3 flex items-center gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
                <AlertTriangle className="h-4 w-4 shrink-0" />{listError}
              </p>
            ) : null}

            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left text-[13px]">
                <thead className="bg-slate-50/80 text-xs text-slate-500">
                  <tr className="border-b border-slate-100">
                    <th scope="col" className="py-2.5 pl-4 pr-3 font-medium">Dataset</th>
                    <th scope="col" className="hidden px-3 py-2.5 font-medium md:table-cell">Pillar</th>
                    <th scope="col" className="px-3 py-2.5 font-medium">Status</th>
                    <th scope="col" className="hidden px-3 py-2.5 font-medium sm:table-cell">Added</th>
                    <th scope="col" className="relative py-2.5 pl-3 pr-4"><span className="sr-only">Actions</span></th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {listLoading ? Array.from({ length: 5 }, (_, n) => (
                    <tr key={n}><td colSpan={5} className="py-3 pl-4 pr-3">
                      <div className="flex animate-pulse items-center gap-3">
                        <div className="h-9 w-9 rounded-lg bg-slate-100" />
                        <div className="flex-1 space-y-1.5"><div className="h-3 w-1/3 rounded bg-slate-100" /><div className="h-2.5 w-1/4 rounded bg-slate-100" /></div>
                      </div>
                    </td></tr>
                  )) : shown.map((entry) => {
                    const ds = entry.dataset;
                    return (
                    <tr key={entry.id} className="align-top transition-colors hover:bg-slate-50/70">
                      <td className="max-w-[360px] py-3 pl-4 pr-3">
                        <div className="flex gap-3">
                          <KindIcon kind={entry.kind} />
                          <div className="min-w-0">
                            <p className="truncate font-medium text-slate-900" title={entry.title}>{entry.title}</p>
                            <p className="truncate font-mono text-[11px] text-slate-400" title={entry.filename}>
                              {entry.filename}
                              {entry.sizeBytes != null ? ` · ${formatBytes(entry.sizeBytes)}` : ""}
                              {ds?.feature_count != null ? ` · ${ds.feature_count.toLocaleString()} ${ds.kind === "table" ? "rows" : "features"}` : ""}
                            </p>
                            {ds && datasetNote(ds) ? <p className="mt-0.5 text-[11px] text-slate-500">{datasetNote(ds)}</p> : null}
                            {ds?.error ? <p className="mt-1.5 rounded-md bg-red-50 px-2 py-1 text-[11px] text-red-700 ring-1 ring-inset ring-red-200">{ds.error}</p> : null}
                          </div>
                        </div>
                      </td>
                      <td className="hidden px-3 py-3 md:table-cell">
                        <CategoryChip label={entry.categoryLabel} color={CATEGORY_COLOR.get(entry.category) ?? "#64748b"} />
                        {entry.criterion ? <p className="mt-1 max-w-[220px] truncate text-[11px] text-slate-500" title={entry.criterion}>{entry.criterion}</p> : null}
                      </td>
                      <td className="px-3 py-3"><StatusBadge status={entry.status} /></td>
                      <td className="hidden whitespace-nowrap px-3 py-3 sm:table-cell">
                        <p className="text-slate-700">{entry.createdAt ? formatDate(entry.createdAt) : "—"}</p>
                        <p className="text-[11px] text-slate-400" title={ds?.uploaded_by ?? undefined}>{entry.addedBy}</p>
                      </td>
                      <td className="py-3 pl-3 pr-4">
                        {ds ? (() => {
                          const canDelete = !!user && (ds.uploaded_by_id != null
                            ? ds.uploaded_by_id === user.id
                            : ds.uploaded_by?.toLowerCase() === user.email.toLowerCase());
                          return (
                            <div className="flex items-center justify-end gap-0.5">
                              {ds.status === "failed" && canDelete ? (
                                <button type="button" onClick={() => retry(ds)} title="Process again" aria-label={`Process ${ds.title} again`}
                                  className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-sky-700 transition hover:bg-sky-50">
                                  <RotateCcw className="h-4 w-4" />
                                </button>
                              ) : null}
                              {canDelete ? (
                                <button type="button" onClick={() => remove(ds)} title="Delete (moves to NAS deleted folder)" aria-label={`Delete ${ds.title}`}
                                  className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 transition hover:bg-red-50 hover:text-red-600">
                                  <Trash2 className="h-4 w-4" />
                                </button>
                              ) : null}
                            </div>
                          );
                        })() : null}
                      </td>
                    </tr>
                  );})}
                </tbody>
              </table>
            </div>

            {!listLoading && !shown.length && !listError ? (
              <div className="flex flex-col items-center px-4 py-16 text-center">
                <span className="mb-3 inline-flex h-12 w-12 items-center justify-center rounded-2xl bg-slate-100 text-slate-400">
                  {filtered ? <SearchX className="h-6 w-6" /> : <CloudUpload className="h-6 w-6" />}
                </span>
                <p className="font-medium text-slate-800">{filtered ? "No datasets match these filters" : "No datasets yet"}</p>
                <p className="mt-1 text-sm text-slate-500">{filtered ? "" : "Use the form on the left to add the first one."}</p>
                {filtered ? (
                  <button type="button" onClick={() => { setFilter("all"); setStatus("all"); setSearch(""); }} className="mt-2 text-sm font-medium text-sky-700 hover:underline">Clear all filters</button>
                ) : null}
              </div>
            ) : null}

            {shown.length ? (
              <p className="border-t border-slate-100 px-4 py-2.5 text-xs text-slate-500">
                {shown.length} of {allEntries.length} datasets
              </p>
            ) : null}
          </section>
        </div>
      </div>
    </div>
  );
}
