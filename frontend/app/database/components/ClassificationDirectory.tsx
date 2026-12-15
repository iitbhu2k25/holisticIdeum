"use client";

import { useMemo, useState } from "react";
import { Download, Eye, FileSpreadsheet, FileText, MapPin, Search, Table2, X } from "lucide-react";
import {
  ALL_DICTIONARY_ENTRIES,
  buildDictionaryCsv,
  DATA_DICTIONARY_PILLARS,
  dictionaryFormatBucket,
  type DataOrigin,
  type DictionaryEntry,
  type DictionaryFormatBucket,
} from "../../shared/data-dictionary";
import { saveBlob, type ClipArea } from "../../shared/services/datasetService";
import { canMap, type DbItem } from "../items";
import DownloadMenu from "./DownloadMenu";

type Props = {
  items: DbItem[];
  clipArea: ClipArea | null;
  clipLabel: string;
  onViewOnMap: (item: DbItem) => void;
  onOpenRows: (item: DbItem) => void;
  onOpenDoc: (item: DbItem) => void;
};

const FORMAT_FILTERS: { key: DictionaryFormatBucket | "all"; label: string }[] = [
  { key: "all", label: "All Formats" },
  { key: "table", label: "Table / CSV" },
  { key: "raster", label: "Raster" },
  { key: "vector", label: "Shapefile / Vector" },
  { key: "report", label: "PDF / Design / Text" },
  { key: "model", label: "Model / Live" },
];

export default function ClassificationDirectory({
  items,
  clipArea,
  clipLabel,
  onViewOnMap,
  onOpenRows,
  onOpenDoc,
}: Props) {
  const [pillarFilter, setPillarFilter] = useState<string>("all");
  const [originFilter, setOriginFilter] = useState<"all" | DataOrigin>("all");
  const [formatFilter, setFormatFilter] = useState<DictionaryFormatBucket | "all">("all");
  const [onlyAvailable, setOnlyAvailable] = useState(false);
  const [search, setSearch] = useState("");

  // Map dictionary entry ID -> matching live DbItem(s)
  const linkedByEntry = useMemo(() => {
    const map = new Map<string, DbItem[]>();
    for (const item of items) {
      if (!item.dictionaryEntryId) continue;
      const list = map.get(item.dictionaryEntryId) ?? [];
      list.push(item);
      map.set(item.dictionaryEntryId, list);
    }
    return map;
  }, [items]);

  // Also collect uploaded items that weren't matched to a specific dictionary row, per pillar
  const unmatchedByPillar = useMemo(() => {
    const map = new Map<string, DbItem[]>();
    for (const item of items) {
      if (item.dictionaryEntryId) continue;
      const list = map.get(item.pillarKey) ?? [];
      list.push(item);
      map.set(item.pillarKey, list);
    }
    return map;
  }, [items]);

  const filteredPillars = useMemo(() => {
    const q = search.trim().toLowerCase();
    return DATA_DICTIONARY_PILLARS.filter((p) => pillarFilter === "all" || p.key === pillarFilter)
      .map((p) => {
        const entries = p.entries.filter((e) => {
          if (originFilter !== "all" && e.origin !== originFilter) return false;
          if (formatFilter !== "all" && dictionaryFormatBucket(e.dataType) !== formatFilter) return false;
          if (onlyAvailable && !(linkedByEntry.get(e.id)?.length)) return false;
          if (q) {
            const hay = `${e.parameter} ${e.parentParameter} ${e.dataType} ${e.source} ${e.remark} ${p.title}`.toLowerCase();
            if (!hay.includes(q)) return false;
          }
          return true;
        });
        return { ...p, entries };
      })
      .filter((p) => p.entries.length > 0);
  }, [pillarFilter, originFilter, formatFilter, onlyAvailable, search, linkedByEntry]);

  const visibleEntries = useMemo<DictionaryEntry[]>(
    () => filteredPillars.flatMap((p) => p.entries),
    [filteredPillars],
  );

  const stats = useMemo(() => {
    const total = ALL_DICTIONARY_ENTRIES.length;
    const dss = ALL_DICTIONARY_ENTRIES.filter((e) => e.origin === "dss").length;
    const external = total - dss;
    const linked = ALL_DICTIONARY_ENTRIES.filter((e) => (linkedByEntry.get(e.id)?.length ?? 0) > 0).length;
    return { total, dss, external, linked };
  }, [linkedByEntry]);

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
      available_datasets: (linkedByEntry.get(e.id) ?? []).map((i) => ({
        title: i.title,
        kind: i.kind,
        source: i.source,
      })),
    }));
    saveBlob(
      new Blob([JSON.stringify(payload, null, 2)], { type: "application/json;charset=utf-8;" }),
      "SRMT_DSS_Master_Data_Dictionary.json",
    );
  };

  return (
    <div className="flex h-full flex-col overflow-hidden bg-slate-50">
      {/* Summary & Legend Strip */}
      <div className="border-b border-slate-200 bg-white px-4 py-3">
        <div className="mx-auto flex max-w-[1600px] flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-bold text-slate-900">
              SRMT–DSS Master Data Dictionary &amp; Classification
            </h2>
            <p className="text-xs text-slate-500">
              Small Rivers Management Tool / Decision Support System — SLCR, IIT (BHU).{" "}
              <span className="font-medium text-rose-700">
                Rows highlighted in red are calculated by SLCR DSS (slcrdss.in)
              </span>
              ; all other rows are collected or external data.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center divide-x divide-slate-200 rounded border border-slate-200 bg-slate-50 text-xs">
              <span className="px-2.5 py-1 text-slate-700">
                Total Parameters: <strong>{stats.total}</strong>
              </span>
              <span className="px-2.5 py-1 text-rose-800">
                SLCR DSS: <strong>{stats.dss}</strong>
              </span>
              <span className="px-2.5 py-1 text-slate-700">
                External: <strong>{stats.external}</strong>
              </span>
              <span className="px-2.5 py-1 text-emerald-800">
                Available Files: <strong>{items.length}</strong>
              </span>
            </div>

            <button
              type="button"
              onClick={exportCsv}
              className="inline-flex items-center gap-1.5 rounded border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              <FileSpreadsheet className="h-3.5 w-3.5 text-emerald-700" />
              Export Catalog (CSV)
            </button>
            <button
              type="button"
              onClick={exportJson}
              className="inline-flex items-center gap-1.5 rounded border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              <Download className="h-3.5 w-3.5 text-sky-700" />
              Export JSON
            </button>
          </div>
        </div>
      </div>

      {/* Filter Bar */}
      <div className="border-b border-slate-200 bg-slate-100/80 px-4 py-2.5">
        <div className="mx-auto flex max-w-[1600px] flex-wrap items-center gap-2">
          {/* Pillar Tabs */}
          <div className="flex flex-wrap items-center gap-1">
            <button
              type="button"
              onClick={() => setPillarFilter("all")}
              className={`rounded border px-2.5 py-1 text-xs font-semibold ${
                pillarFilter === "all"
                  ? "border-slate-900 bg-slate-900 text-white"
                  : "border-slate-300 bg-white text-slate-700 hover:bg-slate-50"
              }`}
            >
              All Pillars (7)
            </button>
            {DATA_DICTIONARY_PILLARS.map((p) => (
              <button
                key={p.key}
                type="button"
                onClick={() => setPillarFilter(p.key)}
                className={`inline-flex items-center gap-1.5 rounded border px-2.5 py-1 text-xs font-semibold ${
                  pillarFilter === p.key
                    ? "border-transparent text-white"
                    : "border-slate-300 bg-white text-slate-700 hover:bg-slate-50"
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
            {/* Origin filter */}
            <select
              aria-label="Filter by data origin"
              value={originFilter}
              onChange={(e) => setOriginFilter(e.target.value as "all" | DataOrigin)}
              className="rounded border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700"
            >
              <option value="all">Origin: All</option>
              <option value="dss">SLCR DSS Calculated (Red)</option>
              <option value="external">Collected / External</option>
            </select>

            {/* Format filter */}
            <select
              aria-label="Filter by data type"
              value={formatFilter}
              onChange={(e) => setFormatFilter(e.target.value as DictionaryFormatBucket | "all")}
              className="rounded border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700"
            >
              {FORMAT_FILTERS.map((f) => (
                <option key={f.key} value={f.key}>
                  {f.label}
                </option>
              ))}
            </select>

            {/* Available toggle */}
            <label className="inline-flex cursor-pointer items-center gap-1.5 rounded border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700">
              <input
                type="checkbox"
                checked={onlyAvailable}
                onChange={(e) => setOnlyAvailable(e.target.checked)}
                className="accent-sky-700"
              />
              Uploaded / Live only
            </label>

            {/* Search */}
            <label className="flex items-center gap-1.5 rounded border border-slate-300 bg-white px-2.5 py-1">
              <Search className="h-3.5 w-3.5 text-slate-400" />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Filter parameters, source, remark…"
                className="w-48 bg-transparent text-xs text-slate-800 outline-none"
              />
              {search ? (
                <button
                  type="button"
                  onClick={() => setSearch("")}
                  className="text-slate-400 hover:text-slate-700"
                >
                  <X className="h-3 w-3" />
                </button>
              ) : null}
            </label>
          </div>
        </div>
      </div>

      {/* Classification Tables */}
      <div className="min-h-0 flex-1 overflow-y-auto p-4">
        <div className="mx-auto max-w-[1600px] space-y-5">
          {!filteredPillars.length ? (
            <div className="rounded border border-slate-200 bg-white p-10 text-center text-sm text-slate-500">
              No parameters match the current filters.
            </div>
          ) : null}

          {filteredPillars.map((pillar) => {
            const extraItems = !onlyAvailable && originFilter === "all" && formatFilter === "all" && !search.trim()
              ? (unmatchedByPillar.get(pillar.key) ?? [])
              : [];
            return (
              <section key={pillar.key} className="overflow-hidden rounded border border-slate-300 bg-white">
                {/* Pillar Section Header */}
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-slate-50 px-4 py-2.5">
                  <div className="flex items-center gap-2.5">
                    <span
                      className="flex h-6 w-6 items-center justify-center rounded text-xs font-bold text-white"
                      style={{ background: pillar.color }}
                    >
                      {pillar.number}
                    </span>
                    <div>
                      <h3 className="text-sm font-bold text-slate-900">
                        {pillar.number}. {pillar.title}
                      </h3>
                      <p className="text-xs text-slate-600">{pillar.subtitle}</p>
                    </div>
                  </div>
                  <span className="rounded border border-slate-200 bg-white px-2 py-0.5 text-[11px] font-semibold text-slate-600">
                    {pillar.entries.length} parameters
                  </span>
                </div>

                {/* Tabular Data Dictionary */}
                <div className="overflow-x-auto">
                  <table className="w-full border-collapse text-left text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 bg-slate-100 text-[11px] font-bold uppercase tracking-wider text-slate-600">
                        <th className="w-10 px-3 py-2 text-center">#</th>
                        <th className="min-w-[260px] px-3 py-2">Parameter / Data</th>
                        <th className="min-w-[130px] px-3 py-2">Data Type</th>
                        <th className="min-w-[160px] px-3 py-2">Source</th>
                        <th className="w-28 px-3 py-2">Origin</th>
                        <th className="min-w-[240px] px-3 py-2">Remark (What it is)</th>
                        <th className="min-w-[240px] px-3 py-2">Repository Files &amp; Download</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200">
                      {pillar.entries.map((entry, idx) => {
                        const isDss = entry.origin === "dss";
                        const linked = linkedByEntry.get(entry.id) ?? [];
                        return (
                          <tr
                            key={entry.id}
                            className={
                              isDss
                                ? "bg-rose-50/70 hover:bg-rose-100/60"
                                : "bg-white hover:bg-slate-50"
                            }
                          >
                            <td className="px-3 py-2 text-center font-mono text-[11px] text-slate-400">
                              {idx + 1}
                            </td>
                            <td
                              className={`px-3 py-2 ${
                                entry.isSubParameter ? "pl-7" : "font-semibold"
                              } ${isDss ? "text-rose-900" : "text-slate-900"}`}
                            >
                              {entry.parameter}
                            </td>
                            <td className="px-3 py-2 text-slate-700">{entry.dataType}</td>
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
                            <td className="px-3 py-2">
                              {linked.length ? (
                                <div className="space-y-1">
                                  {linked.map((dsItem) => (
                                    <div
                                      key={dsItem.key}
                                      className="flex flex-wrap items-center justify-between gap-1.5 rounded border border-slate-200 bg-white px-2 py-1"
                                    >
                                      <span className="max-w-[150px] truncate font-medium text-slate-800" title={dsItem.title}>
                                        {dsItem.title}
                                      </span>
                                      <div className="flex items-center gap-1">
                                        {canMap(dsItem) ? (
                                          <button
                                            type="button"
                                            title="View on Map"
                                            onClick={() => onViewOnMap(dsItem)}
                                            className="rounded border border-slate-200 p-1 text-slate-600 hover:bg-slate-100 hover:text-sky-800"
                                          >
                                            <MapPin className="h-3 w-3" />
                                          </button>
                                        ) : null}
                                        {dsItem.kind === "table" || (dsItem.kind === "vector" && dsItem.dataset) ? (
                                          <button
                                            type="button"
                                            title="View Table"
                                            onClick={() => onOpenRows(dsItem)}
                                            className="rounded border border-slate-200 p-1 text-slate-600 hover:bg-slate-100 hover:text-sky-800"
                                          >
                                            <Table2 className="h-3 w-3" />
                                          </button>
                                        ) : null}
                                        {dsItem.kind === "file" ? (
                                          <button
                                            type="button"
                                            title="Preview Document"
                                            onClick={() => onOpenDoc(dsItem)}
                                            className="rounded border border-slate-200 p-1 text-slate-600 hover:bg-slate-100 hover:text-sky-800"
                                          >
                                            <FileText className="h-3 w-3" />
                                          </button>
                                        ) : null}
                                        <DownloadMenu
                                          item={dsItem}
                                          clipArea={clipArea}
                                          clipLabel={clipLabel}
                                          variant="button"
                                        />
                                      </div>
                                    </div>
                                  ))}
                                </div>
                              ) : (
                                <span className="text-[11px] text-slate-400">Cataloged (no file uploaded)</span>
                              )}
                            </td>
                          </tr>
                        );
                      })}

                      {extraItems.map((dsItem) => (
                        <tr key={dsItem.key} className="bg-sky-50/40 hover:bg-sky-50">
                          <td className="px-3 py-2 text-center font-mono text-[11px] text-slate-400">+</td>
                          <td className="px-3 py-2 font-semibold text-slate-900">
                            {dsItem.criterion || dsItem.title}
                          </td>
                          <td className="px-3 py-2 text-slate-700">{dsItem.dataTypeLabel}</td>
                          <td className="px-3 py-2 text-slate-700">{dsItem.sourceLabel}</td>
                          <td className="px-3 py-2">
                            <span className="inline-block rounded border border-slate-200 bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-slate-700">
                              Uploaded
                            </span>
                          </td>
                          <td className="px-3 py-2 text-slate-600">Additional uploaded dataset under {pillar.title}</td>
                          <td className="px-3 py-2">
                            <div className="flex flex-wrap items-center justify-between gap-1.5 rounded border border-slate-200 bg-white px-2 py-1">
                              <span className="max-w-[150px] truncate font-medium text-slate-800" title={dsItem.title}>
                                {dsItem.title}
                              </span>
                              <div className="flex items-center gap-1">
                                {canMap(dsItem) ? (
                                  <button
                                    type="button"
                                    title="View on Map"
                                    onClick={() => onViewOnMap(dsItem)}
                                    className="rounded border border-slate-200 p-1 text-slate-600 hover:bg-slate-100 hover:text-sky-800"
                                  >
                                    <Eye className="h-3 w-3" />
                                  </button>
                                ) : null}
                                {dsItem.kind === "table" || (dsItem.kind === "vector" && dsItem.dataset) ? (
                                  <button
                                    type="button"
                                    title="View Table"
                                    onClick={() => onOpenRows(dsItem)}
                                    className="rounded border border-slate-200 p-1 text-slate-600 hover:bg-slate-100 hover:text-sky-800"
                                  >
                                    <Table2 className="h-3 w-3" />
                                  </button>
                                ) : null}
                                {dsItem.kind === "file" ? (
                                  <button
                                    type="button"
                                    title="Preview Document"
                                    onClick={() => onOpenDoc(dsItem)}
                                    className="rounded border border-slate-200 p-1 text-slate-600 hover:bg-slate-100 hover:text-sky-800"
                                  >
                                    <FileText className="h-3 w-3" />
                                  </button>
                                ) : null}
                                <DownloadMenu
                                  item={dsItem}
                                  clipArea={clipArea}
                                  clipLabel={clipLabel}
                                  variant="button"
                                />
                              </div>
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>
            );
          })}
        </div>
      </div>
    </div>
  );
}
