"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowDown, ArrowUp, ArrowUpDown, ChevronLeft, ChevronRight, Database, FileText, Grid3x3, LayoutGrid, List,
  Map as MapIcon, Search, SearchX, Spline, Table2, X,
} from "lucide-react";
import { DATASET_CATEGORIES } from "../../shared/config";
import { formatBytes } from "../../shared/services/datasetService";
import { browseCategory, browseCategoryLabel, canMap, KIND_LABEL, matchesSearch, type DbItem } from "../items";
import DownloadMenu from "./DownloadMenu";
import ItemDrawer from "./ItemDrawer";
import KindBadge from "./KindBadge";
import { CategoryChip, formatDate, KindIcon, Segmented, StatCard } from "./ui";

const PAGE_SIZES = [25, 50, 100];
type Kind = DbItem["kind"];
type SortKey = "title" | "category" | "kind" | "size" | "added";

const CATEGORY_ROWS = DATASET_CATEGORIES.map((c) => ({
  key: c.key as string,
  label: c.label as string,
  color: c.color as string,
}));
const COLOR = new Map(CATEGORY_ROWS.map((c) => [c.key, c.color]));
const colorOf = (i: DbItem) => COLOR.get(browseCategory(i)) ?? "#94a3b8";

const itemSize = (i: DbItem) => i.dataset?.size_bytes ?? i.layer?.size_bytes ?? null;
const itemAdded = (i: DbItem) => i.dataset?.created_at ?? i.layer?.created_at ?? null;
const itemFile = (i: DbItem) => i.dataset?.original_filename ?? i.layer?.original_filename ?? null;

const SORT_VALUE: Record<SortKey, (i: DbItem) => string | number> = {
  title: (i) => i.title,
  category: browseCategoryLabel,
  kind: (i) => KIND_LABEL[i.kind],
  size: (i) => itemSize(i) ?? -1,
  added: (i) => itemAdded(i) ?? "",
};

const STATS: { kind: Kind; label: string; icon: typeof Grid3x3; tone: string }[] = [
  { kind: "raster", label: "Raster layers", icon: Grid3x3, tone: "bg-amber-100 text-amber-700" },
  { kind: "vector", label: "Vector layers", icon: Spline, tone: "bg-sky-100 text-sky-700" },
  { kind: "table", label: "Tables", icon: Table2, tone: "bg-violet-100 text-violet-700" },
  { kind: "file", label: "Documents", icon: FileText, tone: "bg-slate-100 text-slate-600" },
];

const ICON_BTN = "inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-500 transition hover:bg-slate-100 hover:text-slate-900";

/** The database as stat cards plus a searchable, sortable table (or card grid) with a details drawer. */
export default function DatasetTable({
  items, loading, onViewOnMap, onOpenRows, onOpenDoc,
}: {
  items: DbItem[];
  loading: boolean;
  onViewOnMap: (item: DbItem) => void;
  onOpenRows: (item: DbItem) => void;
  onOpenDoc: (item: DbItem) => void;
}) {
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState("all");
  const [kind, setKind] = useState<Kind | "all">("all");
  const [sort, setSort] = useState<{ key: SortKey; desc: boolean }>({ key: "title", desc: false });
  // cards read better than a wide table on a phone (this page only renders in the browser)
  const [view, setView] = useState<"table" | "grid">(() => (typeof window !== "undefined" && window.innerWidth < 640 ? "grid" : "table"));
  const [pageSize, setPageSize] = useState(PAGE_SIZES[0]);
  const [page, setPage] = useState(0);
  const [selected, setSelected] = useState<DbItem | null>(null);
  const searchBox = useRef<HTMLInputElement>(null);
  useEffect(() => setPage(0), [search, category, kind, sort, pageSize]);

  // "/" jumps to the search box, as on most data tools
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (e.key !== "/" || t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName)) return;
      if (!searchBox.current?.offsetParent) return; // page hidden behind the map
      e.preventDefault();
      searchBox.current.focus();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // stat cards count everything matching the search; categories also follow the type filter
  const searched = useMemo(() => items.filter((i) => matchesSearch(i, search)), [items, search]);
  const kindCounts = useMemo(() => {
    const m = new Map<Kind, number>();
    for (const i of searched.filter((i) => category === "all" || browseCategory(i) === category)) m.set(i.kind, (m.get(i.kind) ?? 0) + 1);
    return m;
  }, [searched, category]);
  const matching = useMemo(() => searched.filter((i) => kind === "all" || i.kind === kind), [searched, kind]);
  const counts = useMemo(() => {
    const m = new Map<string, number>();
    for (const i of matching) m.set(browseCategory(i), (m.get(browseCategory(i)) ?? 0) + 1);
    return m;
  }, [matching]);

  const rows = useMemo(() => {
    const value = SORT_VALUE[sort.key];
    const compare = (a: DbItem, b: DbItem) => {
      const x = value(a), y = value(b);
      const r = typeof x === "number" && typeof y === "number"
        ? x - y
        : String(x).localeCompare(String(y), undefined, { numeric: true, sensitivity: "base" });
      return (sort.desc ? -r : r) || a.title.localeCompare(b.title, undefined, { numeric: true });
    };
    return matching.filter((i) => category === "all" || browseCategory(i) === category).sort(compare);
  }, [matching, category, sort]);

  const pages = Math.max(1, Math.ceil(rows.length / pageSize));
  const current = Math.min(page, pages - 1);
  const shown = rows.slice(current * pageSize, (current + 1) * pageSize);
  const maxCount = Math.max(1, ...counts.values());

  const chips = [
    search.trim() ? { label: `“${search.trim()}”`, clear: () => setSearch("") } : null,
    category !== "all" ? { label: CATEGORY_ROWS.find((c) => c.key === category)?.label ?? category, clear: () => setCategory("all") } : null,
    kind !== "all" ? { label: KIND_LABEL[kind], clear: () => setKind("all") } : null,
  ].filter((c): c is { label: string; clear: () => void } => !!c);
  const reset = () => { setSearch(""); setCategory("all"); setKind("all"); };

  const open = (item: DbItem) => {
    if (canMap(item)) onViewOnMap(item);
    else if (item.kind === "table") onOpenRows(item);
    else onOpenDoc(item);
  };

  const header = (key: SortKey, label: string, className = "") => {
    const active = sort.key === key;
    const Arrow = active ? (sort.desc ? ArrowDown : ArrowUp) : ArrowUpDown;
    return (
      <th scope="col" aria-sort={active ? (sort.desc ? "descending" : "ascending") : "none"} className={`px-3 py-2.5 font-medium ${className}`}>
        <button type="button" onClick={() => setSort({ key, desc: active ? !sort.desc : false })}
          className={`group inline-flex items-center gap-1 hover:text-slate-900 ${active ? "text-slate-900" : ""}`}>
          {label}
          <Arrow className={`h-3 w-3 ${active ? "" : "opacity-0 group-hover:opacity-60"}`} />
        </button>
      </th>
    );
  };

  /** Main action plus secondary icon buttons for one item. */
  const actions = (item: DbItem, compact = false) => (
    <div className="flex items-center justify-end gap-0.5" onClick={(e) => e.stopPropagation()}>
      {item.kind === "table" || (item.kind === "vector" && item.dataset) ? (
        <button type="button" title="View table" aria-label={`View table of ${item.title}`} onClick={() => onOpenRows(item)} className={ICON_BTN}>
          <Table2 className="h-4 w-4" />
        </button>
      ) : null}
      <DownloadMenu item={item} clipArea={null} clipLabel="" variant="ghost" />
      {canMap(item) ? (
        <button type="button" onClick={() => onViewOnMap(item)}
          className="ml-1 inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg bg-sky-50 px-2.5 py-1.5 text-xs font-semibold text-sky-800 ring-1 ring-inset ring-sky-200 transition hover:bg-sky-700 hover:text-white hover:ring-sky-700">
          <MapIcon className="h-3.5 w-3.5" /> {compact ? "Map" : "View on map"}
        </button>
      ) : item.kind === "file" ? (
        <button type="button" onClick={() => onOpenDoc(item)}
          className="ml-1 inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 ring-1 ring-inset ring-slate-300 transition hover:bg-slate-100">
          <FileText className="h-3.5 w-3.5" /> Open
        </button>
      ) : null}
    </div>
  );

  const totalBytes = useMemo(
    () => searched.reduce((sum, i) => sum + (itemSize(i) ?? 0), 0),
    [searched],
  );
  const subtitle = (item: DbItem) =>
    [item.criterion, itemFile(item)].filter(Boolean).join(" · ") || item.meta;

  return (
    <div className="space-y-5">
      {/* Overview: each card filters by type */}
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">
        <StatCard icon={Database} label="All data" value={loading && !items.length ? "…" : [...kindCounts.values()].reduce((a, b) => a + b, 0)}
          hint={totalBytes > 0 ? formatBytes(totalBytes) : undefined}
          tone="bg-slate-900 text-white" active={kind === "all"} onClick={() => setKind("all")} />
        {STATS.map((s) => (
          <StatCard key={s.kind} icon={s.icon} label={s.label} value={loading && !items.length ? "…" : kindCounts.get(s.kind) ?? 0}
            tone={s.tone} active={kind === s.kind} onClick={() => setKind(kind === s.kind ? "all" : s.kind)} />
        ))}
      </div>

      <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm lg:grid lg:grid-cols-[256px_1fr]">
        {/* Categories */}
        <nav aria-label="Categories" className="hidden border-r border-slate-100 bg-slate-50/60 p-3 lg:block">
          <p className="px-2 pb-2 pt-1 text-[11px] font-semibold uppercase tracking-wider text-slate-400">Categories</p>
          {[{ key: "all", label: "All categories", color: "#0f172a" }, ...CATEGORY_ROWS].map((c) => {
            const active = category === c.key;
            const n = c.key === "all" ? matching.length : counts.get(c.key) ?? 0;
            return (
              <button key={c.key} type="button" aria-pressed={active} onClick={() => setCategory(c.key)}
                className={`group mb-0.5 w-full rounded-lg px-2.5 py-2 text-left text-[13px] transition ${
                  active ? "bg-white font-semibold text-slate-900 shadow-sm ring-1 ring-slate-200" : "text-slate-600 hover:bg-white/80 hover:text-slate-900"
                }`}>
                <span className="flex items-center gap-2.5">
                  <span className="h-2.5 w-2.5 shrink-0 rounded-[4px]" style={{ background: c.color }} />
                  <span className="min-w-0 flex-1 truncate">{c.label}</span>
                  <span className={`rounded-md px-1.5 text-[11px] tabular-nums ${active ? "bg-slate-900 text-white" : "bg-slate-200/70 text-slate-500"}`}>{n}</span>
                </span>
                {c.key !== "all" ? (
                  <span className="ml-5 mt-1.5 block h-1 overflow-hidden rounded-full bg-slate-200/70">
                    <span className="block h-full rounded-full transition-all" style={{ width: `${(n / maxCount) * 100}%`, background: c.color }} />
                  </span>
                ) : null}
              </button>
            );
          })}
        </nav>

        <div className="flex min-w-0 flex-col">
          {/* Toolbar */}
          <div className="flex flex-wrap items-center gap-2 border-b border-slate-100 p-3">
            <label className="group flex min-w-[220px] flex-1 items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 transition focus-within:border-sky-500 focus-within:bg-white focus-within:ring-4 focus-within:ring-sky-500/10">
              <Search className="h-4 w-4 shrink-0 text-slate-400" />
              <input ref={searchBox} value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Search the database"
                placeholder="Search name, category or file…" className="w-full bg-transparent text-sm text-slate-900 outline-none placeholder:text-slate-400" />
              {search ? (
                <button type="button" aria-label="Clear search" onClick={() => setSearch("")} className="text-slate-400 hover:text-slate-700"><X className="h-4 w-4" /></button>
              ) : (
                <kbd className="hidden rounded border border-slate-200 bg-white px-1.5 font-mono text-[10px] text-slate-400 sm:block">/</kbd>
              )}
            </label>
            <select aria-label="Category" value={category} onChange={(e) => setCategory(e.target.value)}
              className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-700 lg:hidden">
              <option value="all">All categories</option>
              {CATEGORY_ROWS.map((c) => <option key={c.key} value={c.key}>{c.label}</option>)}
            </select>
            <Segmented label="View" value={view} onChange={setView} options={[
              { value: "table", label: <List className="h-4 w-4" />, title: "Table view" },
              { value: "grid", label: <LayoutGrid className="h-4 w-4" />, title: "Card view" },
            ]} />
          </div>

          {chips.length ? (
            <div className="flex flex-wrap items-center gap-1.5 border-b border-slate-100 px-3 py-2">
              <span className="mr-1 text-xs text-slate-400">Filters</span>
              {chips.map((c) => (
                <span key={c.label} className="inline-flex items-center gap-1 rounded-full bg-sky-50 py-0.5 pl-2.5 pr-1 text-xs font-medium text-sky-800 ring-1 ring-inset ring-sky-200">
                  {c.label}
                  <button type="button" aria-label={`Remove filter ${c.label}`} onClick={c.clear} className="rounded-full p-0.5 hover:bg-sky-100"><X className="h-3 w-3" /></button>
                </span>
              ))}
              <button type="button" onClick={reset} className="ml-1 text-xs font-medium text-slate-500 hover:text-slate-900">Clear all</button>
            </div>
          ) : null}

          {/* Results */}
          {view === "table" ? (
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left text-[13px]">
                <thead className="bg-slate-50/80 text-xs text-slate-500">
                  <tr className="border-b border-slate-100">
                    {header("title", "Name", "pl-4")}
                    {header("category", "Category", "hidden sm:table-cell")}
                    {header("kind", "Type", "hidden md:table-cell")}
                    {header("size", "Size", "hidden xl:table-cell")}
                    {header("added", "Added", "hidden xl:table-cell")}
                    <th scope="col" className="relative px-3 py-2.5 pr-4 text-right font-medium"><span className="sr-only">Actions</span></th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {loading && !items.length ? Array.from({ length: 8 }, (_, n) => (
                    <tr key={n}>
                      <td className="py-3 pl-4 pr-3" colSpan={6}>
                        <div className="flex animate-pulse items-center gap-3">
                          <div className="h-9 w-9 rounded-lg bg-slate-100" />
                          <div className="flex-1 space-y-1.5"><div className="h-3 w-1/3 rounded bg-slate-100" /><div className="h-2.5 w-1/5 rounded bg-slate-100" /></div>
                        </div>
                      </td>
                    </tr>
                  )) : shown.map((item) => (
                    <tr key={item.key} onClick={() => setSelected(item)} className="group cursor-pointer transition-colors hover:bg-sky-50/40">
                      <td className="max-w-[420px] py-2.5 pl-4 pr-3">
                        <div className="flex items-center gap-3">
                          <KindIcon kind={item.kind} />
                          <div className="min-w-0">
                            <button type="button" onClick={(e) => { e.stopPropagation(); open(item); }} title={item.title}
                              className="block max-w-full truncate text-left font-medium text-slate-900 hover:text-sky-800 hover:underline">
                              {item.title}
                            </button>
                            <span className="block truncate font-mono text-[11px] text-slate-400" title={subtitle(item)}>{subtitle(item)}</span>
                          </div>
                        </div>
                      </td>
                      <td className="hidden px-3 py-2.5 sm:table-cell"><CategoryChip label={browseCategoryLabel(item)} color={colorOf(item)} /></td>
                      <td className="hidden px-3 py-2.5 md:table-cell"><KindBadge kind={item.kind} /></td>
                      <td className="hidden whitespace-nowrap px-3 py-2.5 tabular-nums text-slate-600 xl:table-cell">{itemSize(item) != null ? formatBytes(itemSize(item)!) : <span className="text-slate-300">—</span>}</td>
                      <td className="hidden whitespace-nowrap px-3 py-2.5 text-slate-600 xl:table-cell">{itemAdded(item) ? formatDate(itemAdded(item)!) : <span className="text-slate-300">—</span>}</td>
                      <td className="py-2.5 pl-3 pr-4">{actions(item)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="grid gap-3 p-3 sm:grid-cols-2 2xl:grid-cols-3">
              {shown.map((item) => (
                <article key={item.key} onClick={() => setSelected(item)}
                  className="group relative flex cursor-pointer flex-col overflow-hidden rounded-xl border border-slate-200 bg-white p-4 transition hover:-translate-y-0.5 hover:border-slate-300 hover:shadow-md">
                  <span className="absolute inset-x-0 top-0 h-1" style={{ background: colorOf(item) }} />
                  <div className="flex items-start gap-3">
                    <KindIcon kind={item.kind} size="lg" />
                    <div className="min-w-0 flex-1">
                      <h3 className="line-clamp-2 font-semibold leading-snug text-slate-900">{item.title}</h3>
                      <p className="mt-0.5 truncate font-mono text-[11px] text-slate-400">{subtitle(item)}</p>
                    </div>
                  </div>
                  <div className="mt-3 flex flex-wrap items-center gap-1.5">
                    <CategoryChip label={browseCategoryLabel(item)} color={colorOf(item)} />
                    <KindBadge kind={item.kind} />
                  </div>
                  <div className="mt-4 flex items-center justify-between gap-2 border-t border-slate-100 pt-3">
                    <span className="truncate text-[11px] text-slate-400">
                      {itemSize(item) != null || itemAdded(item)
                        ? [itemSize(item) != null ? formatBytes(itemSize(item)!) : null, itemAdded(item) ? formatDate(itemAdded(item)!) : null].filter(Boolean).join(" · ")
                        : "Map layer"}
                    </span>
                    {actions(item, true)}
                  </div>
                </article>
              ))}
            </div>
          )}

          {!shown.length && !(loading && !items.length) ? (
            <div className="flex flex-col items-center px-4 py-16 text-center">
              <span className="mb-3 inline-flex h-12 w-12 items-center justify-center rounded-2xl bg-slate-100 text-slate-400"><SearchX className="h-6 w-6" /></span>
              <p className="font-medium text-slate-800">{chips.length ? "No data matches these filters" : "No data has been added yet"}</p>
              {chips.length ? (
                <button type="button" onClick={reset} className="mt-2 text-sm font-medium text-sky-700 hover:underline">Clear all filters</button>
              ) : null}
            </div>
          ) : null}

          {/* Pages */}
          <div className="mt-auto flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 px-4 py-2.5 text-xs text-slate-500">
            <span className="tabular-nums">
              {rows.length ? <>Showing <b className="font-semibold text-slate-800">{current * pageSize + 1}–{current * pageSize + shown.length}</b> of <b className="font-semibold text-slate-800">{rows.length}</b></> : "0 results"}
            </span>
            <div className="flex items-center gap-3">
              <label className="flex items-center gap-1.5">
                Rows
                <select value={pageSize} onChange={(e) => setPageSize(Number(e.target.value))} className="rounded-md border border-slate-200 bg-white px-1.5 py-1 text-xs text-slate-700">
                  {PAGE_SIZES.map((n) => <option key={n} value={n}>{n}</option>)}
                </select>
              </label>
              <div className="flex items-center gap-1">
                <button type="button" aria-label="Previous page" disabled={current === 0} onClick={() => setPage(current - 1)}
                  className="rounded-md border border-slate-200 p-1 hover:bg-slate-50 disabled:opacity-40"><ChevronLeft className="h-4 w-4" /></button>
                <span className="min-w-[72px] text-center tabular-nums">Page {current + 1} / {pages}</span>
                <button type="button" aria-label="Next page" disabled={current >= pages - 1} onClick={() => setPage(current + 1)}
                  className="rounded-md border border-slate-200 p-1 hover:bg-slate-50 disabled:opacity-40"><ChevronRight className="h-4 w-4" /></button>
              </div>
            </div>
          </div>
        </div>
      </div>

      {selected ? (
        <ItemDrawer item={selected} color={colorOf(selected)} onClose={() => setSelected(null)}
          onViewOnMap={onViewOnMap} onOpenRows={onOpenRows} onOpenDoc={onOpenDoc} />
      ) : null}
    </div>
  );
}
