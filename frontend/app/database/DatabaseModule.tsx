"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import "leaflet/dist/leaflet.css";
import type L from "leaflet";
import {
  BookOpen, ChevronDown, ChevronRight, ChevronsDownUp, ChevronsUpDown, Combine, Database, Eye, EyeOff,
  FileDown, FileText, Grid2x2, Loader2, Locate, Map as MapIcon, Maximize2, RefreshCw, Scissors, Search,
  SquareDashed, Table2, X,
} from "lucide-react";
import MapShell from "../shared/map/MapShell";
import type { DrawMode, DrawnShape } from "../shared/map/DrawLayer";
import type { ViewStatus } from "../shared/map/DatasetLayer";
import { exportMapPdf } from "../shared/map/exportMapPdf";
import { RowsDialog, useDatasets } from "../shared/components/DatasetCatalog";
import { DATASET_CATEGORIES } from "../shared/config";
import type { DataOrigin } from "../shared/data-dictionary";
import { useLocationSelection } from "../shared/hooks/useLocationSelection";
import { withDrawnArea } from "../shared/drawnArea";
import { datasetService, GeoserverLayer } from "../shared/services/datasetService";
import type { BasemapType } from "../shared/types";
import { canMap, DbItem, fromDataset, fromLayer, groupItems, KIND_LABEL } from "./items";
import { ItemLayer, ZonesLayer } from "./components/MapLayers";
import DocumentViewer from "./components/DocumentViewer";
import DownloadMenu from "./components/DownloadMenu";
import ClassificationDirectory from "./components/ClassificationDirectory";

type PortalTab = "explorer" | "dictionary";
type ClipMode = "none" | "zones" | "polygon" | "both";
type SourceFilter = "all" | "upload" | "geoserver";

const CLIP_MODES: { key: ClipMode; label: string; hint: string; Icon: typeof Grid2x2 }[] = [
  { key: "none", label: "Full extent", hint: "Layers are shown in full", Icon: Maximize2 },
  { key: "zones", label: "Clip to zones", hint: "Pick one or more zones", Icon: Grid2x2 },
  { key: "polygon", label: "Clip to drawn area", hint: "Draw a polygon or rectangle", Icon: SquareDashed },
  { key: "both", label: "Zones ∩ drawn area", hint: "The part of the zones inside your drawing", Icon: Combine },
];

/** Crisp rectangular toolbar icon button with a hover tooltip on the right. */
function RailButton({ label, hint, active, disabled, onClick, children }: {
  label: string; hint?: string; active?: boolean; disabled?: boolean; onClick: () => void; children: React.ReactNode;
}) {
  return (
    <div className="group relative">
      <button type="button" aria-label={label} aria-pressed={active} disabled={disabled} onClick={onClick}
        className={`flex h-9 w-9 items-center justify-center disabled:cursor-not-allowed disabled:opacity-35 ${
          active ? "bg-sky-800 text-white" : "text-slate-600 hover:bg-slate-100 hover:text-slate-900"
        }`}>
        {children}
      </button>
      <span role="tooltip" className="pointer-events-none absolute left-full top-1/2 z-10 ml-2 hidden -translate-y-1/2 whitespace-nowrap rounded border border-slate-700 bg-slate-900 px-2 py-1 text-[11px] font-medium text-white shadow-md group-hover:block">
        {label}{hint ? <span className="block font-normal text-slate-300">{hint}</span> : null}
      </span>
    </div>
  );
}

// same zone-name lookup as the Split module, so the names match what the backend clips by
const zoneName = (feature: any): string => {
  const p = feature?.properties || {};
  return String(p.id_ ?? p.ID_ ?? p.zone ?? p.Zone ?? p.ZONE ?? p.area_name ?? p.Area ?? p.NAME ?? "").trim().toUpperCase();
};

function KindBadge({ kind }: { kind: DbItem["kind"] }) {
  const tone = {
    raster: "border-amber-200 bg-amber-50 text-amber-800",
    vector: "border-sky-200 bg-sky-50 text-sky-800",
    table: "border-violet-200 bg-violet-50 text-violet-800",
    file: "border-slate-200 bg-slate-100 text-slate-700",
  }[kind];
  return <span className={`rounded border px-1.5 py-0.5 text-[10px] font-semibold uppercase ${tone}`}>{KIND_LABEL[kind]}</span>;
}

function OriginBadge({ origin }: { origin: DataOrigin }) {
  return origin === "dss" ? (
    <span className="rounded border border-rose-200 bg-rose-50 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-rose-800">
      SLCR DSS
    </span>
  ) : (
    <span className="rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-[10px] font-medium text-slate-600">
      External
    </span>
  );
}

export default function DatabaseModule() {
  const { datasets, error: dsError, loading: dsLoading, reload } = useDatasets();
  const [layers, setLayers] = useState<GeoserverLayer[]>([]);
  const [gsError, setGsError] = useState("");
  const [gsLoading, setGsLoading] = useState(true);
  const { areaGeojson } = useLocationSelection();

  const [tab, setTab] = useState<PortalTab>("explorer");
  const [search, setSearch] = useState("");
  const [pillar, setPillar] = useState<string>("all");
  const [originFilter, setOriginFilter] = useState<"all" | DataOrigin>("all");
  const [source, setSource] = useState<SourceFilter>("all");
  const [kind, setKind] = useState<DbItem["kind"] | "all">("all");
  const [visible, setVisible] = useState<string[]>([]);
  const [statuses, setStatuses] = useState<Record<string, ViewStatus>>({});
  const [docFor, setDocFor] = useState<DbItem | null>(null);
  const [rowsFor, setRowsFor] = useState<DbItem | null>(null);

  const [clipMode, setClipMode] = useState<ClipMode>("none");
  const [selectedZones, setSelectedZones] = useState<string[]>([]);
  const [drawnShape, setDrawnShape] = useState<DrawnShape | null>(null);
  const [drawMode, setDrawMode] = useState<DrawMode>(null);
  const [basemap, setBasemap] = useState<BasemapType>("terrain");

  const mapRef = useRef<L.Map | null>(null);
  const mapElRef = useRef<HTMLDivElement | null>(null);
  const [pdfTitle, setPdfTitle] = useState("");
  const [pdfBusy, setPdfBusy] = useState(false);
  const [pdfOpen, setPdfOpen] = useState(false);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());

  const loadLayers = useCallback((refresh = false) => {
    setGsLoading(true);
    datasetService
      .geoserverLayers(refresh)
      .then((l) => { setLayers(l); setGsError(""); })
      .catch((e) => setGsError(e.message))
      .finally(() => setGsLoading(false));
  }, []);
  useEffect(() => loadLayers(), [loadLayers]);

  const items = useMemo<DbItem[]>(
    () => [
      ...datasets.filter((d) => d.status === "ready").map(fromDataset),
      ...layers.map(fromLayer),
    ],
    [datasets, layers],
  );
  const byKey = useMemo(() => new Map(items.map((i) => [i.key, i])), [items]);

  const shown = useMemo(() => {
    const q = search.trim().toLowerCase();
    return items.filter(
      (i) =>
        (pillar === "all" || i.pillarKey === pillar) &&
        (originFilter === "all" || i.origin === originFilter) &&
        (source === "all" || i.source === source) &&
        (kind === "all" || i.kind === kind) &&
        (!q || `${i.title} ${i.meta} ${i.group} ${i.criterion || ""} ${i.sourceLabel} ${i.remark}`.toLowerCase().includes(q)),
    );
  }, [items, search, pillar, originFilter, source, kind]);

  const groups = useMemo(() => groupItems(shown), [shown]);
  const groupId = (g: { source: string; name: string }) => `${g.source}|${g.name}`;
  const toggleGroup = (id: string) =>
    setExpanded((prev) => { const n = new Set(prev); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const isCollapsed = (id: string) => !search.trim() && pillar === "all" && !expanded.has(id);
  const allCollapsed = groups.every((g) => isCollapsed(groupId(g)));

  const zones = useMemo(
    () => Array.from(new Set((areaGeojson?.features ?? []).map(zoneName).filter(Boolean))).sort(),
    [areaGeojson],
  );

  // ---- clip area ----
  const useZones = clipMode === "zones" || clipMode === "both";
  const usePolygon = clipMode === "polygon" || clipMode === "both";
  const clipZones = useMemo(() => {
    const z = useZones ? selectedZones : [];
    const shape = usePolygon ? drawnShape : null;
    if (clipMode === "both" && (!z.length || !shape)) return [];
    return withDrawnArea(z, shape);
  }, [useZones, usePolygon, selectedZones, drawnShape, clipMode]);
  const clipActive = clipZones.length > 0;
  const clipLabel = !clipActive
    ? "No clip (full extent)"
    : clipMode === "both"
      ? `Zones ${selectedZones.join(", ")} ∩ drawn polygon`
      : clipMode === "polygon"
        ? "Drawn polygon"
        : `Zone${selectedZones.length > 1 ? "s" : ""} ${selectedZones.join(", ")}`;
  const clipMissing =
    clipMode === "zones" && !selectedZones.length
      ? "Pick one or more zones (chips below or click on the map)"
      : clipMode === "polygon" && !drawnShape
        ? "Draw a polygon or rectangle with the tools on the right of the map"
        : clipMode === "both" && (!selectedZones.length || !drawnShape)
          ? `Still needed: ${[!selectedZones.length && "zones", !drawnShape && "a drawn polygon"].filter(Boolean).join(" and ")}`
          : "";

  const onShape = useCallback((shape: DrawnShape | null) => {
    setDrawnShape(shape);
    if (shape) setClipMode((m) => (m === "none" ? "polygon" : m === "zones" ? "both" : m));
  }, []);

  const toggleZone = useCallback((z: string) => {
    setSelectedZones((prev) => (prev.includes(z) ? prev.filter((x) => x !== z) : [...prev, z]));
  }, []);

  // ---- map helpers ----
  const zoomTo = (item: DbItem) => {
    const map = mapRef.current;
    if (!map || !item.bbox) return;
    const [w, s, e, n] = item.bbox;
    map.fitBounds([[s, w], [n, e]], { padding: [30, 30], maxZoom: 15 });
  };

  const toggleVisible = (item: DbItem) => {
    if (visible.includes(item.key)) {
      setVisible((v) => v.filter((k) => k !== item.key));
      return;
    }
    if (!visible.length) zoomTo(item);
    setVisible((v) => [...v, item.key]);
  };

  const open = (item: DbItem) => {
    if (item.kind === "file") setDocFor(item);
    else if (item.kind === "table") setRowsFor(item);
    else {
      if (!visible.includes(item.key)) setVisible((v) => [...v, item.key]);
      zoomTo(item);
    }
  };

  const handleViewFromDirectory = (item: DbItem) => {
    setTab("explorer");
    if (!visible.includes(item.key)) setVisible((v) => [...v, item.key]);
    setTimeout(() => zoomTo(item), 80);
  };

  const setStatus = useCallback((key: string, s: ViewStatus) => {
    setStatuses((prev) => (JSON.stringify(prev[key]) === JSON.stringify(s) ? prev : { ...prev, [key]: s }));
  }, []);
  const statusSetters = useRef(new Map<string, (s: ViewStatus) => void>());
  const statusFor = (key: string) => {
    let fn = statusSetters.current.get(key);
    if (!fn) {
      fn = (s: ViewStatus) => setStatus(key, s);
      statusSetters.current.set(key, fn);
    }
    return fn;
  };

  const visibleItems = visible.map((k) => byKey.get(k)).filter(Boolean) as DbItem[];

  const exportPdf = async () => {
    if (!mapElRef.current) return;
    setPdfBusy(true);
    try {
      await exportMapPdf({
        element: mapElRef.current,
        map: mapRef.current,
        title: pdfTitle.trim() || (visibleItems.length === 1 ? visibleItems[0].title : "Database map"),
        legend: [
          ...visibleItems.map((i) => ({
            label: i.title,
            color: clipActive ? "#c2410c" : i.color,
            detail: `${KIND_LABEL[i.kind]} · ${i.source === "upload" ? `${i.group}${i.dataset?.uploader_name ? ` · ${i.dataset.uploader_name}` : ""}` : i.meta}`,
          })),
          ...(clipActive ? [{ label: "Clip boundary", color: "#1d4ed8" }] : []),
        ],
        clipLabel,
      });
      setPdfOpen(false);
    } catch (e) {
      alert(e instanceof Error ? `Could not export the map: ${e.message}` : "Could not export the map");
    } finally {
      setPdfBusy(false);
    }
  };

  const [mapReady, setMapReady] = useState(false);
  const onReady = useCallback((map: L.Map, el: HTMLDivElement) => {
    mapRef.current = map;
    mapElRef.current = el;
    setMapReady(true);
  }, []);

  const fitted = useRef(false);
  useEffect(() => {
    const map = mapRef.current;
    if (!mapReady || !map || fitted.current || !areaGeojson?.features?.length) return;
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    const walk = (c: any) => {
      if (typeof c[0] === "number") {
        minX = Math.min(minX, c[0]); maxX = Math.max(maxX, c[0]);
        minY = Math.min(minY, c[1]); maxY = Math.max(maxY, c[1]);
      } else c.forEach(walk);
    };
    areaGeojson.features.forEach((f: any) => f.geometry && walk(f.geometry.coordinates));
    if (!Number.isFinite(minX)) return;
    fitted.current = true;
    map.fitBounds([[minY, minX], [maxY, maxX]], { padding: [40, 40] });
  }, [mapReady, areaGeojson]);

  const counts = {
    all: items.length,
    upload: items.filter((i) => i.source === "upload").length,
    geoserver: items.filter((i) => i.source === "geoserver").length,
  };

  return (
    <div className="flex h-[calc(100vh-96px)] min-h-[620px] flex-col bg-slate-50">
      {/* ───────── Institutional Top Portal Bar (IndiaWRIS-style) ───────── */}
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-700 bg-slate-900 px-4 py-2 text-white">
        <div className="flex items-center gap-3">
          <div className="flex h-8 w-8 items-center justify-center rounded border border-sky-700 bg-sky-800">
            <Database className="h-4 w-4 text-white" />
          </div>
          <div>
            <h1 className="text-sm font-bold tracking-wide text-white">
              SRMT–DSS Data Repository &amp; Classification Portal
            </h1>
            <p className="text-[11px] text-slate-300">
              Small Rivers Management Tool (SLCR, IIT BHU) · {items.length} active datasets across 7 classification pillars
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <nav className="flex overflow-hidden rounded border border-slate-700 bg-slate-800" aria-label="Database view mode">
            <button
              type="button"
              onClick={() => setTab("explorer")}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold ${
                tab === "explorer" ? "bg-sky-700 text-white" : "text-slate-300 hover:bg-slate-700 hover:text-white"
              }`}
            >
              <MapIcon className="h-3.5 w-3.5" />
              GIS Explorer &amp; Download
            </button>
            <button
              type="button"
              onClick={() => setTab("dictionary")}
              className={`inline-flex items-center gap-1.5 border-l border-slate-700 px-3 py-1.5 text-xs font-semibold ${
                tab === "dictionary" ? "bg-sky-700 text-white" : "text-slate-300 hover:bg-slate-700 hover:text-white"
              }`}
            >
              <BookOpen className="h-3.5 w-3.5" />
              Master Data Classification (1–7)
            </button>
          </nav>

          <button
            type="button"
            title="Refresh datasets and GeoServer catalog"
            onClick={() => { reload(true); loadLayers(true); }}
            className="inline-flex items-center gap-1.5 rounded border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${dsLoading || gsLoading ? "animate-spin" : ""}`} />
            Refresh
          </button>
        </div>
      </header>

      {/* ───────── Main Content Area ───────── */}
      {tab === "dictionary" ? (
        <div className="min-h-0 flex-1 overflow-hidden">
          <ClassificationDirectory
            items={items}
            clipArea={clipActive ? { selectedZones: clipZones } : null}
            clipLabel={clipLabel}
            onViewOnMap={handleViewFromDirectory}
            onOpenRows={(i) => setRowsFor(i)}
            onOpenDoc={(i) => setDocFor(i)}
          />
        </div>
      ) : (
        <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
          {/* ───────── Classification & Dataset Sidebar ───────── */}
          <aside className="flex max-h-[50vh] w-full shrink-0 flex-col border-b border-slate-300 bg-white lg:max-h-none lg:w-[430px] lg:border-b-0 lg:border-r">
            <div className="space-y-2 border-b border-slate-200 bg-slate-50/70 p-3">
              {/* Search */}
              <label className="flex items-center gap-2 rounded border border-slate-300 bg-white px-2.5 py-1.5">
                <Search className="h-4 w-4 text-slate-400" />
                <input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search dataset, parameter, source…"
                  className="w-full bg-transparent text-xs text-slate-800 outline-none"
                />
                {search ? (
                  <button type="button" onClick={() => setSearch("")} className="text-slate-400 hover:text-slate-600">
                    <X className="h-3.5 w-3.5" />
                  </button>
                ) : null}
              </label>

              {/* Pillar & Origin Dropdowns */}
              <div className="grid grid-cols-2 gap-1.5">
                <select
                  aria-label="Filter by Pillar"
                  value={pillar}
                  onChange={(e) => setPillar(e.target.value)}
                  className="rounded border border-slate-300 bg-white px-2 py-1 text-xs font-medium text-slate-700"
                >
                  <option value="all">All Pillars (1–7)</option>
                  {DATASET_CATEGORIES.map((c, idx) => (
                    <option key={c.key} value={c.key}>
                      {idx + 1}. {c.label}
                    </option>
                  ))}
                  <option value="geoserver">GeoServer Layers</option>
                </select>

                <select
                  aria-label="Filter by Origin"
                  value={originFilter}
                  onChange={(e) => setOriginFilter(e.target.value as "all" | DataOrigin)}
                  className="rounded border border-slate-300 bg-white px-2 py-1 text-xs font-medium text-slate-700"
                >
                  <option value="all">Origin: All</option>
                  <option value="dss">SLCR DSS Calculated</option>
                  <option value="external">Collected / External</option>
                </select>
              </div>

              {/* Source & Kind Filters */}
              <div className="flex flex-wrap items-center justify-between gap-1.5">
                <div className="flex flex-wrap gap-1">
                  {([["all", "All"], ["upload", "Uploaded"], ["geoserver", "GeoServer"]] as const).map(([k, label]) => (
                    <button key={k} type="button" onClick={() => setSource(k)}
                      className={`rounded border px-2 py-0.5 text-[11px] font-semibold ${
                        source === k ? "border-slate-900 bg-slate-900 text-white" : "border-slate-300 bg-white text-slate-600 hover:bg-slate-100"
                      }`}>
                      {label} <span className="opacity-70">{counts[k]}</span>
                    </button>
                  ))}
                </div>
                <div className="flex flex-wrap gap-1">
                  {(["all", "raster", "vector", "table", "file"] as const).map((k) => (
                    <button key={k} type="button" onClick={() => setKind(k)}
                      className={`rounded border px-1.5 py-0.5 text-[11px] font-medium ${
                        kind === k ? "border-sky-700 bg-sky-50 text-sky-800" : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
                      }`}>
                      {k === "all" ? "Any" : KIND_LABEL[k]}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {/* Dataset List */}
            <div className="min-h-0 flex-1 overflow-y-auto p-3">
              {dsError ? <p className="mb-2 rounded border border-red-200 bg-red-50 p-2 text-xs text-red-700">Uploaded data: {dsError}</p> : null}
              {gsError ? <p className="mb-2 rounded border border-red-200 bg-red-50 p-2 text-xs text-red-700">Pre-existing layers: {gsError}</p> : null}
              {(dsLoading || gsLoading) && !items.length ? <p className="text-xs text-slate-500">Loading repository…</p> : null}
              {!shown.length && !(dsLoading || gsLoading) ? <p className="py-8 text-center text-xs text-slate-500">No datasets match the current filters.</p> : null}

              {groups.length ? (
                <div className="mb-2 flex items-center justify-between text-[11px] text-slate-500">
                  <span>{shown.length} dataset{shown.length === 1 ? "" : "s"} shown</span>
                  <button type="button" onClick={() => setExpanded(allCollapsed ? new Set(groups.map(groupId)) : new Set())}
                    className="inline-flex items-center gap-1 font-semibold text-slate-600 hover:text-slate-900">
                    {allCollapsed ? <ChevronsUpDown className="h-3.5 w-3.5" /> : <ChevronsDownUp className="h-3.5 w-3.5" />}
                    {allCollapsed ? "Expand all" : "Collapse all"}
                  </button>
                </div>
              ) : null}

              {groups.map((g, gi) => {
                const id = groupId(g);
                const list = g.items;
                const closed = isCollapsed(id);
                const firstOfSource = gi === 0 || groups[gi - 1].source !== g.source;
                return (
                  <section key={id} className="mb-2.5">
                    {firstOfSource ? (
                      <p className={`mb-1.5 flex items-center gap-2 text-[10px] font-bold uppercase tracking-wider text-slate-500 ${gi ? "mt-4" : ""}`}>
                        {g.source === "upload" ? "Classified Datasets (Pillars 1–7)" : "GeoServer Spatial Layers"}
                        <span className="h-px flex-1 bg-slate-200" />
                      </p>
                    ) : null}
                    <button type="button" onClick={() => toggleGroup(id)} aria-expanded={!closed}
                      className="mb-1 flex w-full items-center gap-2 rounded border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-left hover:bg-slate-100">
                      <span className="h-3.5 w-1 shrink-0 rounded-sm" style={{ background: g.color }} />
                      <span className="truncate text-xs font-bold text-slate-800">{g.name}</span>
                      <span className="rounded border border-slate-200 bg-white px-1.5 text-[10px] font-semibold text-slate-600">{list.length}</span>
                      {closed ? <ChevronRight className="ml-auto h-3.5 w-3.5 shrink-0 text-slate-500" /> : <ChevronDown className="ml-auto h-3.5 w-3.5 shrink-0 text-slate-500" />}
                    </button>

                    {closed ? null : (
                      <ul className="space-y-1.5 pl-1">
                        {list.map((item) => {
                          const on = visible.includes(item.key);
                          const st = on ? statuses[item.key] : undefined;
                          const isDss = item.origin === "dss";
                          return (
                            <li
                              key={item.key}
                              className={`rounded border p-2 ${
                                on
                                  ? "border-sky-600 bg-sky-50/40"
                                  : isDss
                                    ? "border-rose-200 bg-rose-50/30"
                                    : "border-slate-200 bg-white"
                              }`}
                            >
                              <div className="flex items-start justify-between gap-2">
                                <button type="button" onClick={() => open(item)} className="min-w-0 flex-1 text-left" title={canMap(item) ? "Show on map" : "Open"}>
                                  <div className="flex flex-wrap items-center gap-1.5">
                                    <span className="truncate text-xs font-semibold text-slate-900">{item.title}</span>
                                    <KindBadge kind={item.kind} />
                                    <OriginBadge origin={item.origin} />
                                  </div>
                                  <span className="mt-0.5 block truncate text-[11px] text-slate-500" title={item.meta}>{item.meta}</span>
                                </button>

                                <div className="flex shrink-0 items-center gap-1">
                                  {canMap(item) ? (
                                    <>
                                      <button type="button" title={on ? "Hide from map" : "Show on map"} onClick={() => toggleVisible(item)}
                                        className={`rounded border p-1 ${on ? "border-sky-700 bg-sky-700 text-white" : "border-slate-200 bg-white text-slate-600 hover:bg-slate-100"}`}>
                                        {st?.loading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : on ? <Eye className="h-3.5 w-3.5" /> : <EyeOff className="h-3.5 w-3.5" />}
                                      </button>
                                      {item.bbox ? (
                                        <button type="button" title="Zoom to layer" onClick={() => zoomTo(item)} className="rounded border border-slate-200 bg-white p-1 text-slate-600 hover:bg-slate-100">
                                          <Locate className="h-3.5 w-3.5" />
                                        </button>
                                      ) : null}
                                    </>
                                  ) : null}
                                  {item.kind === "table" || (item.kind === "vector" && item.dataset) ? (
                                    <button type="button" title="View attribute table" onClick={() => setRowsFor(item)} className="rounded border border-slate-200 bg-white p-1 text-slate-600 hover:bg-slate-100">
                                      <Table2 className="h-3.5 w-3.5" />
                                    </button>
                                  ) : null}
                                  {item.kind === "file" ? (
                                    <button type="button" title="Open document" onClick={() => setDocFor(item)} className="rounded border border-slate-200 bg-white p-1 text-slate-600 hover:bg-slate-100">
                                      <FileText className="h-3.5 w-3.5" />
                                    </button>
                                  ) : null}
                                  <DownloadMenu item={item} clipArea={clipActive ? { selectedZones: clipZones } : null} clipLabel={clipLabel} />
                                </div>
                              </div>

                              {on && clipActive ? (
                                <p className="mt-1 flex items-center gap-1 text-[11px] text-orange-800">
                                  <Scissors className="h-3 w-3" /> Clipped to {clipLabel.charAt(0).toLowerCase() + clipLabel.slice(1)}
                                  {st?.count != null ? ` · ${st.count.toLocaleString()} features` : ""}
                                </p>
                              ) : null}
                              {st?.error ? <p className="mt-1 text-[11px] text-red-700">{st.error}</p> : null}
                            </li>
                          );
                        })}
                      </ul>
                    )}
                  </section>
                );
              })}
            </div>
          </aside>

          {/* ───────── GIS Map Viewer ───────── */}
          <div className="relative min-h-[420px] min-w-0 flex-1 overflow-hidden">
            <MapShell
              basemap={basemap}
              onBasemapChange={setBasemap}
              homeExtent={areaGeojson as any}
              drawnShape={drawnShape}
              onDrawnShapeChange={onShape}
              drawMode={drawMode}
              onDrawModeChange={setDrawMode}
              onReady={onReady}
              tools={["basemap", "home", "fullscreen", "draw", "zoom", "coords", "scale"]}
            >
              <ZonesLayer
                areaGeojson={areaGeojson as any}
                selectedZones={useZones ? selectedZones : []}
                zoneName={zoneName}
                clickable={useZones && !drawMode}
                onZoneClick={toggleZone}
              />
              {visibleItems.map((item) => (
                <ItemLayer key={item.key} item={item} clipZones={clipZones} onStatus={statusFor(item.key)} />
              ))}
            </MapShell>

            {/* Clip & Export Controls */}
            <div data-export-ignore className="absolute left-3 top-3 z-[950] flex items-start gap-2">
              <div className="flex flex-col gap-2">
                <div className="flex flex-col divide-y divide-slate-200 overflow-hidden rounded border border-slate-300 bg-white shadow-sm" role="radiogroup" aria-label="Clip extent">
                  {CLIP_MODES.map(({ key, label, hint, Icon }) => (
                    <RailButton key={key} label={label} hint={hint} active={clipMode === key} onClick={() => setClipMode(key)}>
                      <Icon className="h-4 w-4" />
                    </RailButton>
                  ))}
                </div>
                <div className="flex flex-col divide-y divide-slate-200 overflow-hidden rounded border border-slate-300 bg-white shadow-sm">
                  <RailButton label="Export map as PDF" hint="A4 with legend, scale and north arrow" active={pdfOpen} onClick={() => setPdfOpen((o) => !o)}>
                    <FileDown className="h-4 w-4" />
                  </RailButton>
                  <RailButton label={`Hide all layers${visibleItems.length ? ` (${visibleItems.length})` : ""}`} disabled={!visibleItems.length} onClick={() => setVisible([])}>
                    <EyeOff className="h-4 w-4" />
                  </RailButton>
                </div>
              </div>

              {useZones || usePolygon || pdfOpen ? (
                <div className="w-[min(280px,calc(100vw-140px))] space-y-2">
                  {useZones || usePolygon ? (
                    <div className="overflow-hidden rounded border border-slate-300 bg-white shadow-md">
                      <div className="flex items-center gap-1.5 border-b border-slate-200 bg-slate-50 px-3 py-2">
                        <Scissors className="h-3.5 w-3.5 text-sky-800" />
                        <span className="text-[11px] font-bold uppercase tracking-wider text-slate-700">{CLIP_MODES.find((m) => m.key === clipMode)?.label}</span>
                        <button type="button" onClick={() => setClipMode("none")} title="Turn clipping off" className="ml-auto rounded p-0.5 text-slate-400 hover:bg-slate-200 hover:text-slate-700">
                          <X className="h-3.5 w-3.5" />
                        </button>
                      </div>
                      <div className="space-y-2 p-3">
                        {useZones ? (
                          <div>
                            <div className="mb-1 flex items-center justify-between text-[10px] text-slate-500">
                              <span>Zones {selectedZones.length ? `· ${selectedZones.length} selected` : "· click chips or the map"}</span>
                              <span className="space-x-2">
                                <button type="button" onClick={() => setSelectedZones(zones)} className="font-semibold text-sky-800 hover:underline">All</button>
                                <button type="button" onClick={() => setSelectedZones([])} className="font-semibold text-slate-500 hover:text-red-700 hover:underline">Clear</button>
                              </span>
                            </div>
                            <div className="flex max-h-24 flex-wrap gap-1 overflow-y-auto">
                              {zones.map((z) => (
                                <button key={z} type="button" onClick={() => toggleZone(z)}
                                  className={`min-w-[28px] rounded border px-1.5 py-0.5 text-[11px] font-semibold ${selectedZones.includes(z) ? "border-sky-800 bg-sky-800 text-white" : "border-slate-200 bg-white text-slate-600 hover:border-slate-300"}`}>
                                  {z}
                                </button>
                              ))}
                              {!zones.length ? <span className="text-[11px] text-slate-400">Loading zones…</span> : null}
                            </div>
                          </div>
                        ) : null}
                        {usePolygon ? (
                          <div className="flex items-center gap-1.5 text-[11px]">
                            <span className={`mr-auto ${drawnShape ? "font-medium text-emerald-700" : "text-slate-500"}`}>{drawnShape ? "Area drawn" : "No area drawn"}</span>
                            <button type="button" onClick={() => setDrawMode("polygon")} className="rounded border border-slate-300 px-2 py-0.5 font-semibold text-slate-700 hover:bg-slate-50">Polygon</button>
                            <button type="button" onClick={() => setDrawMode("rectangle")} className="rounded border border-slate-300 px-2 py-0.5 font-semibold text-slate-700 hover:bg-slate-50">Rectangle</button>
                            {drawnShape ? <button type="button" onClick={() => setDrawnShape(null)} title="Clear drawing" className="rounded p-0.5 text-slate-400 hover:text-red-600"><X className="h-3.5 w-3.5" /></button> : null}
                          </div>
                        ) : null}
                        {clipMissing ? <p className="rounded border border-amber-200 bg-amber-50 px-2 py-1 text-[11px] text-amber-800">{clipMissing}</p> : null}
                        {clipActive ? (
                          <p className="rounded border border-orange-200 bg-orange-50 px-2 py-1 text-[11px] text-orange-800">
                            Layers and downloads clipped to <strong>{clipLabel}</strong>
                          </p>
                        ) : null}
                      </div>
                    </div>
                  ) : null}

                  {pdfOpen ? (
                    <div className="overflow-hidden rounded border border-slate-300 bg-white shadow-md">
                      <div className="flex items-center gap-1.5 border-b border-slate-200 bg-slate-50 px-3 py-2">
                        <FileDown className="h-3.5 w-3.5 text-sky-800" />
                        <span className="text-[11px] font-bold uppercase tracking-wider text-slate-700">Export Map PDF</span>
                        <button type="button" onClick={() => setPdfOpen(false)} title="Close" className="ml-auto rounded p-0.5 text-slate-400 hover:bg-slate-200 hover:text-slate-700">
                          <X className="h-3.5 w-3.5" />
                        </button>
                      </div>
                      <div className="p-3">
                        <label className="block text-[11px] font-semibold text-slate-600">
                          Map title
                          <input value={pdfTitle} onChange={(e) => setPdfTitle(e.target.value)} placeholder={visibleItems.length === 1 ? visibleItems[0].title : "Database map"}
                            className="mt-1 w-full rounded border border-slate-300 bg-white px-2 py-1 text-xs font-normal text-slate-800" />
                        </label>
                        <p className="mt-1 text-[10px] text-slate-500">A4 landscape with legend, scale bar, north arrow and active clip area.</p>
                        <button type="button" onClick={exportPdf} disabled={pdfBusy}
                          className="mt-2 inline-flex w-full items-center justify-center gap-1.5 rounded bg-sky-800 py-1.5 text-xs font-semibold text-white hover:bg-sky-900 disabled:opacity-60">
                          {pdfBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <FileDown className="h-3.5 w-3.5" />} Download PDF
                        </button>
                      </div>
                    </div>
                  ) : null}
                </div>
              ) : null}
            </div>
          </div>
        </div>
      )}

      {docFor?.dataset ? <DocumentViewer dataset={docFor.dataset} onClose={() => setDocFor(null)} /> : null}
      {rowsFor?.dataset ? <RowsDialog dataset={rowsFor.dataset} onClose={() => setRowsFor(null)} /> : null}
    </div>
  );
}
