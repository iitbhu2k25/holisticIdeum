"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import "leaflet/dist/leaflet.css";
import { AlertTriangle, ArrowLeft, BookOpen, CloudUpload, Database, RefreshCw, Rows3 } from "lucide-react";
import { RowsDialog } from "../shared/components/DatasetCatalog";
import { useAuth } from "../shared/auth/useAuth";
import { useDatabaseItems } from "./useDatabaseItems";
import type { DbItem } from "./items";
import DatasetTable from "./components/DatasetTable";
import MapWorkspace from "./components/MapWorkspace";
import DocumentViewer from "./components/DocumentViewer";
import ClassificationDirectory from "./components/ClassificationDirectory";

type Tab = "data" | "dictionary";

const TABS = [
  { key: "data", label: "Data", Icon: Rows3 },
  { key: "dictionary", label: "Data dictionary", Icon: BookOpen },
] as const;

export default function DatabaseModule() {
  const router = useRouter();
  const { user } = useAuth();
  const goBack = () => {
    if (user?.role === "superuser") router.push("/admin/datasets");
    else if (typeof window !== "undefined" && window.history.length > 1) router.back();
    else router.push("/homepage");
  };
  const { items, loading, uploadError, layerError, refresh } = useDatabaseItems();
  const [tab, setTab] = useState<Tab>("data");
  /** item the map was opened for; the map is only mounted while this is set */
  const [mapItem, setMapItem] = useState<DbItem | null>(null);
  const [docFor, setDocFor] = useState<DbItem | null>(null);
  const [rowsFor, setRowsFor] = useState<DbItem | null>(null);

  return (
    <div className="min-h-[calc(100vh-96px)] bg-slate-50">
      {mapItem ? (
        <div className="flex h-[calc(100vh-96px)] min-h-[620px] flex-col">
          <MapWorkspace items={items} initialItem={mapItem} onBack={() => setMapItem(null)} onOpenRows={setRowsFor} />
        </div>
      ) : null}

      {/* kept mounted behind the map so search, filters and page are still there on the way back */}
      <div className={mapItem ? "hidden" : undefined}>
        <header className="relative overflow-hidden border-b border-slate-200 bg-white">
          {/* faint grid behind the title */}
          <div aria-hidden className="pointer-events-none absolute inset-0 opacity-60 [background-image:linear-gradient(#e2e8f0_1px,transparent_1px),linear-gradient(90deg,#e2e8f0_1px,transparent_1px)] [background-size:28px_28px] [mask-image:linear-gradient(to_bottom,black,transparent)]" />
          <div className="relative mx-auto max-w-[1600px] px-4 pt-6 sm:px-6">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div className="flex items-center gap-4">
                <span className="inline-flex h-12 w-12 items-center justify-center rounded-2xl bg-gradient-to-br from-sky-600 to-indigo-700 text-white shadow-lg shadow-sky-700/20">
                  <Database className="h-6 w-6" />
                </span>
                <div>
                  <p className="text-xs font-medium uppercase tracking-wider text-sky-700">Data catalogue</p>
                  <h1 className="text-2xl font-semibold tracking-tight text-slate-900">Database</h1>
                  <p className="mt-0.5 text-sm text-slate-500">Search, preview on the map and download river data for the study area.</p>
                </div>
              </div>
              <div className="flex items-center gap-2">
                <button type="button" onClick={goBack}
                  className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-sm font-medium text-slate-700 shadow-sm transition hover:bg-slate-50">
                  <ArrowLeft className="h-4 w-4" /> Back
                </button>
                <button type="button" onClick={refresh} disabled={loading}
                  className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-sm font-medium text-slate-700 shadow-sm transition hover:bg-slate-50 disabled:opacity-60">
                  <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} /> Refresh
                </button>
                {user?.role === "superuser" ? (
                  <Link href="/admin/datasets"
                    className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-3.5 py-2 text-sm font-semibold text-white shadow-sm transition hover:bg-slate-800">
                    <CloudUpload className="h-4 w-4" /> Upload data
                  </Link>
                ) : null}
              </div>
            </div>
            <div className="mt-5 flex gap-1" role="tablist" aria-label="Database views">
              {TABS.map(({ key, label, Icon }) => (
                <button key={key} type="button" role="tab" aria-selected={tab === key} onClick={() => setTab(key)}
                  className={`-mb-px inline-flex items-center gap-2 border-b-2 px-3 pb-3 pt-1 text-sm font-medium transition ${
                    tab === key ? "border-sky-600 text-slate-900" : "border-transparent text-slate-500 hover:text-slate-800"
                  }`}>
                  <Icon className="h-4 w-4" /> {label}
                </button>
              ))}
            </div>
          </div>
        </header>

        <div className="mx-auto max-w-[1600px] px-4 py-6 sm:px-6">
          {[uploadError && `Data could not be loaded: ${uploadError}`, layerError && `Map layers could not be loaded: ${layerError}`]
            .filter(Boolean).map((msg) => (
              <p key={msg as string} role="alert" className="mb-4 flex items-center gap-2 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
                <AlertTriangle className="h-4 w-4 shrink-0" /> {msg}
              </p>
            ))}

          <div className={tab === "data" ? undefined : "hidden"}>
            <DatasetTable items={items} loading={loading} onViewOnMap={setMapItem} onOpenRows={setRowsFor} onOpenDoc={setDocFor} />
          </div>
          {tab === "dictionary" ? (
            <div className="h-[calc(100vh-260px)] min-h-[560px] overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
              <ClassificationDirectory items={items} clipArea={null} clipLabel="" onViewOnMap={setMapItem} onOpenRows={setRowsFor} onOpenDoc={setDocFor} />
            </div>
          ) : null}
        </div>
      </div>

      {docFor?.dataset ? <DocumentViewer dataset={docFor.dataset} onClose={() => setDocFor(null)} /> : null}
      {rowsFor?.dataset ? <RowsDialog dataset={rowsFor.dataset} onClose={() => setRowsFor(null)} /> : null}
    </div>
  );
}
