"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import "leaflet/dist/leaflet.css";
import type L from "leaflet";
import {
  Database, Eye, EyeOff, FileDown, FileText, Layers, Loader2, Locate, RefreshCw, Scissors, Search, Table2, X,
} from "lucide-react";
import MapShell from "../shared/map/MapShell";
import type { DrawMode, DrawnShape } from "../shared/map/DrawLayer";
import type { ViewStatus } from "../shared/map/DatasetLayer";
import { exportMapPdf } from "../shared/map/exportMapPdf";
import { RowsDialog, useDatasets } from "../shared/components/DatasetCatalog";
import { useLocationSelection } from "../shared/hooks/useLocationSelection";
import { withDrawnArea } from "../shared/drawnArea";
import { datasetService, GeoserverLayer } from "../shared/services/datasetService";
import type { BasemapType } from "../shared/types";
import { canMap, DbItem, fromDataset, fromLayer, KIND_LABEL } from "./items";
import { ItemLayer, ZonesLayer } from "./components/MapLayers";
import DocumentViewer from "./components/DocumentViewer";
import DownloadMenu from "./components/DownloadMenu";

type ClipMode = "none" | "zones" | "polygon" | "both";
type SourceFilter = "all" | "upload" | "geoserver";

const CLIP_MODES: { key: ClipMode; label: string; hint: string }[] = [
  { key: "none", label: "No clip", hint: "Layers are shown in full" },
  { key: "zones", label: "Zones", hint: "Clip to one or more zones" },
  { key: "polygon", label: "Polygon", hint: "Clip to a polygon / rectangle you draw" },
  { key: "both", label: "Zones ∩ polygon", hint: "Clip to the part of the zones inside your drawing" },
];

// same zone-name lookup as the Split module, so the names match what the backend clips by
const zoneName = (feature: any): string => {
  const p = feature?.properties || {};
  return String(p.id_ ?? p.ID_ ?? p.zone ?? p.Zone ?? p.ZONE ?? p.area_name ?? p.Area ?? p.NAME ?? "").trim().toUpperCase();
};

function KindBadge({ kind }: { kind: DbItem["kind"] }) {
  const tone = { raster: "bg-amber-50 text-amber-700", vector: "bg-sky-50 text-sky-700", table: "bg-violet-50 text-violet-700", file: "bg-slate-100 text-slate-600" }[kind];
  return <span className={`rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase ${tone}`}>{KIND_LABEL[kind]}</span>;
}

export default function DatabaseModule() {
  const { datasets, error: dsError, loading: dsLoading, reload } = useDatasets();
  const [layers, setLayers] = useState<GeoserverLayer[]>([]);
  const [gsError, setGsError] = useState("");
  const [gsLoading, setGsLoading] = useState(true);
  const { areaGeojson } = useLocationSelection();

  const [search, setSearch] = useState("");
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
        (source === "all" || i.source === source) &&
        (kind === "all" || i.kind === kind) &&
        (!q || `${i.title} ${i.meta} ${i.group}`.toLowerCase().includes(q)),
    );
  }, [items, search, source, kind]);

  const groups = useMemo(() => {
    const out = new Map<string, DbItem[]>();
    for (const i of shown) {
      const g = `${i.source === "upload" ? "Uploaded" : "Pre-existing"} · ${i.group}`;
      out.set(g, [...(out.get(g) ?? []), i]);
    }
    return [...out.entries()];
  }, [shown]);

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

  // drawing a shape switches the clip mode on so the drawing is used straight away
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
    if (!visible.length) zoomTo(item); // first layer: bring it into view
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

  // start on the study area rather than all of India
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
    <div className="flex h-[calc(100vh-96px)] min-h-[600px] flex-col bg-slate-50 lg:flex-row">
      {/* ───────── data list ───────── */}
      <aside className="flex max-h-[50vh] w-full shrink-0 flex-col border-b border-slate-200 bg-white lg:max-h-none lg:w-[400px] lg:border-b-0 lg:border-r">
        <div className="space-y-2 border-b border-slate-100 p-3">
          <div className="flex items-center gap-2">
            <Database className="h-5 w-5 text-sky-700" />
            <h1 className="text-lg font-bold text-slate-900">Database</h1>
            <span className="text-xs text-slate-400">{items.length} datasets</span>
            <button
              type="button"
              title="Refresh"
              onClick={() => { reload(true); loadLayers(true); }}
              className="ml-auto rounded p-1.5 text-slate-500 hover:bg-slate-100"
            >
              <RefreshCw className={`h-4 w-4 ${dsLoading || gsLoading ? "animate-spin" : ""}`} />
            </button>
          </div>
          <label className="flex items-center gap-2 rounded-lg border border-slate-300 px-2.5 py-1.5">
            <Search className="h-4 w-4 text-slate-400" />
            <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search by name, category, uploader…" className="w-full bg-transparent text-sm outline-none" />
            {search ? <button type="button" onClick={() => setSearch("")} className="text-slate-400 hover:text-slate-600"><X className="h-3.5 w-3.5" /></button> : null}
          </label>
          <div className="flex flex-wrap gap-1">
            {([["all", "All"], ["upload", "Uploaded"], ["geoserver", "Pre-existing"]] as const).map(([k, label]) => (
              <button key={k} type="button" onClick={() => setSource(k)}
                className={`rounded-full px-2.5 py-1 text-xs font-medium ${source === k ? "bg-slate-900 text-white" : "bg-slate-100 text-slate-600 hover:bg-slate-200"}`}>
                {label} <span className="opacity-60">{counts[k]}</span>
              </button>
            ))}
          </div>
          <div className="flex flex-wrap gap-1">
            {(["all", "raster", "vector", "table", "file"] as const).map((k) => (
              <button key={k} type="button" onClick={() => setKind(k)}
                className={`rounded-md border px-2 py-0.5 text-[11px] font-medium ${kind === k ? "border-sky-600 bg-sky-50 text-sky-800" : "border-slate-200 text-slate-500 hover:bg-slate-50"}`}>
                {k === "all" ? "Any type" : KIND_LABEL[k]}
              </button>
            ))}
          </div>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto p-3">
          {dsError ? <p className="mb-2 rounded bg-red-50 p-2 text-xs text-red-700">Uploaded data: {dsError}</p> : null}
          {gsError ? <p className="mb-2 rounded bg-red-50 p-2 text-xs text-red-700">Pre-existing layers: {gsError}</p> : null}
          {(dsLoading || gsLoading) && !items.length ? <p className="text-sm text-slate-500">Loading…</p> : null}
          {!shown.length && !(dsLoading || gsLoading) ? <p className="py-8 text-center text-sm text-slate-400">No data matches the filters.</p> : null}

          {groups.map(([group, list]) => (
            <section key={group} className="mb-4">
              <p className="mb-1.5 text-[11px] font-bold uppercase tracking-wide text-slate-400">{group} <span className="font-normal">({list.length})</span></p>
              <ul className="space-y-1.5">
                {list.map((item) => {
                  const on = visible.includes(item.key);
                  const st = on ? statuses[item.key] : undefined;
                  return (
                    <li key={item.key} className={`rounded-lg border p-2 transition ${on ? "border-emerald-300 bg-emerald-50/40" : "border-slate-200 bg-white"}`}>
                      <div className="flex items-start gap-2">
                        <span className="mt-1.5 h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: item.color }} />
                        <button type="button" onClick={() => open(item)} className="min-w-0 flex-1 text-left" title={canMap(item) ? "Show on the map" : "Open"}>
                          <span className="flex items-center gap-1.5">
                            <span className="truncate text-sm font-medium text-slate-800">{item.title}</span>
                            <KindBadge kind={item.kind} />
                          </span>
                          <span className="block truncate text-[11px] text-slate-500" title={item.meta}>{item.meta}</span>
                        </button>
                        <div className="flex shrink-0 items-center">
                          {canMap(item) ? (
                            <>
                              <button type="button" title={on ? "Hide from map" : "Show on map"} onClick={() => toggleVisible(item)}
                                className={`rounded p-1.5 ${on ? "text-emerald-700" : "text-slate-500 hover:bg-slate-100"}`}>
                                {st?.loading ? <Loader2 className="h-4 w-4 animate-spin" /> : on ? <Eye className="h-4 w-4" /> : <EyeOff className="h-4 w-4" />}
                              </button>
                              {item.bbox ? (
                                <button type="button" title="Zoom to layer" onClick={() => zoomTo(item)} className="rounded p-1.5 text-slate-500 hover:bg-slate-100">
                                  <Locate className="h-4 w-4" />
                                </button>
                              ) : null}
                            </>
                          ) : null}
                          {item.kind === "table" || (item.kind === "vector" && item.dataset) ? (
                            <button type="button" title="View table" onClick={() => setRowsFor(item)} className="rounded p-1.5 text-slate-500 hover:bg-slate-100">
                              <Table2 className="h-4 w-4" />
                            </button>
                          ) : null}
                          {item.kind === "file" ? (
                            <button type="button" title="Open document" onClick={() => setDocFor(item)} className="rounded p-1.5 text-slate-500 hover:bg-slate-100">
                              <FileText className="h-4 w-4" />
                            </button>
                          ) : null}
                          <DownloadMenu item={item} clipArea={clipActive ? { selectedZones: clipZones } : null} clipLabel={clipLabel} />
                        </div>
                      </div>
                      {on && clipActive ? (
                        <p className="mt-1 flex items-center gap-1 text-[11px] text-orange-700">
                          <Scissors className="h-3 w-3" /> Clipped to {clipLabel.charAt(0).toLowerCase() + clipLabel.slice(1)}
                          {st?.count != null ? ` · ${st.count.toLocaleString()} features` : ""}
                        </p>
                      ) : null}
                      {st?.error ? <p className="mt-1 text-[11px] text-red-600">{st.error}</p> : null}
                    </li>
                  );
                })}
              </ul>
            </section>
          ))}
        </div>
      </aside>

      {/* ───────── map viewer ───────── */}
      {/* min-w-0 / overflow-hidden: without them the flex item grows with Leaflet's SVG overlay, which resizes the map, in a loop */}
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

        {/* clip + export controls */}
        <div data-export-ignore className="absolute left-3 top-3 z-[950] w-[min(340px,calc(100%-80px))] space-y-2">
          <div className="rounded-xl bg-white/95 p-2.5 shadow-lg ring-1 ring-slate-200 backdrop-blur">
            <p className="mb-1.5 flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wide text-slate-500">
              <Scissors className="h-3.5 w-3.5" /> Clip
            </p>
            <div className="grid grid-cols-4 gap-1">
              {CLIP_MODES.map((m) => (
                <button key={m.key} type="button" title={m.hint} onClick={() => setClipMode(m.key)}
                  className={`rounded-md px-1 py-1.5 text-[11px] font-semibold leading-tight ${clipMode === m.key ? "bg-orange-600 text-white" : "bg-slate-100 text-slate-600 hover:bg-slate-200"}`}>
                  {m.label}
                </button>
              ))}
            </div>
            {useZones ? (
              <div className="mt-2">
                <div className="mb-1 flex items-center justify-between text-[10px] text-slate-500">
                  <span>Zones {selectedZones.length ? `(${selectedZones.length})` : ""}</span>
                  <span className="space-x-2">
                    <button type="button" onClick={() => setSelectedZones(zones)} className="font-semibold text-sky-700 hover:underline">All</button>
                    <button type="button" onClick={() => setSelectedZones([])} className="font-semibold text-red-600 hover:underline">Clear</button>
                  </span>
                </div>
                <div className="flex max-h-20 flex-wrap gap-1 overflow-y-auto">
                  {zones.map((z) => (
                    <button key={z} type="button" onClick={() => toggleZone(z)}
                      className={`min-w-[28px] rounded px-1.5 py-0.5 text-[11px] font-semibold ${selectedZones.includes(z) ? "bg-blue-600 text-white" : "bg-slate-100 text-slate-600 hover:bg-slate-200"}`}>
                      {z}
                    </button>
                  ))}
                  {!zones.length ? <span className="text-[11px] text-slate-400">Loading zones…</span> : null}
                </div>
              </div>
            ) : null}
            {usePolygon ? (
              <div className="mt-2 flex items-center gap-2 text-[11px]">
                <span className={drawnShape ? "text-emerald-700" : "text-slate-500"}>{drawnShape ? "✓ Polygon drawn" : "No polygon yet"}</span>
                <button type="button" onClick={() => setDrawMode("polygon")} className="rounded bg-slate-100 px-2 py-0.5 font-semibold text-slate-700 hover:bg-slate-200">Draw</button>
                <button type="button" onClick={() => setDrawMode("rectangle")} className="rounded bg-slate-100 px-2 py-0.5 font-semibold text-slate-700 hover:bg-slate-200">Rectangle</button>
                {drawnShape ? <button type="button" onClick={() => setDrawnShape(null)} className="font-semibold text-red-600 hover:underline">Clear</button> : null}
              </div>
            ) : null}
            {clipMissing ? <p className="mt-2 rounded bg-amber-50 px-2 py-1 text-[11px] text-amber-800">{clipMissing}</p> : null}
            {clipActive ? <p className="mt-2 text-[11px] text-orange-700">Visible layers and downloads use <strong>{clipLabel}</strong>.</p> : null}
          </div>

          <div className="flex gap-2">
            <button type="button" onClick={() => setPdfOpen((o) => !o)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-white/95 px-3 py-1.5 text-xs font-semibold text-slate-700 shadow ring-1 ring-slate-200 hover:bg-white">
              <FileDown className="h-4 w-4" /> Export map PDF
            </button>
            {visibleItems.length ? (
              <button type="button" onClick={() => setVisible([])}
                className="inline-flex items-center gap-1.5 rounded-lg bg-white/95 px-3 py-1.5 text-xs font-semibold text-slate-600 shadow ring-1 ring-slate-200 hover:bg-white">
                <Layers className="h-4 w-4" /> Hide all ({visibleItems.length})
              </button>
            ) : null}
          </div>
          {pdfOpen ? (
            <div className="rounded-xl bg-white p-2.5 shadow-lg ring-1 ring-slate-200">
              <label className="block text-[11px] font-semibold text-slate-500">
                Map title
                <input value={pdfTitle} onChange={(e) => setPdfTitle(e.target.value)} placeholder={visibleItems.length === 1 ? visibleItems[0].title : "Database map"}
                  className="mt-1 w-full rounded-md border border-slate-300 px-2 py-1 text-sm font-normal text-slate-800" />
              </label>
              <p className="mt-1 text-[10px] text-slate-400">A4 landscape with legend, scale bar, north arrow and the clip area.</p>
              <button type="button" onClick={exportPdf} disabled={pdfBusy}
                className="mt-2 inline-flex w-full items-center justify-center gap-1.5 rounded-md bg-sky-700 py-1.5 text-xs font-semibold text-white hover:bg-sky-800 disabled:opacity-60">
                {pdfBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <FileDown className="h-3.5 w-3.5" />} Download PDF
              </button>
            </div>
          ) : null}
        </div>

        {docFor?.dataset ? <DocumentViewer dataset={docFor.dataset} onClose={() => setDocFor(null)} /> : null}
      </div>

      {rowsFor?.dataset ? <RowsDialog dataset={rowsFor.dataset} onClose={() => setRowsFor(null)} /> : null}
    </div>
  );
}
