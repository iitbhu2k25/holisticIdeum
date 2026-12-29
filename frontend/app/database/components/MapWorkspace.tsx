"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type L from "leaflet";
import {
  ArrowLeft, Combine, EyeOff, FileDown, Grid2x2, Loader2, Locate, Maximize2, Plus, Scissors, Search,
  SquareDashed, Table2, X,
} from "lucide-react";
import MapShell from "../../shared/map/MapShell";
import type { DrawMode, DrawnShape } from "../../shared/map/DrawLayer";
import type { ViewStatus } from "../../shared/map/DatasetLayer";
import { exportMapPdf } from "../../shared/map/exportMapPdf";
import { useLocationSelection } from "../../shared/hooks/useLocationSelection";
import { withDrawnArea } from "../../shared/drawnArea";
import { notify } from "../../shared/notifications/notify";
import type { BasemapType } from "../../shared/types";
import { browseCategoryLabel, canMap, KIND_LABEL, matchesSearch, sortByTitle, type DbItem } from "../items";
import { ItemLayer, ZonesLayer } from "./MapLayers";
import DownloadMenu from "./DownloadMenu";
import KindBadge from "./KindBadge";

type ClipMode = "none" | "zones" | "polygon" | "both";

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

/** Full-page map, opened from the table for one layer; more layers can be added from the side panel. */
export default function MapWorkspace({
  items, initialItem, onBack, onOpenRows,
}: {
  items: DbItem[];
  initialItem: DbItem;
  onBack: () => void;
  onOpenRows: (item: DbItem) => void;
}) {
  const { areaGeojson } = useLocationSelection();
  const [visible, setVisible] = useState<string[]>([initialItem.key]);
  const [statuses, setStatuses] = useState<Record<string, ViewStatus>>({});
  const [addSearch, setAddSearch] = useState("");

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

  const byKey = useMemo(() => new Map(items.map((i) => [i.key, i])), [items]);
  const visibleItems = visible.map((k) => byKey.get(k)).filter(Boolean) as DbItem[];
  const addable = useMemo(
    () => (addSearch.trim() ? sortByTitle(items.filter((i) => canMap(i) && !visible.includes(i.key) && matchesSearch(i, addSearch))) : []),
    [items, visible, addSearch],
  );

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
  const zoomTo = useCallback((item: DbItem) => {
    const map = mapRef.current;
    if (!map || !item.bbox) return;
    const [w, s, e, n] = item.bbox;
    map.fitBounds([[s, w], [n, e]], { padding: [30, 30], maxZoom: 15 });
  }, []);
  const add = (item: DbItem) => {
    setVisible((v) => [...v, item.key]);
    setAddSearch("");
    zoomTo(item);
  };
  const remove = (key: string) => setVisible((v) => v.filter((k) => k !== key));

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
      notify.success("Map exported as PDF.", { title: "Export complete" });
    } catch (e) {
      notify.error(e instanceof Error ? `Could not export the map: ${e.message}` : "Could not export the map", {
        title: "Export failed",
      });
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
    if (!mapReady || !map || fitted.current) return;
    if (initialItem.bbox) {
      fitted.current = true;
      zoomTo(initialItem);
      return;
    }
    if (!areaGeojson?.features?.length) return;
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
  }, [mapReady, areaGeojson, initialItem, zoomTo]);

  return (
    <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
      <aside className="flex max-h-[45%] w-full shrink-0 flex-col border-b border-slate-200 bg-white lg:max-h-none lg:w-80 lg:border-b-0 lg:border-r">
        <div className="border-b border-slate-200 p-3">
          <button type="button" onClick={onBack} className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 px-3 py-1.5 text-sm font-medium text-slate-700 hover:bg-slate-50">
            <ArrowLeft className="h-4 w-4" /> Back to database
          </button>
        </div>

        <div className="border-b border-slate-200 p-3">
          <label className="flex items-center gap-2 rounded-md border border-slate-300 px-2.5 py-1.5 focus-within:border-sky-600">
            <Search className="h-4 w-4 shrink-0 text-slate-400" />
            <input value={addSearch} onChange={(e) => setAddSearch(e.target.value)} aria-label="Add another layer" placeholder="Add another layer" className="w-full bg-transparent text-sm outline-none" />
            {addSearch ? <button type="button" aria-label="Clear search" onClick={() => setAddSearch("")} className="text-slate-400 hover:text-slate-700"><X className="h-4 w-4" /></button> : null}
          </label>
          {addSearch.trim() ? (
            <ul className="mt-2 max-h-56 overflow-y-auto rounded-md border border-slate-200">
              {addable.map((item) => (
                <li key={item.key} className="border-b border-slate-100 last:border-0">
                  <button type="button" onClick={() => add(item)} className="flex w-full items-center gap-2 px-2.5 py-2 text-left hover:bg-slate-50">
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[13px] text-slate-900" title={item.title}>{item.title}</span>
                      <span className="block truncate text-xs text-slate-500">{browseCategoryLabel(item)}</span>
                    </span>
                    <Plus className="h-4 w-4 shrink-0 text-sky-700" />
                  </button>
                </li>
              ))}
              {!addable.length ? <li className="px-2.5 py-3 text-xs text-slate-500">No other layer matches.</li> : null}
            </ul>
          ) : null}
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto p-3">
          <p className="mb-2 text-xs font-semibold text-slate-500">On the map ({visibleItems.length})</p>
          {!visibleItems.length ? <p className="text-sm text-slate-500">No layers on the map. Search above to add one.</p> : null}
          <ul className="space-y-2">
            {visibleItems.map((item) => {
              const st = statuses[item.key];
              return (
                <li key={item.key} className="rounded-md border border-slate-200 p-2.5">
                  <div className="flex items-start gap-2">
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[13px] font-medium text-slate-900" title={item.title}>{item.title}</p>
                      <p className="truncate text-xs text-slate-500">{browseCategoryLabel(item)}</p>
                    </div>
                    {st?.loading ? <Loader2 className="mt-0.5 h-4 w-4 shrink-0 animate-spin text-slate-400" /> : null}
                    <button type="button" aria-label={`Remove ${item.title} from map`} title="Remove from map" onClick={() => remove(item.key)} className="shrink-0 rounded p-0.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"><X className="h-4 w-4" /></button>
                  </div>
                  <div className="mt-2 flex flex-wrap items-center gap-1.5">
                    <KindBadge kind={item.kind} />
                    <span className="ml-auto" />
                    {item.bbox ? <button type="button" title="Zoom to layer" aria-label="Zoom to layer" onClick={() => zoomTo(item)} className="rounded border border-slate-200 p-1 text-slate-600 hover:bg-slate-100"><Locate className="h-3.5 w-3.5" /></button> : null}
                    {item.kind === "vector" && item.dataset ? <button type="button" title="View table" aria-label="View table" onClick={() => onOpenRows(item)} className="rounded border border-slate-200 p-1 text-slate-600 hover:bg-slate-100"><Table2 className="h-3.5 w-3.5" /></button> : null}
                    <DownloadMenu item={item} clipArea={clipActive ? { selectedZones: clipZones } : null} clipLabel={clipLabel} />
                  </div>
                  {clipActive ? <p className="mt-1.5 text-xs text-orange-800">Clipped: {clipLabel}{st?.count != null ? ` · ${st.count.toLocaleString()} features` : ""}</p> : null}
                  {st?.error ? <p className="mt-1.5 text-xs text-red-700">{st.error}</p> : null}
                </li>
              );
            })}
          </ul>
        </div>
      </aside>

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
  );
}
