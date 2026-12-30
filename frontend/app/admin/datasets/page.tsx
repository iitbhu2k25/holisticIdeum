"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  ArrowUpDown,
  BookOpen,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  CloudUpload,
  Database,
  Download,
  Eye,
  FileText,
  FolderOpen,
  Grid3x3,
  HardDrive,
  Info,
  Layers,
  LayoutGrid,
  List,
  Loader2,
  RefreshCw,
  RotateCcw,
  Search,
  SearchX,
  Spline,
  Table2,
  Trash2,
  UserRound,
  X,
  XCircle,
} from "lucide-react";
import { DATASET_CATEGORIES } from "../../shared/config";
import { ALL_DICTIONARY_ENTRIES, getDictionaryCriteriaGroups, type DictionaryEntry } from "../../shared/data-dictionary";
import {
  Dataset,
  datasetService,
  formatBytes,
  type DatasetKind,
  type NasStatus,
} from "../../shared/services/datasetService";
import { loadDatasets } from "../../shared/components/DatasetCatalog";
import { useAuth } from "../../shared/auth/useAuth";
import { notify } from "../../shared/notifications/notify";
import { broadcastWorkspaceEvent } from "../../shared/sync/crossTabSync";
import {
  CategoryChip,
  formatDate,
  Segmented,
  StatCard,
} from "../../database/components/ui";
import {
  FileTypeBadge,
  FileTypeIcon,
  FormatIconChip,
  getFileTypeMeta,
  SUPPORTED_FORMAT_CHIPS,
} from "../../database/components/FileTypeIcon";
import {
  buildUploadQueueItems,
  canDeleteDataset,
  UPLOAD_ACCEPT_ATTR,
  type QueueItem,
} from "./shapefileQueue";
import {
  AdminDataDictionaryView,
  DataDictionaryPickerModal,
  dictionaryEntryValue,
} from "./DataDictionaryPicker";

const OTHER = "__other__";
const NAME_KEY = "dss_uploader_name";
const PAGE_SIZES = [15, 25, 50, 100];

type ActiveTab = "repository" | "dictionary" | "upload";
type StatusFilter = "all" | Dataset["status"];
type KindFilter = "all" | DatasetKind;
type SortKey = "title" | "format" | "category" | "size" | "status" | "createdAt";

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
  sourceFormat: string;
  formatLabel: string;
  formatBadge: string;
  addedBy: string;
  dataset: Dataset;
};

const FORMAT_HELP: [string, string][] = [
  ["Raster", "GeoTIFF (.tif) with a valid coordinate reference system"],
  ["Shapefile", ".zip (with .shp, .shx, .dbf, .prj) or a folder containing .cpg, .dbf, .shp, .prj, and .shx"],
  ["Vector", "GeoJSON, GeoPackage (.gpkg), or KML / KMZ"],
  ["CSV / Excel", "lat/lon columns become points; a zone-name column (A, B, …) joins to zones; otherwise stored as a table"],
  ["Documents & Media", "PDF, Word, PowerPoint, images, text, and archives are stored directly; PDFs and images preview in the Database viewer"],
];

const KIND_FILTERS: {
  key: KindFilter;
  label: string;
  Icon: typeof Layers;
  tone: string;
}[] = [
  { key: "all", label: "All types", Icon: Layers, tone: "text-slate-600" },
  { key: "raster", label: "Raster", Icon: Grid3x3, tone: "text-amber-600" },
  { key: "vector", label: "Vector", Icon: Spline, tone: "text-sky-600" },
  { key: "table", label: "Tables", Icon: Table2, tone: "text-violet-600" },
  { key: "file", label: "Documents", Icon: FileText, tone: "text-rose-600" },
];

const CATEGORY_COLOR = new Map<string, string>(DATASET_CATEGORIES.map((c) => [c.key, c.color]));

const INPUT =
  "w-full rounded-lg border bg-white px-3 py-2 text-sm text-slate-900 outline-none transition placeholder:text-slate-400 focus:border-sky-500 focus:ring-4 focus:ring-sky-500/10";

const ICON_BTN =
  "inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-500 transition hover:bg-slate-100 hover:text-slate-900";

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

function StatusBadge({ status }: { status: Dataset["status"] }) {
  const base =
    "inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-semibold ring-1 ring-inset";
  if (status === "ready") {
    return (
      <span className={`${base} bg-emerald-50 text-emerald-700 ring-emerald-200`}>
        <CheckCircle2 className="h-3 w-3" /> Ready
      </span>
    );
  }
  if (status === "failed") {
    return (
      <span className={`${base} bg-red-50 text-red-700 ring-red-200`}>
        <XCircle className="h-3 w-3" /> Failed
      </span>
    );
  }
  return (
    <span className={`${base} bg-sky-50 text-sky-700 ring-sky-200`}>
      <Loader2 className="h-3 w-3 animate-spin" /> Processing
    </span>
  );
}

function datasetNote(ds: Dataset): string {
  const i = ds.info || {};
  if (i.csv_mode === "points") {
    return `Points from ${i.lat_column}/${i.lon_column}${i.skipped_rows ? `, ${i.skipped_rows} skipped` : ""}`;
  }
  if (i.csv_mode === "zone_join") {
    const missed = i.unmatched_values?.length
      ? `; unmatched: ${i.unmatched_values.slice(0, 4).join(", ")}${i.unmatched_values.length > 4 ? "…" : ""}`
      : "";
    return `Zone join on "${i.join_column}" (${i.matched_rows} rows)${missed}`;
  }
  if (i.csv_mode === "table") return "Tabular dataset (no geometry)";
  if (ds.kind === "file") return ds.preview ? "Previewable in Database viewer" : "Stored document · download only";
  if (ds.kind === "raster" && i.crs) return `${i.width}×${i.height} px · ${i.bands} band · ${i.crs}`;
  if (i.geometry_types) return i.geometry_types.join(", ");
  return "";
}

function formatDateTime(iso: string): string {
  return new Date(iso).toLocaleString(undefined, {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function Step({ n, title, hint, children }: { n: number; title: string; hint?: string; children: ReactNode }) {
  return (
    <section className="relative pl-10">
      <span className="absolute left-0 top-0 inline-flex h-7 w-7 items-center justify-center rounded-full bg-slate-900 text-xs font-bold text-white shadow-sm">
        {n}
      </span>
      <h3 className="text-sm font-semibold text-slate-900">{title}</h3>
      {hint ? <p className="text-xs text-slate-500">{hint}</p> : null}
      <div className="mt-2.5">{children}</div>
    </section>
  );
}

function SortHeader({
  label,
  sortKey,
  sort,
  onToggle,
  className = "",
  align = "left",
}: {
  label: string;
  sortKey: SortKey;
  sort: { key: SortKey; desc: boolean };
  onToggle: (key: SortKey) => void;
  className?: string;
  align?: "left" | "right";
}) {
  const active = sort.key === sortKey;
  return (
    <th scope="col" className={`whitespace-nowrap px-3 py-3 text-[11px] font-semibold uppercase tracking-wider text-slate-500 ${className}`}>
      <button
        type="button"
        onClick={() => onToggle(sortKey)}
        className={`inline-flex items-center gap-1 transition hover:text-slate-900 ${
          align === "right" ? "flex-row-reverse" : ""
        } ${active ? "text-slate-900" : ""}`}
      >
        <span>{label}</span>
        {active ? (
          sort.desc ? <ArrowDown className="h-3.5 w-3.5 text-sky-600" /> : <ArrowUp className="h-3.5 w-3.5 text-sky-600" />
        ) : (
          <ArrowUpDown className="h-3 w-3 text-slate-300" />
        )}
      </button>
    </th>
  );
}

function DatasetDetailsDrawer({
  entry,
  canDelete,
  onClose,
  onDownload,
  onRetry,
  onDelete,
}: {
  entry: AdminEntry;
  canDelete: boolean;
  onClose: () => void;
  onDownload: (ds: Dataset) => void;
  onRetry: (ds: Dataset) => void;
  onDelete: (ds: Dataset) => void;
}) {
  const ds = entry.dataset;
  const color = CATEGORY_COLOR.get(entry.category) ?? "#64748b";
  const note = datasetNote(ds);
  const infoEntries = Object.entries(ds.info || {}).filter(([, v]) => v !== null && v !== undefined && v !== "");

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div
      className="fixed inset-0 z-[3200] flex justify-end bg-slate-950/35 backdrop-blur-[1px]"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-labelledby="admin-ds-drawer-title"
    >
      <aside
        onClick={(e) => e.stopPropagation()}
        className="flex h-full w-full max-w-md flex-col border-l border-slate-200 bg-white shadow-2xl"
      >
        <div className="flex items-start gap-3 border-b border-slate-200 bg-slate-50/80 px-5 py-4">
          <FileTypeIcon filename={entry.filename} kind={entry.kind} sourceFormat={entry.sourceFormat} size="lg" />
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-1.5">
              <FileTypeBadge filename={entry.filename} kind={entry.kind} sourceFormat={entry.sourceFormat} />
              <StatusBadge status={entry.status} />
            </div>
            <h3 id="admin-ds-drawer-title" className="mt-1.5 break-words text-base font-semibold leading-snug text-slate-900">
              {entry.title}
            </h3>
            <p className="mt-0.5 truncate font-mono text-[11px] text-slate-500" title={entry.filename}>
              {entry.filename}
            </p>
          </div>
          <button type="button" onClick={onClose} aria-label="Close details" className={ICON_BTN}>
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="min-h-0 flex-1 space-y-5 overflow-y-auto p-5">
          {ds.error ? (
            <div className="rounded-xl border border-red-200 bg-red-50 p-3 text-xs text-red-700">
              <p className="mb-1 flex items-center gap-1.5 font-semibold text-red-800">
                <XCircle className="h-3.5 w-3.5" /> Processing error
              </p>
              <p className="whitespace-pre-wrap break-words">{ds.error}</p>
            </div>
          ) : null}

          {ds.description ? (
            <div>
              <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-400">Description</p>
              <p className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs leading-relaxed text-slate-700">
                {ds.description}
              </p>
            </div>
          ) : null}

          <div>
            <p className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-slate-400">Record Metadata</p>
            <dl className="divide-y divide-slate-100 overflow-hidden rounded-xl border border-slate-200 bg-white text-xs">
              <div className="grid grid-cols-[120px_1fr] gap-2 px-3.5 py-2.5">
                <dt className="font-medium text-slate-500">Record ID</dt>
                <dd className="font-mono font-semibold text-slate-900">#{ds.id}</dd>
              </div>
              <div className="grid grid-cols-[120px_1fr] gap-2 px-3.5 py-2.5">
                <dt className="font-medium text-slate-500">Pillar</dt>
                <dd><CategoryChip label={entry.categoryLabel} color={color} /></dd>
              </div>
              <div className="grid grid-cols-[120px_1fr] gap-2 px-3.5 py-2.5">
                <dt className="font-medium text-slate-500">Classification</dt>
                <dd className="text-slate-800">{entry.criterion || "—"}</dd>
              </div>
              <div className="grid grid-cols-[120px_1fr] gap-2 px-3.5 py-2.5">
                <dt className="font-medium text-slate-500">File Type</dt>
                <dd className="text-slate-800">{entry.formatLabel}</dd>
              </div>
              <div className="grid grid-cols-[120px_1fr] gap-2 px-3.5 py-2.5">
                <dt className="font-medium text-slate-500">File Size</dt>
                <dd className="font-medium tabular-nums text-slate-800">
                  {entry.sizeBytes != null ? formatBytes(entry.sizeBytes) : "—"}
                </dd>
              </div>
              {ds.feature_count != null ? (
                <div className="grid grid-cols-[120px_1fr] gap-2 px-3.5 py-2.5">
                  <dt className="font-medium text-slate-500">Records</dt>
                  <dd className="tabular-nums text-slate-800">
                    {ds.feature_count.toLocaleString()} {ds.kind === "table" ? "rows" : "features"}
                  </dd>
                </div>
              ) : null}
              <div className="grid grid-cols-[120px_1fr] gap-2 px-3.5 py-2.5">
                <dt className="font-medium text-slate-500">Uploaded By</dt>
                <dd className="text-slate-800">{entry.addedBy}</dd>
              </div>
              {ds.uploaded_by ? (
                <div className="grid grid-cols-[120px_1fr] gap-2 px-3.5 py-2.5">
                  <dt className="font-medium text-slate-500">Account</dt>
                  <dd className="truncate font-mono text-[11px] text-slate-600" title={ds.uploaded_by}>{ds.uploaded_by}</dd>
                </div>
              ) : null}
              <div className="grid grid-cols-[120px_1fr] gap-2 px-3.5 py-2.5">
                <dt className="font-medium text-slate-500">Uploaded At</dt>
                <dd className="text-slate-800">{entry.createdAt ? formatDateTime(entry.createdAt) : "—"}</dd>
              </div>
              {ds.geoserver_layer ? (
                <div className="grid grid-cols-[120px_1fr] gap-2 px-3.5 py-2.5">
                  <dt className="font-medium text-slate-500">GeoServer</dt>
                  <dd className="break-all font-mono text-[11px] text-sky-700">{ds.geoserver_layer}</dd>
                </div>
              ) : null}
              {ds.bbox ? (
                <div className="grid grid-cols-[120px_1fr] gap-2 px-3.5 py-2.5">
                  <dt className="font-medium text-slate-500">Bounding Box</dt>
                  <dd className="font-mono text-[11px] text-slate-600">
                    {ds.bbox.map((v) => v.toFixed(4)).join(", ")}
                  </dd>
                </div>
              ) : null}
              {note ? (
                <div className="grid grid-cols-[120px_1fr] gap-2 px-3.5 py-2.5">
                  <dt className="font-medium text-slate-500">Summary</dt>
                  <dd className="text-slate-700">{note}</dd>
                </div>
              ) : null}
            </dl>
          </div>

          {infoEntries.length ? (
            <div>
              <p className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-slate-400">Technical Properties</p>
              <dl className="divide-y divide-slate-100 overflow-hidden rounded-xl border border-slate-200 bg-slate-50/50 text-xs">
                {infoEntries.map(([k, v]) => (
                  <div key={k} className="grid grid-cols-[130px_1fr] gap-2 px-3.5 py-2">
                    <dt className="truncate font-mono text-[11px] text-slate-500" title={k}>{k}</dt>
                    <dd className="break-words font-mono text-[11px] text-slate-800">
                      {Array.isArray(v) ? v.join(", ") : typeof v === "object" ? JSON.stringify(v) : String(v)}
                    </dd>
                  </div>
                ))}
              </dl>
            </div>
          ) : null}
        </div>

        <div className="flex flex-wrap items-center gap-2 border-t border-slate-200 bg-slate-50 px-5 py-3.5">
          {ds.status === "ready" ? (
            <button
              type="button"
              onClick={() => onDownload(ds)}
              className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-slate-900 px-3 py-2 text-xs font-semibold text-white transition hover:bg-slate-800"
            >
              <Download className="h-3.5 w-3.5" /> Download
            </button>
          ) : null}
          {ds.status === "failed" && canDelete ? (
            <button
              type="button"
              onClick={() => onRetry(ds)}
              className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-sky-700 px-3 py-2 text-xs font-semibold text-white transition hover:bg-sky-800"
            >
              <RotateCcw className="h-3.5 w-3.5" /> Retry Processing
            </button>
          ) : null}
          {canDelete ? (
            <button
              type="button"
              onClick={() => onDelete(ds)}
              className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-red-200 bg-white px-3 py-2 text-xs font-semibold text-red-700 transition hover:bg-red-50"
            >
              <Trash2 className="h-3.5 w-3.5" /> Delete
            </button>
          ) : null}
        </div>
      </aside>
    </div>
  );
}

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

  const [activeTab, setActiveTab] = useState<ActiveTab>("repository");

  // Upload form state
  const [category, setCategory] = useState<string>(DATASET_CATEGORIES[0].key);
  const [criterion, setCriterion] = useState("");
  const [otherCriterion, setOtherCriterion] = useState("");
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [uploaderName, setUploaderName] = useState("");
  const [joinField, setJoinField] = useState("");
  const [queue, setQueue] = useState<QueueItem[]>([]);
  const [dragging, setDragging] = useState(false);
  const [dictionaryOpen, setDictionaryOpen] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const folderInput = useRef<HTMLInputElement>(null);
  const activeUploadAbort = useRef<(() => void) | null>(null);

  // Repository table state
  const [datasets, setDatasets] = useState<Dataset[]>([]);
  const [nasStatus, setNasStatus] = useState<NasStatus | null>(null);
  const [nasLoading, setNasLoading] = useState(true);
  const [listError, setListError] = useState("");
  const [listLoading, setListLoading] = useState(true);
  const [filter, setFilter] = useState<string>("all");
  const [kindFilter, setKindFilter] = useState<KindFilter>("all");
  const [formatFilter, setFormatFilter] = useState<string>("all");
  const [status, setStatus] = useState<StatusFilter>("all");
  const [search, setSearch] = useState("");
  const [sort, setSort] = useState<{ key: SortKey; desc: boolean }>({ key: "createdAt", desc: true });
  const [view, setView] = useState<"table" | "grid">("table");
  const [pageSize, setPageSize] = useState(PAGE_SIZES[1]);
  const [page, setPage] = useState(0);
  const [selected, setSelected] = useState<AdminEntry | null>(null);
  const searchBox = useRef<HTMLInputElement>(null);

  const uploading = queue.some((q) => q.state === "uploading");
  const isOther = category === "other";

  useEffect(() => {
    setPage(0);
  }, [filter, kindFilter, formatFilter, status, search, sort, pageSize]);

  // "/" jumps to the search bar when on the repository tab.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (activeTab !== "repository" || e.key !== "/" || t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName)) {
        return;
      }
      e.preventDefault();
      searchBox.current?.focus();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [activeTab]);

  const criteriaGroups = useMemo(() => getDictionaryCriteriaGroups(category), [category]);
  const selectedEntry = useMemo(() => {
    const inPillar = ALL_DICTIONARY_ENTRIES.find(
      (e) => e.pillarKey === category && dictionaryEntryValue(e) === criterion,
    );
    if (inPillar) return inPillar;
    for (const g of criteriaGroups) {
      const found = g.items.find((i) => i.value === criterion);
      if (found) {
        return {
          origin: found.origin,
          dataType: found.dataType,
          source: found.source,
          cleanName: found.label.replace(/^–\s*/, ""),
          parentParameter: g.parent,
          remark: "",
          isSubParameter: found.label.startsWith("– "),
        };
      }
    }
    return null;
  }, [category, criteriaGroups, criterion]);

  const handleSelectDictionaryEntry = (entry: DictionaryEntry) => {
    setCategory(entry.pillarKey);
    setCriterion(dictionaryEntryValue(entry));
    setOtherCriterion("");
    setDictionaryOpen(false);
  };

  const handleUploadForDictionaryEntry = (entry: DictionaryEntry) => {
    setCategory(entry.pillarKey);
    setCriterion(dictionaryEntryValue(entry));
    setOtherCriterion("");
    setActiveTab("upload");
    notify.info(`Pre-selected "${entry.cleanName}" under ${entry.pillarLabel}.`, {
      title: "Parameter selected",
    });
  };

  const handleViewDictionaryDatasets = (entry: DictionaryEntry) => {
    clearAllFilters();
    setFilter(entry.pillarKey);
    setSearch(entry.cleanName);
    setActiveTab("repository");
  };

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

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    try {
      setUploaderName(localStorage.getItem(NAME_KEY) || "");
    } catch {
      /* storage unavailable */
    }
  }, []);
  useEffect(() => {
    try {
      if (uploaderName.trim()) localStorage.setItem(NAME_KEY, uploaderName.trim());
    } catch {
      /* storage unavailable */
    }
  }, [uploaderName]);

  // Poll while any dataset is still processing.
  useEffect(() => {
    if (!datasets.some((d) => d.status === "processing")) return;
    const t = setInterval(refresh, 3000);
    return () => clearInterval(t);
  }, [datasets, refresh]);

  const addFiles = (files: FileList | File[]) => {
    const items = buildUploadQueueItems(Array.from(files));
    setQueue((prev) => {
      const pending = prev.filter((p) => p.state === "uploading" || p.state === "waiting");
      return [...pending, ...items.filter((i) => !pending.some((p) => p.key === i.key))];
    });
  };

  const patch = (key: string, change: Partial<QueueItem>) =>
    setQueue((prev) => prev.map((q) => (q.key === key ? { ...q, ...change } : q)));

  const formatEta = (sec?: number) => {
    if (sec == null || !Number.isFinite(sec) || sec <= 0) return "";
    if (sec < 60) return `${Math.ceil(sec)}s left`;
    const m = Math.floor(sec / 60);
    const s = Math.ceil(sec % 60);
    return `${m}m ${s}s left`;
  };

  const cancelActiveUpload = () => {
    if (activeUploadAbort.current) {
      activeUploadAbort.current();
      activeUploadAbort.current = null;
    }
  };

  const startUpload = async () => {
    const chosenCriterion = criterion === OTHER ? otherCriterion.trim() : criterion;
    const waiting = queue.filter((q) => q.state === "waiting");
    let allSucceeded = waiting.length > 0;
    for (const item of waiting) {
      patch(item.key, {
        state: "uploading",
        progress: 0,
        bytesUploaded: 0,
        speedBps: undefined,
        etaSeconds: undefined,
        chunkLabel: undefined,
        message: undefined,
      });
      try {
        const { promise, abort } = datasetService.uploadChunked(
          item.files,
          {
            category,
            uploaderName: uploaderName.trim(),
            title: title.trim(),
            description: description.trim() || undefined,
            criterion: chosenCriterion || undefined,
            joinField: joinField.trim() || undefined,
          },
          (p) =>
            patch(item.key, {
              progress: p.fraction,
              bytesUploaded: p.bytesUploaded,
              speedBps: p.speedBps,
              etaSeconds: p.etaSeconds,
              chunkLabel: p.totalChunks > 1 ? `chunk ${p.chunkIndex}/${p.totalChunks}` : undefined,
            }),
        );
        activeUploadAbort.current = abort;
        const { status: resStatus, body } = await promise;
        activeUploadAbort.current = null;
        if (resStatus === 409) {
          allSucceeded = false;
          patch(item.key, { state: "duplicate", message: body?.detail });
          notify.warning(body?.detail || `${item.name} already exists.`, { title: "Duplicate file" });
        } else if (resStatus >= 400) {
          allSucceeded = false;
          const msg = body?.detail || `Upload failed (${resStatus})`;
          patch(item.key, { state: "error", message: msg });
          notify.error(msg, { title: "Upload failed" });
        } else {
          patch(item.key, {
            state: "done",
            progress: 1,
            bytesUploaded: item.size,
            speedBps: undefined,
            etaSeconds: undefined,
            chunkLabel: undefined,
            message: "Uploaded & validated — processing on the server",
          });
          notify.success(`${item.name} uploaded — processing on the server.`, { title: "Upload complete" });
        }
      } catch (err) {
        allSucceeded = false;
        activeUploadAbort.current = null;
        const msg = err instanceof Error ? err.message : "Upload failed";
        patch(item.key, {
          state: "error",
          speedBps: undefined,
          etaSeconds: undefined,
          chunkLabel: undefined,
          message: msg,
        });
        notify.error(msg, { title: "Upload failed" });
      }
    }
    if (allSucceeded) {
      setTitle("");
      setDescription("");
    }
    await refresh();
    broadcastWorkspaceEvent({ type: "DATASET_CATALOG_UPDATED" });
  };

  const remove = async (ds: Dataset) => {
    if (!confirm(`Delete "${ds.title}"? This removes it from the active Database and moves its files to the deleted folder on the NAS.`)) {
      return;
    }
    try {
      await datasetService.remove(ds.id);
      notify.success(`Deleted "${ds.title}".`, { title: "Dataset deleted" });
      if (selected?.dataset.id === ds.id) setSelected(null);
      await refresh();
      broadcastWorkspaceEvent({ type: "DATASET_CATALOG_UPDATED", datasetId: ds.id });
    } catch (err) {
      notify.error(err instanceof Error ? err.message : "Delete failed", { title: "Delete failed" });
    }
  };

  const retry = async (ds: Dataset) => {
    try {
      await datasetService.retry(ds.id);
      notify.info(`Retrying "${ds.title}".`, { title: "Processing started" });
    } catch (err) {
      notify.error(err instanceof Error ? err.message : "Retry failed", { title: "Retry failed" });
    }
    await refresh();
    broadcastWorkspaceEvent({ type: "DATASET_CATALOG_UPDATED", datasetId: ds.id });
  };

  const downloadDataset = async (ds: Dataset) => {
    try {
      await datasetService.download(ds);
      notify.success(`Downloading "${ds.title}".`, { title: "Download started" });
    } catch (err) {
      notify.error(err instanceof Error ? err.message : "Download failed", { title: "Download failed" });
    }
  };

  const otherTypes = useMemo(
    () => Array.from(new Set(datasets.filter((d) => d.category === "other" && d.criterion).map((d) => d.criterion as string))).sort(),
    [datasets],
  );

  const allEntries = useMemo<AdminEntry[]>(() => {
    return datasets.map((ds) => {
      const meta = getFileTypeMeta(ds.original_filename, ds.kind, ds.source_format);
      return {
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
        sourceFormat: ds.source_format,
        formatLabel: meta.label,
        formatBadge: meta.extBadge,
        addedBy: ds.uploader_name || ds.uploaded_by || "—",
        dataset: ds,
      };
    });
  }, [datasets]);

  // Keep drawer synced after background polling refreshes datasets.
  const activeSelected = useMemo(
    () => (selected ? allEntries.find((e) => e.id === selected.id) ?? null : null),
    [selected, allEntries],
  );

  const statusCount = (s: Dataset["status"]) => allEntries.filter((d) => d.status === s).length;
  const kindCount = (k: KindFilter) => (k === "all" ? allEntries.length : allEntries.filter((d) => d.kind === k).length);
  const totalBytes = allEntries.reduce((n, d) => n + (d.sizeBytes || 0), 0);

  const availableFormats = useMemo(() => {
    const counts = new Map<string, number>();
    for (const e of allEntries) {
      counts.set(e.formatBadge, (counts.get(e.formatBadge) ?? 0) + 1);
    }
    return Array.from(counts.entries()).sort((a, b) => a[0].localeCompare(b[0]));
  }, [allEntries]);

  const toggleSort = (key: SortKey) => {
    setSort((prev) => (prev.key === key ? { key, desc: !prev.desc } : { key, desc: key === "createdAt" || key === "size" }));
  };

  const shown = useMemo(() => {
    const words = search.toLowerCase().split(/\s+/).filter(Boolean);
    const filteredRows = allEntries
      .filter((d) => (filter === "all" || d.category === filter))
      .filter((d) => (kindFilter === "all" || d.kind === kindFilter))
      .filter((d) => (formatFilter === "all" || d.formatBadge === formatFilter))
      .filter((d) => (status === "all" || d.status === status))
      .filter((d) => {
        if (!words.length) return true;
        const hay = [
          d.title,
          d.filename,
          d.criterion,
          d.formatLabel,
          d.formatBadge,
          d.dataset.description,
          d.addedBy,
          d.categoryLabel,
          String(d.dataset.id),
        ]
          .filter(Boolean)
          .join(" ")
          .toLowerCase();
        return words.every((w) => hay.includes(w));
      });

    return filteredRows.sort((a, b) => {
      let r = 0;
      if (sort.key === "title") r = a.title.localeCompare(b.title, undefined, { numeric: true, sensitivity: "base" });
      else if (sort.key === "format") r = a.formatBadge.localeCompare(b.formatBadge);
      else if (sort.key === "category") r = a.categoryLabel.localeCompare(b.categoryLabel);
      else if (sort.key === "size") r = (a.sizeBytes ?? -1) - (b.sizeBytes ?? -1);
      else if (sort.key === "status") r = a.status.localeCompare(b.status);
      else r = a.createdAt.localeCompare(b.createdAt);
      return (sort.desc ? -r : r) || a.title.localeCompare(b.title, undefined, { numeric: true });
    });
  }, [allEntries, filter, kindFilter, formatFilter, status, search, sort]);

  const pages = Math.max(1, Math.ceil(shown.length / pageSize));
  const currentPage = Math.min(page, pages - 1);
  const pageRows = shown.slice(currentPage * pageSize, (currentPage + 1) * pageSize);
  const startIdx = shown.length ? currentPage * pageSize + 1 : 0;
  const endIdx = Math.min(shown.length, (currentPage + 1) * pageSize);

  const activeChips = [
    search.trim() ? { label: `Search: “${search.trim()}”`, clear: () => setSearch("") } : null,
    filter !== "all"
      ? { label: `Pillar: ${DATASET_CATEGORIES.find((c) => c.key === filter)?.label ?? filter}`, clear: () => setFilter("all") }
      : null,
    kindFilter !== "all"
      ? { label: `Type: ${KIND_FILTERS.find((k) => k.key === kindFilter)?.label ?? kindFilter}`, clear: () => setKindFilter("all") }
      : null,
    formatFilter !== "all" ? { label: `Format: ${formatFilter}`, clear: () => setFormatFilter("all") } : null,
    status !== "all" ? { label: `Status: ${status}`, clear: () => setStatus("all") } : null,
  ].filter((c): c is { label: string; clear: () => void } => !!c);

  const clearAllFilters = () => {
    setFilter("all");
    setKindFilter("all");
    setFormatFilter("all");
    setStatus("all");
    setSearch("");
  };

  const hasCsv = queue.some((q) => q.state === "waiting" && q.files.length === 1 && /\.(csv|xlsx)$/i.test(q.name));
  const waitingCount = queue.filter((q) => q.state === "waiting").length;
  const doneCount = queue.filter((q) => q.state === "done").length;
  const criterionMissing = (isOther && !criterion) || (criterion === OTHER && !otherCriterion.trim());
  const titleMissing = !title.trim();
  const nasReady = nasStatus?.connected ?? false;
  const canUpload = !uploading && nasReady && !!uploaderName.trim() && !criterionMissing && !titleMissing && waitingCount > 0;
  const blocker = !nasLoading && !nasReady
    ? "Database storage is disconnected"
    : !uploaderName.trim()
      ? "Enter your name in step 1"
      : criterionMissing
        ? "Choose the parameter in step 3"
        : titleMissing
          ? "Enter a title in step 4"
          : !waitingCount
            ? "Add at least one file or shapefile folder"
            : "";

  const storageHint =
    nasStatus?.connected && nasStatus.free_bytes != null
      ? `${formatBytes(nasStatus.free_bytes)} free on NAS`
      : "Total uploaded volume";

  return (
    <div className="min-h-[calc(100vh-96px)] bg-slate-50">
      {/* ── Institutional Header ── */}
      <header className="relative overflow-hidden border-b border-slate-200 bg-white">
        <div
          aria-hidden
          className="pointer-events-none absolute inset-0 opacity-60 [background-image:linear-gradient(#e2e8f0_1px,transparent_1px),linear-gradient(90deg,#e2e8f0_1px,transparent_1px)] [background-size:28px_28px] [mask-image:linear-gradient(to_bottom,black,transparent)]"
        />
        <div className="relative mx-auto max-w-[1600px] px-4 pt-6 sm:px-6">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="flex items-center gap-4">
              <span className="inline-flex h-12 w-12 items-center justify-center rounded-2xl bg-gradient-to-br from-slate-900 via-sky-800 to-emerald-600 text-white shadow-lg shadow-slate-900/15">
                <Database className="h-6 w-6" />
              </span>
              <div>
                <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-sky-700">
                  SRMT–DSS Repository · Administration
                </p>
                <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
                  Dataset Management
                </h1>
                <p className="mt-0.5 text-sm text-slate-500">
                  Inspect, manage, and upload spatial layers, tabular datasets, and documents across all Ganga pillars.
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={goBack}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 shadow-sm transition hover:bg-slate-50"
              >
                <ArrowLeft className="h-3.5 w-3.5" /> Back
              </button>
              <span
                title={
                  nasLoading
                    ? "Checking database storage connection"
                    : nasStatus?.connected
                      ? `Connected · ${nasStatus.share}`
                      : nasStatus?.message || "Disconnected"
                }
                className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-semibold shadow-sm ${
                  nasLoading
                    ? "border-slate-200 bg-white text-slate-600"
                    : nasStatus?.connected
                      ? "border-emerald-200 bg-emerald-50 text-emerald-800"
                      : "border-red-200 bg-red-50 text-red-700"
                }`}
              >
                <span
                  className={`h-2 w-2 rounded-full ${
                    nasLoading ? "animate-pulse bg-slate-400" : nasStatus?.connected ? "bg-emerald-500" : "bg-red-500"
                  }`}
                />
                {nasLoading ? "Checking storage…" : nasStatus?.connected ? "NAS Connected" : "Disconnected"}
              </span>
              {user?.email ? (
                <span className="hidden items-center gap-1.5 rounded-full border border-slate-200 bg-white py-1 pl-1 pr-3 text-xs text-slate-600 shadow-sm sm:inline-flex">
                  <span className="inline-flex h-5 w-5 items-center justify-center rounded-full bg-slate-100 text-slate-500">
                    <UserRound className="h-3 w-3" />
                  </span>
                  {user.email}
                </span>
              ) : null}
              <Link
                href="/database"
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 shadow-sm transition hover:bg-slate-50"
              >
                <FolderOpen className="h-3.5 w-3.5 text-sky-700" /> Open Database
              </Link>
              <button
                type="button"
                onClick={() => setActiveTab(activeTab === "upload" ? "repository" : "upload")}
                className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white shadow-sm transition hover:bg-slate-800"
              >
                {activeTab === "upload" ? <Database className="h-3.5 w-3.5" /> : <CloudUpload className="h-3.5 w-3.5" />}
                {activeTab === "upload" ? "View Repository" : "Upload Dataset"}
              </button>
            </div>
          </div>

          {/* Primary Tabs */}
          <div className="mt-5 flex items-center gap-1" role="tablist" aria-label="Dataset management views">
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "repository"}
              onClick={() => setActiveTab("repository")}
              className={`-mb-px inline-flex items-center gap-2 border-b-2 px-3.5 pb-3 pt-1.5 text-sm font-semibold transition ${
                activeTab === "repository"
                  ? "border-sky-600 text-slate-900"
                  : "border-transparent text-slate-500 hover:text-slate-800"
              }`}
            >
              <Database className="h-4 w-4" />
              Repository
              <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-semibold tabular-nums text-slate-600">
                {listLoading ? "…" : allEntries.length}
              </span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "dictionary"}
              onClick={() => setActiveTab("dictionary")}
              className={`-mb-px inline-flex items-center gap-2 border-b-2 px-3.5 pb-3 pt-1.5 text-sm font-semibold transition ${
                activeTab === "dictionary"
                  ? "border-sky-600 text-slate-900"
                  : "border-transparent text-slate-500 hover:text-slate-800"
              }`}
            >
              <BookOpen className="h-4 w-4" />
              Data Dictionary
              <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-semibold tabular-nums text-slate-600">
                {ALL_DICTIONARY_ENTRIES.length}
              </span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "upload"}
              onClick={() => setActiveTab("upload")}
              className={`-mb-px inline-flex items-center gap-2 border-b-2 px-3.5 pb-3 pt-1.5 text-sm font-semibold transition ${
                activeTab === "upload"
                  ? "border-sky-600 text-slate-900"
                  : "border-transparent text-slate-500 hover:text-slate-800"
              }`}
            >
              <CloudUpload className="h-4 w-4" />
              Upload Data
              {waitingCount > 0 || uploading ? (
                <span className="inline-flex items-center gap-1 rounded-full bg-sky-100 px-2 py-0.5 text-[11px] font-semibold text-sky-800">
                  {uploading ? <Loader2 className="h-3 w-3 animate-spin" /> : null}
                  {waitingCount || "Uploading"}
                </span>
              ) : null}
            </button>
          </div>
        </div>
      </header>

      <div className="mx-auto max-w-[1600px] space-y-5 px-4 py-6 sm:px-6">
        {!nasLoading && nasStatus && !nasStatus.connected ? (
          <p role="alert" className="flex items-center gap-2.5 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700 shadow-sm">
            <AlertTriangle className="h-4 w-4 shrink-0" />
            <span>
              <strong>Storage Disconnected:</strong> {nasStatus.message}. Uploads are disabled until database storage is connected.
            </span>
          </p>
        ) : null}

        {/* KPI Overview Strip */}
        <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">
          <StatCard
            icon={Layers}
            label="Total Records"
            value={listLoading ? "…" : allEntries.length}
            hint={`${availableFormats.length} file format${availableFormats.length === 1 ? "" : "s"}`}
            tone="bg-slate-900 text-white"
            active={activeTab === "repository" && status === "all"}
            onClick={() => { setActiveTab("repository"); setStatus("all"); }}
          />
          <StatCard
            icon={CheckCircle2}
            label="Ready"
            value={listLoading ? "…" : statusCount("ready")}
            hint="Published & searchable"
            tone="bg-emerald-100 text-emerald-700"
            active={activeTab === "repository" && status === "ready"}
            onClick={() => { setActiveTab("repository"); setStatus(status === "ready" ? "all" : "ready"); }}
          />
          <StatCard
            icon={Loader2}
            label="Processing"
            value={listLoading ? "…" : statusCount("processing")}
            hint={statusCount("processing") ? "Auto-refreshing" : "Idle"}
            tone="bg-sky-100 text-sky-700"
            active={activeTab === "repository" && status === "processing"}
            onClick={() => { setActiveTab("repository"); setStatus(status === "processing" ? "all" : "processing"); }}
          />
          <StatCard
            icon={XCircle}
            label="Failed"
            value={listLoading ? "…" : statusCount("failed")}
            hint={statusCount("failed") ? "Needs attention" : "All healthy"}
            tone="bg-red-100 text-red-700"
            active={activeTab === "repository" && status === "failed"}
            onClick={() => { setActiveTab("repository"); setStatus(status === "failed" ? "all" : "failed"); }}
          />
          <StatCard
            icon={HardDrive}
            label="Storage Used"
            value={listLoading ? "…" : formatBytes(totalBytes)}
            hint={storageHint}
            tone="bg-amber-100 text-amber-700"
          />
        </div>

        {/* ═══════════════ REPOSITORY / DICTIONARY / UPLOAD TABS ═══════════════ */}
        {activeTab === "dictionary" ? (
          <AdminDataDictionaryView
            datasets={datasets}
            onUploadForEntry={handleUploadForDictionaryEntry}
            onViewDatasets={handleViewDictionaryDatasets}
          />
        ) : activeTab === "repository" ? (
          <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
            {/* Kind Quick-Filter Tabs */}
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 bg-slate-50/70 px-4 py-2.5">
              <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Filter by data category">
                {KIND_FILTERS.map(({ key, label, Icon, tone }) => {
                  const on = kindFilter === key;
                  const count = kindCount(key);
                  return (
                    <button
                      key={key}
                      type="button"
                      aria-pressed={on}
                      onClick={() => setKindFilter(key)}
                      className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-semibold transition ${
                        on
                          ? "bg-white text-slate-900 shadow-sm ring-1 ring-slate-200"
                          : "text-slate-600 hover:bg-white/70 hover:text-slate-900"
                      }`}
                    >
                      <Icon className={`h-3.5 w-3.5 ${on ? tone : "text-slate-400"}`} />
                      <span>{label}</span>
                      <span
                        className={`rounded-full px-1.5 py-0.5 text-[10px] font-bold tabular-nums ${
                          on ? "bg-slate-100 text-slate-700" : "bg-slate-200/70 text-slate-500"
                        }`}
                      >
                        {listLoading ? "…" : count}
                      </span>
                    </button>
                  );
                })}
              </div>

              <div className="flex items-center gap-2">
                <Segmented
                  label="View mode"
                  value={view}
                  onChange={setView}
                  options={[
                    { value: "table", label: <><List className="h-3.5 w-3.5" /> Table</>, title: "Table view" },
                    { value: "grid", label: <><LayoutGrid className="h-3.5 w-3.5" /> Cards</>, title: "Card grid view" },
                  ]}
                />
                <button
                  type="button"
                  onClick={() => void refresh()}
                  title="Refresh datasets"
                  aria-label="Refresh datasets"
                  className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-600 shadow-sm transition hover:bg-slate-50 hover:text-slate-900"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${nasLoading ? "animate-spin" : ""}`} />
                  <span className="hidden sm:inline">Refresh</span>
                </button>
              </div>
            </div>

            {/* Search & Filter Toolbar */}
            <div className="flex flex-wrap items-center gap-2 border-b border-slate-100 px-4 py-3">
              <label className="flex min-w-[240px] flex-1 items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 transition focus-within:border-sky-500 focus-within:bg-white focus-within:ring-4 focus-within:ring-sky-500/10">
                <Search className="h-4 w-4 shrink-0 text-slate-400" />
                <input
                  ref={searchBox}
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  aria-label="Search datasets"
                  placeholder="Search by title, filename, ID, parameter, format, or contributor…"
                  className="w-full bg-transparent text-sm outline-none placeholder:text-slate-400"
                />
                {search ? (
                  <button
                    type="button"
                    aria-label="Clear search"
                    onClick={() => setSearch("")}
                    className="text-slate-400 hover:text-slate-700"
                  >
                    <X className="h-4 w-4" />
                  </button>
                ) : (
                  <kbd className="hidden rounded border border-slate-200 bg-white px-1.5 py-0.5 font-mono text-[10px] text-slate-400 sm:inline">
                    /
                  </kbd>
                )}
              </label>

              <select
                aria-label="Pillar"
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
                className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 outline-none focus:border-sky-500 focus:ring-4 focus:ring-sky-500/10"
              >
                <option value="all">All pillars ({allEntries.length})</option>
                {DATASET_CATEGORIES.map((c) => (
                  <option key={c.key} value={c.key}>
                    {c.label} ({allEntries.filter((d) => d.category === c.key).length})
                  </option>
                ))}
              </select>

              <select
                aria-label="File format"
                value={formatFilter}
                onChange={(e) => setFormatFilter(e.target.value)}
                className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 outline-none focus:border-sky-500 focus:ring-4 focus:ring-sky-500/10"
              >
                <option value="all">All formats ({availableFormats.length})</option>
                {availableFormats.map(([fmt, count]) => (
                  <option key={fmt} value={fmt}>
                    {fmt} ({count})
                  </option>
                ))}
              </select>

              <select
                aria-label="Status"
                value={status}
                onChange={(e) => setStatus(e.target.value as StatusFilter)}
                className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 outline-none focus:border-sky-500 focus:ring-4 focus:ring-sky-500/10"
              >
                <option value="all">All statuses</option>
                <option value="ready">Ready ({statusCount("ready")})</option>
                <option value="processing">Processing ({statusCount("processing")})</option>
                <option value="failed">Failed ({statusCount("failed")})</option>
              </select>
            </div>

            {/* Active Filter Chips */}
            {activeChips.length ? (
              <div className="flex flex-wrap items-center gap-1.5 border-b border-slate-100 bg-sky-50/40 px-4 py-2 text-xs">
                <span className="mr-1 font-medium text-slate-500">Filters:</span>
                {activeChips.map((chip) => (
                  <span
                    key={chip.label}
                    className="inline-flex items-center gap-1 rounded-full border border-sky-200 bg-white px-2.5 py-0.5 text-[11px] font-medium text-sky-900"
                  >
                    {chip.label}
                    <button
                      type="button"
                      onClick={chip.clear}
                      aria-label={`Remove ${chip.label}`}
                      className="rounded-full p-0.5 text-sky-500 hover:bg-sky-100 hover:text-sky-900"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </span>
                ))}
                <button
                  type="button"
                  onClick={clearAllFilters}
                  className="ml-auto text-[11px] font-semibold text-sky-700 hover:underline"
                >
                  Clear all
                </button>
              </div>
            ) : null}

            {listError ? (
              <p role="alert" className="m-4 flex items-center gap-2 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-sm text-red-700">
                <AlertTriangle className="h-4 w-4 shrink-0" /> {listError}
              </p>
            ) : null}

            {/* Data Table View */}
            {view === "table" ? (
              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-left text-[13px]">
                  <thead className="border-b border-slate-200 bg-slate-50/90">
                    <tr>
                      <SortHeader label="Type" sortKey="format" sort={sort} onToggle={toggleSort} className="w-[120px] pl-4" />
                      <SortHeader label="Dataset / File" sortKey="title" sort={sort} onToggle={toggleSort} />
                      <SortHeader label="Pillar & Classification" sortKey="category" sort={sort} onToggle={toggleSort} className="hidden lg:table-cell" />
                      <SortHeader label="Size / Records" sortKey="size" sort={sort} onToggle={toggleSort} align="right" className="hidden text-right md:table-cell" />
                      <SortHeader label="Status" sortKey="status" sort={sort} onToggle={toggleSort} />
                      <SortHeader label="Uploaded" sortKey="createdAt" sort={sort} onToggle={toggleSort} className="hidden sm:table-cell" />
                      <th scope="col" className="py-3 pl-3 pr-4 text-right text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                        Actions
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {listLoading
                      ? Array.from({ length: 6 }, (_, n) => (
                          <tr key={n}>
                            <td colSpan={7} className="px-4 py-3.5">
                              <div className="flex animate-pulse items-center gap-3">
                                <div className="h-9 w-9 rounded-lg bg-slate-100" />
                                <div className="flex-1 space-y-1.5">
                                  <div className="h-3 w-1/3 rounded bg-slate-100" />
                                  <div className="h-2.5 w-1/4 rounded bg-slate-100" />
                                </div>
                              </div>
                            </td>
                          </tr>
                        ))
                      : pageRows.map((entry) => {
                          const ds = entry.dataset;
                          const canDelete = canDeleteDataset(user, ds);
                          const isSelected = activeSelected?.id === entry.id;
                          return (
                            <tr
                              key={entry.id}
                              onClick={() => setSelected(entry)}
                              className={`cursor-pointer align-middle transition-colors ${
                                isSelected ? "bg-sky-50/70" : "hover:bg-slate-50/80"
                              }`}
                            >
                              <td className="whitespace-nowrap py-3 pl-4 pr-3">
                                <div className="flex items-center gap-2.5">
                                  <FileTypeIcon
                                    filename={entry.filename}
                                    kind={entry.kind}
                                    sourceFormat={entry.sourceFormat}
                                    size="md"
                                  />
                                  <FileTypeBadge
                                    filename={entry.filename}
                                    kind={entry.kind}
                                    sourceFormat={entry.sourceFormat}
                                  />
                                </div>
                              </td>
                              <td className="max-w-[380px] px-3 py-3">
                                <p className="truncate font-semibold text-slate-900" title={entry.title}>
                                  {entry.title}
                                </p>
                                <p className="mt-0.5 flex items-center gap-1.5 truncate font-mono text-[11px] text-slate-400" title={entry.filename}>
                                  <span className="rounded bg-slate-100 px-1 py-0.5 text-[10px] font-semibold text-slate-500">
                                    #{ds.id}
                                  </span>
                                  <span className="truncate">{entry.filename}</span>
                                </p>
                                {datasetNote(ds) ? (
                                  <p className="mt-0.5 truncate text-[11px] text-slate-500" title={datasetNote(ds)}>
                                    {datasetNote(ds)}
                                  </p>
                                ) : null}
                                {ds.error ? (
                                  <p className="mt-1 line-clamp-2 rounded-md bg-red-50 px-2 py-1 text-[11px] text-red-700 ring-1 ring-inset ring-red-200">
                                    {ds.error}
                                  </p>
                                ) : null}
                              </td>
                              <td className="hidden px-3 py-3 lg:table-cell">
                                <CategoryChip label={entry.categoryLabel} color={CATEGORY_COLOR.get(entry.category) ?? "#64748b"} />
                                {entry.criterion ? (
                                  <p className="mt-1 max-w-[230px] truncate text-[11px] text-slate-500" title={entry.criterion}>
                                    {entry.criterion}
                                  </p>
                                ) : null}
                              </td>
                              <td className="hidden whitespace-nowrap px-3 py-3 text-right tabular-nums md:table-cell">
                                <p className="font-medium text-slate-800">
                                  {entry.sizeBytes != null ? formatBytes(entry.sizeBytes) : "—"}
                                </p>
                                <p className="text-[11px] text-slate-400">
                                  {ds.feature_count != null
                                    ? `${ds.feature_count.toLocaleString()} ${ds.kind === "table" ? "rows" : "features"}`
                                    : entry.formatLabel}
                                </p>
                              </td>
                              <td className="whitespace-nowrap px-3 py-3">
                                <StatusBadge status={entry.status} />
                              </td>
                              <td className="hidden whitespace-nowrap px-3 py-3 sm:table-cell">
                                <p className="text-slate-700">{entry.createdAt ? formatDate(entry.createdAt) : "—"}</p>
                                <p className="max-w-[160px] truncate text-[11px] text-slate-400" title={ds.uploaded_by ?? undefined}>
                                  {entry.addedBy}
                                </p>
                              </td>
                              <td className="whitespace-nowrap py-3 pl-3 pr-4" onClick={(e) => e.stopPropagation()}>
                                <div className="flex items-center justify-end gap-0.5">
                                  <button
                                    type="button"
                                    onClick={() => setSelected(entry)}
                                    title="View details"
                                    aria-label={`View details for ${entry.title}`}
                                    className={ICON_BTN}
                                  >
                                    <Eye className="h-4 w-4" />
                                  </button>
                                  {ds.status === "ready" ? (
                                    <button
                                      type="button"
                                      onClick={() => void downloadDataset(ds)}
                                      title="Download original file"
                                      aria-label={`Download ${entry.title}`}
                                      className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-500 transition hover:bg-sky-50 hover:text-sky-700"
                                    >
                                      <Download className="h-4 w-4" />
                                    </button>
                                  ) : null}
                                  {ds.status === "failed" && canDelete ? (
                                    <button
                                      type="button"
                                      onClick={() => void retry(ds)}
                                      title="Process again"
                                      aria-label={`Process ${entry.title} again`}
                                      className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-sky-700 transition hover:bg-sky-50"
                                    >
                                      <RotateCcw className="h-4 w-4" />
                                    </button>
                                  ) : null}
                                  {canDelete ? (
                                    <button
                                      type="button"
                                      onClick={() => void remove(ds)}
                                      title="Delete (moves to NAS deleted folder)"
                                      aria-label={`Delete ${entry.title}`}
                                      className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 transition hover:bg-red-50 hover:text-red-600"
                                    >
                                      <Trash2 className="h-4 w-4" />
                                    </button>
                                  ) : null}
                                </div>
                              </td>
                            </tr>
                          );
                        })}
                  </tbody>
                </table>
              </div>
            ) : (
              /* Card Grid View */
              <div className="grid gap-3 p-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
                {listLoading
                  ? Array.from({ length: 8 }, (_, n) => (
                      <div key={n} className="h-44 animate-pulse rounded-xl border border-slate-200 bg-slate-50 p-4" />
                    ))
                  : pageRows.map((entry) => {
                      const ds = entry.dataset;
                      const canDelete = canDeleteDataset(user, ds);
                      return (
                        <article
                          key={entry.id}
                          onClick={() => setSelected(entry)}
                          className="group flex cursor-pointer flex-col rounded-xl border border-slate-200 bg-white p-4 shadow-sm transition hover:-translate-y-0.5 hover:border-sky-300 hover:shadow-md"
                        >
                          <div className="flex items-start justify-between gap-2">
                            <FileTypeIcon filename={entry.filename} kind={entry.kind} sourceFormat={entry.sourceFormat} size="lg" />
                            <div className="flex flex-col items-end gap-1">
                              <StatusBadge status={entry.status} />
                              <FileTypeBadge filename={entry.filename} kind={entry.kind} sourceFormat={entry.sourceFormat} />
                            </div>
                          </div>

                          <div className="mt-3 min-w-0 flex-1">
                            <h3 className="line-clamp-2 text-sm font-semibold leading-snug text-slate-900 group-hover:text-sky-800" title={entry.title}>
                              {entry.title}
                            </h3>
                            <p className="mt-1 truncate font-mono text-[11px] text-slate-400" title={entry.filename}>
                              #{ds.id} · {entry.filename}
                            </p>
                            <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                              <CategoryChip label={entry.categoryLabel} color={CATEGORY_COLOR.get(entry.category) ?? "#64748b"} />
                            </div>
                            {entry.criterion ? (
                              <p className="mt-1 truncate text-[11px] text-slate-500" title={entry.criterion}>
                                {entry.criterion}
                              </p>
                            ) : null}
                          </div>

                          <div className="mt-3 flex items-center justify-between gap-2 border-t border-slate-100 pt-2.5 text-[11px] text-slate-500">
                            <span className="tabular-nums">
                              <strong className="font-semibold text-slate-700">
                                {entry.sizeBytes != null ? formatBytes(entry.sizeBytes) : "—"}
                              </strong>
                              {entry.createdAt ? ` · ${formatDate(entry.createdAt)}` : ""}
                            </span>
                            <div className="flex items-center gap-0.5" onClick={(e) => e.stopPropagation()}>
                              {ds.status === "ready" ? (
                                <button
                                  type="button"
                                  onClick={() => void downloadDataset(ds)}
                                  title="Download"
                                  aria-label={`Download ${entry.title}`}
                                  className="inline-flex h-7 w-7 items-center justify-center rounded-md text-slate-500 hover:bg-sky-50 hover:text-sky-700"
                                >
                                  <Download className="h-3.5 w-3.5" />
                                </button>
                              ) : null}
                              {ds.status === "failed" && canDelete ? (
                                <button
                                  type="button"
                                  onClick={() => void retry(ds)}
                                  title="Retry"
                                  aria-label={`Retry ${entry.title}`}
                                  className="inline-flex h-7 w-7 items-center justify-center rounded-md text-sky-700 hover:bg-sky-50"
                                >
                                  <RotateCcw className="h-3.5 w-3.5" />
                                </button>
                              ) : null}
                              {canDelete ? (
                                <button
                                  type="button"
                                  onClick={() => void remove(ds)}
                                  title="Delete"
                                  aria-label={`Delete ${entry.title}`}
                                  className="inline-flex h-7 w-7 items-center justify-center rounded-md text-slate-400 hover:bg-red-50 hover:text-red-600"
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </button>
                              ) : null}
                            </div>
                          </div>
                        </article>
                      );
                    })}
              </div>
            )}

            {/* Empty State */}
            {!listLoading && !shown.length && !listError ? (
              <div className="flex flex-col items-center px-4 py-16 text-center">
                <span className="mb-3 inline-flex h-12 w-12 items-center justify-center rounded-2xl bg-slate-100 text-slate-400">
                  {activeChips.length ? <SearchX className="h-6 w-6" /> : <Database className="h-6 w-6" />}
                </span>
                <p className="font-semibold text-slate-800">
                  {activeChips.length ? "No datasets match these filters" : "The repository is empty"}
                </p>
                <p className="mt-1 text-sm text-slate-500">
                  {activeChips.length
                    ? "Try relaxing your search query or clearing the active filters."
                    : "Switch to Upload Data to add your first GIS layer, table, or document."}
                </p>
                {activeChips.length ? (
                  <button
                    type="button"
                    onClick={clearAllFilters}
                    className="mt-3 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-sky-700 shadow-sm hover:bg-slate-50"
                  >
                    Clear all filters
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => setActiveTab("upload")}
                    className="mt-3 inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white hover:bg-slate-800"
                  >
                    <CloudUpload className="h-3.5 w-3.5" /> Upload Dataset
                  </button>
                )}
              </div>
            ) : null}

            {/* Pagination Footer */}
            {shown.length > 0 ? (
              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 bg-slate-50/70 px-4 py-2.5 text-xs text-slate-600">
                <p>
                  Showing <strong className="font-semibold tabular-nums text-slate-900">{startIdx}–{endIdx}</strong> of{" "}
                  <strong className="font-semibold tabular-nums text-slate-900">{shown.length}</strong>{" "}
                  {shown.length !== allEntries.length ? `(filtered from ${allEntries.length})` : "datasets"}
                </p>
                <div className="flex items-center gap-2">
                  <label className="flex items-center gap-1.5">
                    <span className="text-slate-500">Rows</span>
                    <select
                      value={pageSize}
                      onChange={(e) => setPageSize(Number(e.target.value))}
                      className="rounded-md border border-slate-200 bg-white px-2 py-1 text-xs font-medium text-slate-700"
                    >
                      {PAGE_SIZES.map((s) => (
                        <option key={s} value={s}>{s}</option>
                      ))}
                    </select>
                  </label>
                  <span className="px-1 font-medium tabular-nums text-slate-500">
                    Page {currentPage + 1} / {pages}
                  </span>
                  <div className="inline-flex overflow-hidden rounded-md border border-slate-200 bg-white">
                    <button
                      type="button"
                      disabled={currentPage <= 0}
                      onClick={() => setPage((p) => Math.max(0, p - 1))}
                      aria-label="Previous page"
                      className="inline-flex h-7 w-7 items-center justify-center text-slate-600 hover:bg-slate-50 disabled:opacity-35"
                    >
                      <ChevronLeft className="h-4 w-4" />
                    </button>
                    <button
                      type="button"
                      disabled={currentPage >= pages - 1}
                      onClick={() => setPage((p) => Math.min(pages - 1, p + 1))}
                      aria-label="Next page"
                      className="inline-flex h-7 w-7 items-center justify-center border-l border-slate-200 text-slate-600 hover:bg-slate-50 disabled:opacity-35"
                    >
                      <ChevronRight className="h-4 w-4" />
                    </button>
                  </div>
                </div>
              </div>
            ) : null}
          </section>
        ) : (
          /* ═══════════════ UPLOAD DATA TAB ═══════════════ */
          <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.08fr)]">
            {/* Left Column: Structured Metadata Form */}
            <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
              <div className="border-b border-slate-100 bg-slate-50/70 px-5 py-4">
                <h2 className="font-semibold text-slate-900">Dataset Metadata</h2>
                <p className="text-xs text-slate-500">Classify the dataset accurately so it indexes properly in Holistic, Split, and Database.</p>
              </div>
              <div className="space-y-6 p-5">
                <Step n={1} title="Uploaded by" hint="Saved in this browser for future uploads.">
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
                          <span className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-md text-[10px] font-bold text-white" style={{ background: c.color }}>
                            {idx + 1}
                          </span>
                          <span className="truncate">{c.label}</span>
                          {on ? <CheckCircle2 className="ml-auto h-3.5 w-3.5 shrink-0" style={{ color: c.color }} /> : null}
                        </button>
                      );
                    })}
                  </div>
                </Step>

                <Step
                  n={3}
                  title="Parameter / data classification"
                  hint={isOther ? "Required for Base / Common Data. Select from your Master Data Dictionary." : "Select from your Master Data Dictionary (optional)."}
                >
                  <div
                    className={`rounded-xl border p-3 transition ${
                      isOther && !criterion
                        ? "border-amber-300 bg-amber-50/50"
                        : selectedEntry?.origin === "dss"
                          ? "border-rose-200 bg-rose-50/50"
                          : criterion
                            ? "border-sky-200 bg-sky-50/40"
                            : "border-slate-200 bg-slate-50/60"
                    }`}
                  >
                    {criterion === OTHER ? (
                      <div className="space-y-2">
                        <div className="flex items-center justify-between gap-2">
                          <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-800">
                            <BookOpen className="h-3.5 w-3.5 text-slate-500" />
                            Custom parameter name
                          </span>
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => setDictionaryOpen(true)}
                              className="text-[11px] font-semibold text-sky-700 hover:underline"
                            >
                              Browse Dictionary
                            </button>
                            <button
                              type="button"
                              onClick={() => { setCriterion(""); setOtherCriterion(""); }}
                              className="text-[11px] font-medium text-slate-500 hover:text-slate-800"
                            >
                              Clear
                            </button>
                          </div>
                        </div>
                        <input
                          value={otherCriterion}
                          onChange={(e) => setOtherCriterion(e.target.value)}
                          placeholder={isOther ? "e.g. Base boundary, Orthoimagery" : "Enter custom parameter name"}
                          list="other-types"
                          aria-label="Custom parameter"
                          className={`${INPUT} border-slate-200`}
                        />
                        <datalist id="other-types">
                          {otherTypes.map((t) => <option key={t} value={t} />)}
                        </datalist>
                      </div>
                    ) : selectedEntry ? (
                      <div className="space-y-2">
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            {selectedEntry.isSubParameter ? (
                              <p className="truncate text-[10px] font-semibold uppercase tracking-wide text-slate-500">
                                {selectedEntry.parentParameter}
                              </p>
                            ) : null}
                            <p className={`text-sm font-semibold ${selectedEntry.origin === "dss" ? "text-rose-900" : "text-slate-900"}`}>
                              {selectedEntry.cleanName}
                            </p>
                          </div>
                          <button
                            type="button"
                            onClick={() => { setCriterion(""); setOtherCriterion(""); }}
                            aria-label="Clear selected parameter"
                            className="shrink-0 rounded-md p-1 text-slate-400 hover:bg-white hover:text-slate-700"
                          >
                            <X className="h-3.5 w-3.5" />
                          </button>
                        </div>

                        <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                          <span
                            className={`rounded-md px-1.5 py-0.5 font-semibold ring-1 ring-inset ${
                              selectedEntry.origin === "dss"
                                ? "bg-rose-100 text-rose-800 ring-rose-300"
                                : "bg-white text-slate-700 ring-slate-200"
                            }`}
                          >
                            {selectedEntry.origin === "dss" ? "SLCR DSS Calculated" : "Collected / External"}
                          </span>
                          <span className="rounded-md bg-white px-1.5 py-0.5 font-medium text-slate-700 ring-1 ring-inset ring-slate-200">
                            {selectedEntry.dataType}
                          </span>
                          <span className="rounded-md bg-white px-1.5 py-0.5 text-slate-600 ring-1 ring-inset ring-slate-200">
                            {selectedEntry.source}
                          </span>
                        </div>

                        {selectedEntry.remark ? (
                          <p className="text-[11px] leading-relaxed text-slate-600">{selectedEntry.remark}</p>
                        ) : null}

                        <div className="flex flex-wrap items-center gap-2 pt-0.5">
                          <button
                            type="button"
                            onClick={() => setDictionaryOpen(true)}
                            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 shadow-sm transition hover:border-sky-400 hover:text-sky-800"
                          >
                            <BookOpen className="h-3.5 w-3.5 text-sky-600" /> Change from Dictionary
                          </button>
                          <button
                            type="button"
                            onClick={() => setCriterion(OTHER)}
                            className="text-xs font-medium text-slate-500 hover:text-slate-800 hover:underline"
                          >
                            Use custom…
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="min-w-0">
                          <p className="text-xs font-medium text-slate-700">
                            {isOther ? "Choose a Base / Common parameter" : "No parameter selected"}
                          </p>
                          <p className="text-[11px] text-slate-500">
                            Pick from {ALL_DICTIONARY_ENTRIES.filter((e) => e.pillarKey === category).length} dictionary entries in this pillar.
                          </p>
                        </div>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => setDictionaryOpen(true)}
                            className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white shadow-sm transition hover:bg-slate-800"
                          >
                            <BookOpen className="h-3.5 w-3.5" /> Browse Data Dictionary
                          </button>
                          <button
                            type="button"
                            onClick={() => setCriterion(OTHER)}
                            className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50"
                          >
                            Custom
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                </Step>

                <Step n={4} title="Title & notes" hint="Shown in the Repository table and Database viewer.">
                  <label className="block">
                    <span className="mb-1 block text-xs font-medium text-slate-600">
                      Title <span className="text-red-600">*</span>
                    </span>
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
                    <span className="mb-1 block text-xs font-medium text-slate-600">
                      Description <span className="font-normal text-slate-400">(optional · saved as .txt)</span>
                    </span>
                    <textarea
                      rows={3}
                      value={description}
                      onChange={(e) => setDescription(e.target.value)}
                      placeholder="Add notes, data source details, or methodology"
                      aria-label="Description"
                      className={`${INPUT} resize-y border-slate-200`}
                    />
                  </label>
                  {hasCsv ? (
                    <label className="mt-3 block">
                      <span className="mb-1 block text-xs font-medium text-slate-600">
                        CSV zone column <span className="font-normal text-slate-400">(optional)</span>
                      </span>
                      <input
                        value={joinField}
                        onChange={(e) => setJoinField(e.target.value)}
                        placeholder="Auto-detected if empty"
                        className={`${INPUT} border-slate-200`}
                      />
                    </label>
                  ) : null}
                </Step>
              </div>
            </section>

            {/* Right Column: Multi-Format Dropzone & Upload Queue */}
            <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm lg:sticky lg:top-4">
              <div className="border-b border-slate-100 bg-slate-50/70 px-5 py-4">
                <h2 className="font-semibold text-slate-900">Files &amp; Upload Queue</h2>
                <p className="text-xs text-slate-500">Up to 1 GB per file. Drop individual files, archives, or a complete shapefile folder.</p>
              </div>

              <div className="space-y-4 p-5">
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
                  className={`group flex cursor-pointer flex-col items-center justify-center rounded-2xl border-2 border-dashed px-6 py-10 text-center outline-none transition focus-visible:ring-4 focus-visible:ring-sky-500/20 ${
                    dragging
                      ? "scale-[1.01] border-sky-500 bg-sky-50"
                      : "border-slate-200 bg-slate-50/60 hover:border-sky-400 hover:bg-sky-50/35"
                  }`}
                >
                  <span
                    className={`mb-3 inline-flex h-14 w-14 items-center justify-center rounded-2xl shadow-sm ring-1 ring-slate-200 transition ${
                      dragging ? "bg-sky-600 text-white" : "bg-white text-sky-600 group-hover:-translate-y-0.5"
                    }`}
                  >
                    <CloudUpload className="h-7 w-7" />
                  </span>
                  <p className="text-sm font-semibold text-slate-800">
                    {dragging ? "Release to add files to queue" : "Drag & drop files or shapefile folder here"}
                  </p>
                  <p className="mt-1 text-xs text-slate-500">
                    <span className="font-semibold text-sky-700 underline underline-offset-2">Browse files</span>
                    {" or "}
                    <button
                      type="button"
                      onClick={(e) => { e.stopPropagation(); folderInput.current?.click(); }}
                      className="font-semibold text-sky-700 underline underline-offset-2 hover:text-sky-900"
                    >
                      select shapefile folder
                    </button>
                  </p>

                  {/* Multi-icon Supported Formats Strip */}
                  <div className="mt-5 flex flex-wrap justify-center gap-1.5">
                    {SUPPORTED_FORMAT_CHIPS.map((f) => (
                      <FormatIconChip key={f.key} typeKey={f.key} short={f.short} label={f.label} />
                    ))}
                  </div>

                  <input
                    ref={fileInput}
                    type="file"
                    multiple
                    accept={UPLOAD_ACCEPT_ATTR}
                    className="hidden"
                    onChange={(e) => { if (e.target.files) addFiles(e.target.files); e.target.value = ""; }}
                  />
                  <input
                    ref={folderInput}
                    type="file"
                    multiple
                    {...({ webkitdirectory: "", directory: "" } as Record<string, string>)}
                    className="hidden"
                    onChange={(e) => { if (e.target.files) addFiles(e.target.files); e.target.value = ""; }}
                  />
                </div>

                {/* Queue List with Distinct File Type Icons */}
                {queue.length ? (
                  <div>
                    <div className="mb-2 flex items-center justify-between text-xs">
                      <span className="font-semibold text-slate-700">
                        Queue ({queue.length} item{queue.length === 1 ? "" : "s"})
                      </span>
                      {doneCount > 0 && !uploading ? (
                        <button
                          type="button"
                          onClick={() => setActiveTab("repository")}
                          className="font-semibold text-sky-700 hover:underline"
                        >
                          View in Repository →
                        </button>
                      ) : null}
                    </div>
                    <ul className="max-h-[320px] space-y-2 overflow-y-auto pr-0.5">
                      {queue.map((q) => {
                        const isFolder = q.files.length > 1;
                        return (
                          <li
                            key={q.key}
                            className={`rounded-xl border p-3 text-xs transition ${
                              q.state === "error"
                                ? "border-red-200 bg-red-50/40"
                                : q.state === "duplicate"
                                  ? "border-amber-200 bg-amber-50/40"
                                  : q.state === "done"
                                    ? "border-emerald-200 bg-emerald-50/40"
                                    : "border-slate-200 bg-white"
                            }`}
                          >
                            <div className="flex items-center gap-3">
                              <FileTypeIcon filename={q.name} isFolder={isFolder} size="md" />
                              <div className="min-w-0 flex-1">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <p className="truncate font-semibold text-slate-900" title={q.name}>
                                    {q.name}
                                  </p>
                                  <FileTypeBadge filename={q.name} isFolder={isFolder} />
                                </div>
                                <p className="mt-0.5 text-[11px] text-slate-500">
                                  {formatBytes(q.size)}
                                  {q.kindNote ? ` · ${q.kindNote}` : ""}
                                  {q.state === "uploading"
                                    ? ` · Uploading ${Math.round(q.progress * 100)}%` +
                                      (q.chunkLabel ? ` (${q.chunkLabel})` : "") +
                                      (q.speedBps && q.speedBps > 0 ? ` · ${formatBytes(q.speedBps)}/s` : "") +
                                      (q.etaSeconds && q.etaSeconds > 0 ? ` · ${formatEta(q.etaSeconds)}` : "")
                                    : q.state === "waiting"
                                      ? " · Ready to upload"
                                      : ""}
                                </p>
                              </div>
                              <div className="flex items-center gap-1.5">
                                {q.state === "uploading" ? <Loader2 className="h-4 w-4 animate-spin text-sky-600" /> : null}
                                {q.state === "done" ? <CheckCircle2 className="h-4 w-4 text-emerald-600" /> : null}
                                {q.state === "error" ? <XCircle className="h-4 w-4 text-red-600" /> : null}
                                {q.state === "duplicate" ? <AlertTriangle className="h-4 w-4 text-amber-600" /> : null}
                                {q.state === "waiting" || q.state === "error" ? (
                                  <button
                                    type="button"
                                    aria-label={`Remove ${q.name}`}
                                    onClick={() => setQueue((prev) => prev.filter((p) => p.key !== q.key))}
                                    className="rounded-md p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                                  >
                                    <X className="h-3.5 w-3.5" />
                                  </button>
                                ) : null}
                              </div>
                            </div>
                            {q.state === "uploading" || q.state === "done" ? (
                              <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-slate-100">
                                <div
                                  className={`h-full rounded-full transition-all ${
                                    q.state === "done" ? "bg-emerald-500" : "bg-gradient-to-r from-sky-500 to-indigo-500"
                                  }`}
                                  style={{ width: `${Math.round(q.progress * 100)}%` }}
                                />
                              </div>
                            ) : null}
                            {q.message ? (
                              <p
                                className={`mt-1.5 text-[11px] font-medium ${
                                  q.state === "error"
                                    ? "text-red-700"
                                    : q.state === "duplicate"
                                      ? "text-amber-800"
                                      : "text-emerald-700"
                                }`}
                              >
                                {q.message}
                              </p>
                            ) : null}
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                ) : null}

                <details className="group rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs text-slate-600">
                  <summary className="flex cursor-pointer list-none items-center gap-1.5 font-semibold text-slate-700">
                    <Info className="h-3.5 w-3.5 text-sky-600" />
                    How each file format is handled
                    <ChevronDown className="ml-auto h-3.5 w-3.5 transition group-open:rotate-180" />
                  </summary>
                  <dl className="mt-2.5 space-y-1.5 border-t border-slate-200 pt-2.5">
                    {FORMAT_HELP.map(([k, v]) => (
                      <div key={k}>
                        <dt className="inline font-semibold text-slate-800">{k}: </dt>
                        <dd className="inline">{v}</dd>
                      </div>
                    ))}
                  </dl>
                </details>
              </div>

              <div className="border-t border-slate-100 bg-slate-50/70 px-5 py-4">
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={startUpload}
                    disabled={!canUpload}
                    className="flex flex-1 items-center justify-center gap-2 rounded-lg bg-slate-900 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-slate-800 disabled:cursor-not-allowed disabled:bg-slate-300"
                  >
                    {uploading ? <Loader2 className="h-4 w-4 animate-spin" /> : <CloudUpload className="h-4 w-4" />}
                    {uploading ? "Uploading in chunks…" : waitingCount > 1 ? `Upload ${waitingCount} items` : "Upload Dataset"}
                  </button>
                  {uploading ? (
                    <button
                      type="button"
                      onClick={cancelActiveUpload}
                      className="rounded-lg border border-red-200 bg-white px-3.5 py-2.5 text-sm font-semibold text-red-700 hover:bg-red-50"
                    >
                      Cancel
                    </button>
                  ) : null}
                  {queue.length && !uploading ? (
                    <button
                      type="button"
                      onClick={() => setQueue([])}
                      className="rounded-lg border border-slate-200 bg-white px-3.5 py-2.5 text-sm font-medium text-slate-600 hover:bg-slate-50"
                    >
                      Clear
                    </button>
                  ) : null}
                </div>
                {blocker && !uploading ? (
                  <p className="mt-2 flex items-center gap-1.5 text-[11px] font-medium text-slate-500">
                    <Info className="h-3.5 w-3.5 text-amber-500" /> {blocker}
                  </p>
                ) : null}
              </div>
            </section>
          </div>
        )}
      </div>

      {/* Record Details Drawer */}
      {activeSelected ? (
        <DatasetDetailsDrawer
          entry={activeSelected}
          canDelete={canDeleteDataset(user, activeSelected.dataset)}
          onClose={() => setSelected(null)}
          onDownload={(ds) => void downloadDataset(ds)}
          onRetry={(ds) => void retry(ds)}
          onDelete={(ds) => void remove(ds)}
        />
      ) : null}

      {/* Master Data Dictionary Picker Modal */}
      {dictionaryOpen ? (
        <DataDictionaryPickerModal
          category={category}
          selectedValue={criterion}
          datasets={datasets}
          onSelect={handleSelectDictionaryEntry}
          onSelectCustom={() => {
            setCriterion(OTHER);
            setDictionaryOpen(false);
          }}
          onClose={() => setDictionaryOpen(false)}
        />
      ) : null}
    </div>
  );
}
