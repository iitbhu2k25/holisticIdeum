"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  BookOpen,
  CheckCircle2,
  CloudUpload,
  Download,
  FileSpreadsheet,
  Search,
  X,
} from "lucide-react";
import {
  ALL_DICTIONARY_ENTRIES,
  buildDictionaryCsv,
  DATA_DICTIONARY_PILLARS,
  dictionaryFormatBucket,
  matchDictionaryEntry,
  type DataOrigin,
  type DictionaryEntry,
  type DictionaryFormatBucket,
} from "../../shared/data-dictionary";
import {
  saveBlob,
  type Dataset,
} from "../../shared/services/datasetService";

export const dictionaryEntryValue = (e: DictionaryEntry): string =>
  e.isSubParameter ? `${e.parentParameter} — ${e.cleanName}` : e.cleanName;

const FORMAT_FILTERS: { key: DictionaryFormatBucket | "all"; label: string }[] = [
  { key: "all", label: "All Formats" },
  { key: "table", label: "Table / CSV" },
  { key: "raster", label: "Raster" },
  { key: "vector", label: "Shapefile / Vector" },
  { key: "report", label: "PDF / Design / Text" },
  { key: "model", label: "Model / Live" },
];

/** Map each official Data Dictionary entry ID to uploaded datasets matching it. */
export function useDictionaryDatasetMap(datasets: Dataset[]) {
  return useMemo(() => {
    const map = new Map<string, Dataset[]>();
    for (const ds of datasets) {
      const matched = matchDictionaryEntry(ds.category, ds.criterion, ds.title);
      if (!matched) continue;
      const list = map.get(matched.id) ?? [];
      list.push(ds);
      map.set(matched.id, list);
    }
    return map;
  }, [datasets]);
}

/** Modal browser for selecting a Parameter / Data Classification directly from the Master Data Dictionary. */
export function DataDictionaryPickerModal({
  category,
  selectedValue,
  datasets,
  onSelect,
  onSelectCustom,
  onClose,
}: {
  category: string;
  selectedValue: string;
  datasets: Dataset[];
  onSelect: (entry: DictionaryEntry) => void;
  onSelectCustom: () => void;
  onClose: () => void;
}) {
  const [scope, setScope] = useState<"pillar" | "all">("pillar");
  const [originFilter, setOriginFilter] = useState<"all" | DataOrigin>("all");
  const [formatFilter, setFormatFilter] = useState<DictionaryFormatBucket | "all">("all");
  const [search, setSearch] = useState("");
  const searchRef = useRef<HTMLInputElement>(null);
  const linkedMap = useDictionaryDatasetMap(datasets);

  useEffect(() => {
    searchRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const currentPillar = DATA_DICTIONARY_PILLARS.find((p) => p.key === category);

  const filteredPillars = useMemo(() => {
    const q = search.trim().toLowerCase();
    return DATA_DICTIONARY_PILLARS.filter((p) => scope === "all" || p.key === category)
      .map((p) => ({
        ...p,
        entries: p.entries.filter((e) => {
          if (originFilter !== "all" && e.origin !== originFilter) return false;
          if (formatFilter !== "all" && dictionaryFormatBucket(e.dataType) !== formatFilter) return false;
          if (q) {
            const hay = `${e.parameter} ${e.parentParameter} ${e.dataType} ${e.source} ${e.remark} ${p.title}`.toLowerCase();
            if (!hay.includes(q)) return false;
          }
          return true;
        }),
      }))
      .filter((p) => p.entries.length > 0);
  }, [scope, category, originFilter, formatFilter, search]);

  const matchCount = filteredPillars.reduce((sum, p) => sum + p.entries.length, 0);

  return (
    <div
      className="fixed inset-0 z-[3300] flex items-center justify-center bg-slate-950/50 p-3 backdrop-blur-[1px] sm:p-5"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-labelledby="dd-picker-title"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="flex h-[88vh] w-full max-w-6xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl"
      >
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-slate-900 px-5 py-3.5 text-white">
          <div className="flex items-center gap-3">
            <span className="inline-flex h-9 w-9 items-center justify-center rounded-xl bg-sky-500/20 text-sky-300 ring-1 ring-inset ring-sky-400/30">
              <BookOpen className="h-4 w-4" />
            </span>
            <div>
              <h2 id="dd-picker-title" className="text-sm font-semibold">
                Select Parameter from Master Data Dictionary
              </h2>
              <p className="text-[11px] text-slate-300">
                SRMT–DSS classification ·{" "}
                <span className="font-medium text-rose-300">Red rows = SLCR DSS calculated</span>
                {" · "}
                Other rows = Collected / External
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close data dictionary"
            className="rounded-lg p-1.5 text-slate-300 transition hover:bg-slate-800 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Toolbar */}
        <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 bg-slate-50 px-4 py-2.5">
          <div className="inline-flex rounded-lg bg-slate-200/70 p-0.5 text-xs font-semibold">
            <button
              type="button"
              onClick={() => setScope("pillar")}
              className={`rounded-md px-2.5 py-1 transition ${
                scope === "pillar" ? "bg-white text-slate-900 shadow-sm" : "text-slate-600 hover:text-slate-900"
              }`}
            >
              {currentPillar ? `${currentPillar.number}. ${currentPillar.title}` : "Current pillar"}
            </button>
            <button
              type="button"
              onClick={() => setScope("all")}
              className={`rounded-md px-2.5 py-1 transition ${
                scope === "all" ? "bg-white text-slate-900 shadow-sm" : "text-slate-600 hover:text-slate-900"
              }`}
            >
              All 7 Pillars ({ALL_DICTIONARY_ENTRIES.length})
            </button>
          </div>

          <label className="flex min-w-[200px] flex-1 items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 focus-within:border-sky-500 focus-within:ring-2 focus-within:ring-sky-500/15">
            <Search className="h-3.5 w-3.5 shrink-0 text-slate-400" />
            <input
              ref={searchRef}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search parameter, data type, source, or remark…"
              className="w-full bg-transparent text-xs text-slate-800 outline-none placeholder:text-slate-400"
            />
            {search ? (
              <button type="button" onClick={() => setSearch("")} className="text-slate-400 hover:text-slate-700">
                <X className="h-3.5 w-3.5" />
              </button>
            ) : null}
          </label>

          <select
            aria-label="Filter by origin"
            value={originFilter}
            onChange={(e) => setOriginFilter(e.target.value as "all" | DataOrigin)}
            className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700"
          >
            <option value="all">Origin: All</option>
            <option value="dss">SLCR DSS (Red)</option>
            <option value="external">External</option>
          </select>

          <select
            aria-label="Filter by data format"
            value={formatFilter}
            onChange={(e) => setFormatFilter(e.target.value as DictionaryFormatBucket | "all")}
            className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700"
          >
            {FORMAT_FILTERS.map((f) => (
              <option key={f.key} value={f.key}>
                {f.label}
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={onSelectCustom}
            className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 transition hover:bg-slate-100"
          >
            Other / Custom…
          </button>
        </div>

        {/* Dictionary Table */}
        <div className="min-h-0 flex-1 overflow-y-auto bg-slate-50 p-4">
          {!filteredPillars.length ? (
            <div className="rounded-xl border border-slate-200 bg-white p-12 text-center text-sm text-slate-500">
              No dictionary parameters match your search or filters.
            </div>
          ) : (
            <div className="space-y-4">
              {filteredPillars.map((pillar) => (
                <section key={pillar.key} className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-slate-50 px-4 py-2">
                    <div className="flex items-center gap-2">
                      <span
                        className="inline-flex h-5 w-5 items-center justify-center rounded text-[11px] font-bold text-white"
                        style={{ background: pillar.color }}
                      >
                        {pillar.number}
                      </span>
                      <h3 className="text-xs font-bold text-slate-900">
                        {pillar.number}. {pillar.title}
                      </h3>
                      <span className="hidden text-[11px] text-slate-500 sm:inline">— {pillar.subtitle}</span>
                    </div>
                    <span className="rounded bg-white px-2 py-0.5 text-[10px] font-semibold text-slate-600 ring-1 ring-inset ring-slate-200">
                      {pillar.entries.length} entries
                    </span>
                  </div>

                  <div className="overflow-x-auto">
                    <table className="w-full border-collapse text-left text-xs">
                      <thead>
                        <tr className="border-b border-slate-200 bg-slate-100/80 text-[10px] font-bold uppercase tracking-wider text-slate-500">
                          <th className="w-10 px-3 py-2 text-center">#</th>
                          <th className="min-w-[240px] px-3 py-2">Parameter / Data</th>
                          <th className="min-w-[120px] px-3 py-2">Data Type</th>
                          <th className="min-w-[140px] px-3 py-2">Source</th>
                          <th className="w-24 px-3 py-2">Origin</th>
                          <th className="min-w-[200px] px-3 py-2">Remark</th>
                          <th className="w-16 px-3 py-2 text-center">Files</th>
                          <th className="w-24 px-3 py-2 text-right">Select</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {pillar.entries.map((entry, idx) => {
                          const isDss = entry.origin === "dss";
                          const val = dictionaryEntryValue(entry);
                          const isSelected = selectedValue === val && entry.pillarKey === category;
                          const fileCount = linkedMap.get(entry.id)?.length ?? 0;

                          return (
                            <tr
                              key={entry.id}
                              onClick={() => onSelect(entry)}
                              className={`cursor-pointer transition-colors ${
                                isSelected
                                  ? "bg-sky-50 ring-1 ring-inset ring-sky-400"
                                  : isDss
                                    ? "bg-rose-50/60 hover:bg-rose-100/70"
                                    : "bg-white hover:bg-slate-50"
                              }`}
                            >
                              <td className="px-3 py-2 text-center font-mono text-[10px] text-slate-400">
                                {idx + 1}
                              </td>
                              <td
                                className={`px-3 py-2 ${entry.isSubParameter ? "pl-7" : "font-semibold"} ${
                                  isDss ? "text-rose-900" : "text-slate-900"
                                }`}
                              >
                                {entry.parameter}
                              </td>
                              <td className="px-3 py-2 text-slate-600">{entry.dataType}</td>
                              <td className={`px-3 py-2 font-medium ${isDss ? "text-rose-800" : "text-slate-700"}`}>
                                {entry.source}
                              </td>
                              <td className="px-3 py-2">
                                <span
                                  className={`inline-block rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase ${
                                    isDss
                                      ? "border border-rose-300 bg-rose-100 text-rose-800"
                                      : "border border-slate-200 bg-slate-100 text-slate-700"
                                  }`}
                                >
                                  {isDss ? "SLCR DSS" : "External"}
                                </span>
                              </td>
                              <td className="px-3 py-2 text-slate-600">{entry.remark}</td>
                              <td className="px-3 py-2 text-center">
                                {fileCount > 0 ? (
                                  <span className="inline-flex min-w-[22px] items-center justify-center rounded-full bg-emerald-100 px-1.5 py-0.5 text-[10px] font-bold tabular-nums text-emerald-800">
                                    {fileCount}
                                  </span>
                                ) : (
                                  <span className="text-slate-300">—</span>
                                )}
                              </td>
                              <td className="px-3 py-2 text-right">
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    onSelect(entry);
                                  }}
                                  className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-[11px] font-semibold transition ${
                                    isSelected
                                      ? "bg-sky-700 text-white"
                                      : "border border-slate-200 bg-white text-slate-700 hover:border-sky-400 hover:bg-sky-50 hover:text-sky-800"
                                  }`}
                                >
                                  {isSelected ? <CheckCircle2 className="h-3 w-3" /> : null}
                                  {isSelected ? "Selected" : "Choose"}
                                </button>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </section>
              ))}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 bg-white px-5 py-2.5 text-xs text-slate-500">
          <span>
            Showing <strong className="tabular-nums text-slate-800">{matchCount}</strong> parameter{matchCount === 1 ? "" : "s"}
            {scope === "pillar" ? " in selected pillar" : " across all 7 pillars"}
          </span>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
}

/** Full Data Dictionary tab inside /admin/datasets with live dataset counts and quick Upload actions. */
export function AdminDataDictionaryView({
  datasets,
  onUploadForEntry,
  onViewDatasets,
}: {
  datasets: Dataset[];
  onUploadForEntry: (entry: DictionaryEntry) => void;
  onViewDatasets: (entry: DictionaryEntry) => void;
}) {
  const [pillarFilter, setPillarFilter] = useState<string>("all");
  const [originFilter, setOriginFilter] = useState<"all" | DataOrigin>("all");
  const [formatFilter, setFormatFilter] = useState<DictionaryFormatBucket | "all">("all");
  const [onlyMissing, setOnlyMissing] = useState(false);
  const [search, setSearch] = useState("");
  const linkedMap = useDictionaryDatasetMap(datasets);

  const filteredPillars = useMemo(() => {
    const q = search.trim().toLowerCase();
    return DATA_DICTIONARY_PILLARS.filter((p) => pillarFilter === "all" || p.key === pillarFilter)
      .map((p) => ({
        ...p,
        entries: p.entries.filter((e) => {
          if (originFilter !== "all" && e.origin !== originFilter) return false;
          if (formatFilter !== "all" && dictionaryFormatBucket(e.dataType) !== formatFilter) return false;
          if (onlyMissing && (linkedMap.get(e.id)?.length ?? 0) > 0) return false;
          if (q) {
            const hay = `${e.parameter} ${e.parentParameter} ${e.dataType} ${e.source} ${e.remark} ${p.title}`.toLowerCase();
            if (!hay.includes(q)) return false;
          }
          return true;
        }),
      }))
      .filter((p) => p.entries.length > 0);
  }, [pillarFilter, originFilter, formatFilter, onlyMissing, search, linkedMap]);

  const visibleEntries = useMemo(() => filteredPillars.flatMap((p) => p.entries), [filteredPillars]);

  const stats = useMemo(() => {
    const total = ALL_DICTIONARY_ENTRIES.length;
    const dss = ALL_DICTIONARY_ENTRIES.filter((e) => e.origin === "dss").length;
    const covered = ALL_DICTIONARY_ENTRIES.filter((e) => (linkedMap.get(e.id)?.length ?? 0) > 0).length;
    return { total, dss, external: total - dss, covered, missing: total - covered };
  }, [linkedMap]);

  const exportCsv = () => {
    const csv = buildDictionaryCsv(visibleEntries);
    saveBlob(new Blob([csv], { type: "text/csv;charset=utf-8;" }), "SRMT_DSS_Master_Data_Dictionary.csv");
  };

  const exportJson = () => {
    const payload = visibleEntries.map((e) => ({
      pillar_number: e.pillarNumber,
      pillar: e.pillarLabel,
      parameter: e.parameter,
      parent_parameter: e.parentParameter,
      data_type: e.dataType,
      source: e.source,
      origin: e.origin === "dss" ? "SLCR DSS Calculated" : "Collected / External",
      remark: e.remark,
      uploaded_count: linkedMap.get(e.id)?.length ?? 0,
    }));
    saveBlob(
      new Blob([JSON.stringify(payload, null, 2)], { type: "application/json;charset=utf-8;" }),
      "SRMT_DSS_Master_Data_Dictionary.json",
    );
  };

  return (
    <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
      {/* Header Strip */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-4">
        <div>
          <h2 className="text-sm font-bold text-slate-900">
            SRMT–DSS Master Data Dictionary &amp; Parameter Classification
          </h2>
          <p className="mt-0.5 text-xs text-slate-500">
            Click <strong className="text-slate-700">Upload</strong> on any parameter to pre-fill the upload form.{" "}
            <span className="font-medium text-rose-700">Red rows are calculated by SLCR DSS (slcrdss.in)</span>.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex flex-wrap items-center divide-x divide-slate-200 rounded-lg border border-slate-200 bg-slate-50 text-xs">
            <span className="px-2.5 py-1.5 text-slate-700">Parameters: <strong>{stats.total}</strong></span>
            <span className="px-2.5 py-1.5 text-rose-800">SLCR DSS: <strong>{stats.dss}</strong></span>
            <span className="px-2.5 py-1.5 text-emerald-800">Covered: <strong>{stats.covered}</strong></span>
            <span className="px-2.5 py-1.5 text-amber-800">Missing: <strong>{stats.missing}</strong></span>
          </div>
          <button
            type="button"
            onClick={exportCsv}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 shadow-sm hover:bg-slate-50"
          >
            <FileSpreadsheet className="h-3.5 w-3.5 text-emerald-700" /> Export CSV
          </button>
          <button
            type="button"
            onClick={exportJson}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 shadow-sm hover:bg-slate-50"
          >
            <Download className="h-3.5 w-3.5 text-sky-700" /> Export JSON
          </button>
        </div>
      </div>

      {/* Filters */}
      <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 bg-slate-50/80 px-5 py-3">
        <div className="flex flex-wrap items-center gap-1">
          <button
            type="button"
            onClick={() => setPillarFilter("all")}
            className={`rounded-lg border px-2.5 py-1 text-xs font-semibold transition ${
              pillarFilter === "all"
                ? "border-slate-900 bg-slate-900 text-white"
                : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
            }`}
          >
            All (7)
          </button>
          {DATA_DICTIONARY_PILLARS.map((p) => (
            <button
              key={p.key}
              type="button"
              onClick={() => setPillarFilter(p.key)}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-semibold transition ${
                pillarFilter === p.key
                  ? "border-transparent text-white"
                  : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
              }`}
              style={pillarFilter === p.key ? { background: p.color } : undefined}
            >
              <span
                className="h-2 w-2 rounded-full"
                style={{ background: pillarFilter === p.key ? "#ffffff" : p.color }}
              />
              {p.number}. {p.title}
            </button>
          ))}
        </div>

        <div className="ml-auto flex flex-wrap items-center gap-2">
          <select
            aria-label="Origin filter"
            value={originFilter}
            onChange={(e) => setOriginFilter(e.target.value as "all" | DataOrigin)}
            className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700"
          >
            <option value="all">Origin: All</option>
            <option value="dss">SLCR DSS (Red)</option>
            <option value="external">External</option>
          </select>

          <select
            aria-label="Format filter"
            value={formatFilter}
            onChange={(e) => setFormatFilter(e.target.value as DictionaryFormatBucket | "all")}
            className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700"
          >
            {FORMAT_FILTERS.map((f) => (
              <option key={f.key} value={f.key}>{f.label}</option>
            ))}
          </select>

          <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700">
            <input
              type="checkbox"
              checked={onlyMissing}
              onChange={(e) => setOnlyMissing(e.target.checked)}
              className="accent-sky-700"
            />
            Missing only
          </label>

          <label className="flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5">
            <Search className="h-3.5 w-3.5 text-slate-400" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search parameters…"
              className="w-44 bg-transparent text-xs text-slate-800 outline-none placeholder:text-slate-400"
            />
            {search ? (
              <button type="button" onClick={() => setSearch("")} className="text-slate-400 hover:text-slate-700">
                <X className="h-3 w-3" />
              </button>
            ) : null}
          </label>
        </div>
      </div>

      {/* Pillar Tables */}
      <div className="space-y-5 bg-slate-50 p-4">
        {!filteredPillars.length ? (
          <div className="rounded-xl border border-slate-200 bg-white p-12 text-center text-sm text-slate-500">
            No parameters match the current filters.
          </div>
        ) : null}

        {filteredPillars.map((pillar) => (
          <section key={pillar.key} className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-slate-50 px-4 py-2.5">
              <div className="flex items-center gap-2.5">
                <span
                  className="flex h-6 w-6 items-center justify-center rounded-md text-xs font-bold text-white"
                  style={{ background: pillar.color }}
                >
                  {pillar.number}
                </span>
                <div>
                  <h3 className="text-sm font-bold text-slate-900">
                    {pillar.number}. {pillar.title}
                  </h3>
                  <p className="text-xs text-slate-500">{pillar.subtitle}</p>
                </div>
              </div>
              <span className="rounded-md bg-white px-2 py-0.5 text-[11px] font-semibold text-slate-600 ring-1 ring-inset ring-slate-200">
                {pillar.entries.length} parameters
              </span>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-100/80 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                    <th className="w-10 px-3 py-2.5 text-center">#</th>
                    <th className="min-w-[260px] px-3 py-2.5">Parameter / Data</th>
                    <th className="min-w-[130px] px-3 py-2.5">Data Type</th>
                    <th className="min-w-[150px] px-3 py-2.5">Source</th>
                    <th className="w-24 px-3 py-2.5">Origin</th>
                    <th className="min-w-[220px] px-3 py-2.5">Remark (What it is)</th>
                    <th className="w-24 px-3 py-2.5 text-center">Datasets</th>
                    <th className="w-28 px-3 py-2.5 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {pillar.entries.map((entry, idx) => {
                    const isDss = entry.origin === "dss";
                    const linkedCount = linkedMap.get(entry.id)?.length ?? 0;
                    return (
                      <tr
                        key={entry.id}
                        className={isDss ? "bg-rose-50/60 hover:bg-rose-100/60" : "bg-white hover:bg-slate-50"}
                      >
                        <td className="px-3 py-2 text-center font-mono text-[11px] text-slate-400">{idx + 1}</td>
                        <td
                          className={`px-3 py-2 ${entry.isSubParameter ? "pl-7" : "font-semibold"} ${
                            isDss ? "text-rose-900" : "text-slate-900"
                          }`}
                        >
                          {entry.parameter}
                        </td>
                        <td className="px-3 py-2 text-slate-600">{entry.dataType}</td>
                        <td className={`px-3 py-2 font-medium ${isDss ? "text-rose-800" : "text-slate-700"}`}>
                          {entry.source}
                        </td>
                        <td className="px-3 py-2">
                          <span
                            className={`inline-block rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase ${
                              isDss
                                ? "border border-rose-300 bg-rose-100 text-rose-800"
                                : "border border-slate-200 bg-slate-100 text-slate-700"
                            }`}
                          >
                            {isDss ? "SLCR DSS" : "External"}
                          </span>
                        </td>
                        <td className="px-3 py-2 text-slate-600">{entry.remark}</td>
                        <td className="px-3 py-2 text-center">
                          {linkedCount > 0 ? (
                            <button
                              type="button"
                              onClick={() => onViewDatasets(entry)}
                              className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2 py-0.5 text-[11px] font-semibold tabular-nums text-emerald-800 hover:bg-emerald-200"
                            >
                              {linkedCount}
                            </button>
                          ) : (
                            <span className="text-[11px] text-slate-300">0</span>
                          )}
                        </td>
                        <td className="px-3 py-2 text-right">
                          <button
                            type="button"
                            onClick={() => onUploadForEntry(entry)}
                            className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 shadow-sm transition hover:border-sky-400 hover:bg-sky-50 hover:text-sky-800"
                          >
                            <CloudUpload className="h-3 w-3" /> Upload
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>
        ))}
      </div>
    </section>
  );
}
