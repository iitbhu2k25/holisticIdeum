"use client";

import dynamic from "next/dynamic";

// Leaflet touches `window`, so the viewer only renders in the browser.
const DatabaseModule = dynamic(() => import("./DatabaseModule"), {
  ssr: false,
  loading: () => <p className="p-8 text-center text-sm text-slate-500">Loading database…</p>,
});

export default function DatabasePage() {
  return <DatabaseModule />;
}
