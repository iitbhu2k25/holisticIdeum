"use client";

import Link from 'next/link';
import {
  Activity, ArrowRight, Database, Droplets, Factory, MapPin, Waves,
} from 'lucide-react';

const DATA_LINKS = [
  { title: 'River stretches', icon: Waves, href: '/nirmal-ganga/river-stretches-information', image: '/river1.png' },
  { title: 'Water quality', icon: Droplets, href: '/nirmal-ganga/river-water-quality', image: '/image_11.jpeg' },
  { title: 'Discharge', icon: Activity, href: '/aviral-ganga/river-discharge-assessment', image: '/river7.png' },
  { title: 'Sewage load', icon: MapPin, href: '/nirmal-ganga/sewage-load-estimation', image: '/river2.png' },
  { title: 'STP status', icon: Factory, href: '/nirmal-ganga/stp-status-and-sewage-gap', image: '/image_9.jpeg' },
  { title: 'Dashboard', icon: Database, href: '/dashboard', image: '/dash.png' },
];

export default function HomePage() {
  return (
    <div className="bg-white">
      {/* ── hero ── */}
      <section className="relative isolate overflow-hidden">
        <img src="/river3.png" alt="" className="absolute inset-0 -z-10 h-full w-full object-cover" />
        <div className="absolute inset-0 -z-10 bg-gradient-to-r from-slate-950/90 via-slate-900/70 to-slate-900/20" />
        <div className="mx-auto flex min-h-[520px] max-w-6xl flex-col justify-center px-6 py-20">
          <p className="mb-3 text-sm font-semibold uppercase tracking-[0.2em] text-sky-300">Smart Laboratory on Clean Rivers</p>
          <h1 className="max-w-2xl text-4xl font-extrabold leading-tight text-white md:text-6xl">
            Holistic River Management
          </h1>
          <p className="mt-4 max-w-xl text-lg text-slate-200">
            One map for river health: flow, water quality, people, economy, knowledge and ecology, analysed zone by zone.
          </p>
          <div className="mt-8 flex flex-wrap gap-3">
            <Link href="/holistic" className="inline-flex items-center gap-2 rounded-xl bg-sky-500 px-5 py-3 font-semibold text-white shadow-lg hover:bg-sky-400">
              Open Holistic module <ArrowRight className="h-4 w-4" />
            </Link>
          </div>
        </div>
      </section>

      {/* ── quick data links ── */}
      <section className="mx-auto max-w-6xl px-6 py-16">
        <div className="mb-8 flex flex-wrap items-end justify-between gap-3">
          <h2 className="text-2xl font-bold text-slate-900 md:text-3xl">Explore the data</h2>
          <Link href="/data-access" className="inline-flex items-center gap-1 text-sm font-semibold text-sky-700 hover:text-sky-900">
            All data access <ArrowRight className="h-4 w-4" />
          </Link>
        </div>
        <div className="grid grid-cols-2 gap-4 md:grid-cols-3 lg:grid-cols-6">
          {DATA_LINKS.map((d) => (
            <Link key={d.title} href={d.href} className="group overflow-hidden rounded-2xl border border-slate-200 transition hover:shadow-lg">
              <div className="h-24 overflow-hidden bg-slate-100">
                <img src={d.image} alt="" className="h-full w-full object-cover transition duration-500 group-hover:scale-105" />
              </div>
              <div className="flex items-center gap-2 p-3">
                <d.icon className="h-4 w-4 shrink-0 text-sky-700" />
                <span className="text-sm font-semibold text-slate-800">{d.title}</span>
              </div>
            </Link>
          ))}
        </div>
      </section>
    </div>
  );
}
