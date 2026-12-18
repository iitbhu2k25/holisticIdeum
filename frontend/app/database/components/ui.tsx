// Small building blocks shared by the Database page and the data uploader.
import type { ComponentType, ReactNode } from "react";
import { FileText, Grid3x3, Spline, Table2 } from "lucide-react";
import type { DatasetKind } from "../../shared/services/datasetService";

type Icon = ComponentType<{ className?: string }>;

export const KIND_STYLE: Record<DatasetKind, { tile: string; badge: string; Icon: Icon }> = {
  raster: { tile: "bg-amber-100 text-amber-700 ring-amber-200", badge: "bg-amber-50 text-amber-800 ring-amber-200", Icon: Grid3x3 },
  vector: { tile: "bg-sky-100 text-sky-700 ring-sky-200", badge: "bg-sky-50 text-sky-800 ring-sky-200", Icon: Spline },
  table: { tile: "bg-violet-100 text-violet-700 ring-violet-200", badge: "bg-violet-50 text-violet-800 ring-violet-200", Icon: Table2 },
  file: { tile: "bg-slate-100 text-slate-600 ring-slate-200", badge: "bg-slate-50 text-slate-700 ring-slate-200", Icon: FileText },
};

/** Square icon tile for a data type. */
export function KindIcon({ kind, size = "md" }: { kind: DatasetKind; size?: "sm" | "md" | "lg" }) {
  const { tile, Icon } = KIND_STYLE[kind];
  const box = size === "sm" ? "h-7 w-7 rounded-md" : size === "lg" ? "h-11 w-11 rounded-xl" : "h-9 w-9 rounded-lg";
  const icon = size === "lg" ? "h-5 w-5" : "h-4 w-4";
  return (
    <span className={`inline-flex shrink-0 items-center justify-center ring-1 ring-inset ${box} ${tile}`}>
      <Icon className={icon} />
    </span>
  );
}

/** Category name in a chip tinted with the category colour. */
export function CategoryChip({ label, color }: { label: string; color: string }) {
  return (
    <span
      className="inline-flex max-w-full items-center gap-1.5 whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-medium"
      style={{ background: `${color}14`, color, boxShadow: `inset 0 0 0 1px ${color}33` }}
    >
      <span className="h-1.5 w-1.5 shrink-0 rounded-full" style={{ background: color }} />
      <span className="truncate">{label}</span>
    </span>
  );
}

/** Number card at the top of a page; clickable when it doubles as a filter. */
export function StatCard({
  icon: Icon, label, value, hint, tone, active, onClick,
}: {
  icon: Icon;
  label: string;
  value: ReactNode;
  hint?: ReactNode;
  /** classes for the icon tile, e.g. "bg-sky-100 text-sky-700" */
  tone: string;
  active?: boolean;
  onClick?: () => void;
}) {
  const body = (
    <>
      <span className={`inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${tone}`}>
        <Icon className="h-5 w-5" />
      </span>
      <span className="min-w-0 text-left">
        <span className="block text-xs font-medium text-slate-500">{label}</span>
        <span className="block text-2xl font-semibold leading-tight tracking-tight text-slate-900 tabular-nums">{value}</span>
        {hint ? <span className="block truncate text-[11px] text-slate-400">{hint}</span> : null}
      </span>
    </>
  );
  const frame = `flex items-center gap-3 rounded-2xl border bg-white p-4 shadow-sm transition ${
    active ? "border-sky-500 ring-2 ring-sky-500/20" : "border-slate-200"
  }`;
  return onClick ? (
    <button type="button" aria-pressed={active} onClick={onClick} className={`${frame} hover:-translate-y-0.5 hover:shadow-md`}>
      {body}
    </button>
  ) : (
    <div className={frame}>{body}</div>
  );
}

/** Pill-shaped segmented control. */
export function Segmented<T extends string>({
  value, options, onChange, label,
}: {
  value: T;
  options: { value: T; label: ReactNode; title?: string }[];
  onChange: (v: T) => void;
  label: string;
}) {
  return (
    <div role="radiogroup" aria-label={label} className="inline-flex shrink-0 rounded-lg bg-slate-100 p-0.5 ring-1 ring-inset ring-slate-200">
      {options.map((o) => {
        const on = o.value === value;
        return (
          <button key={o.value} type="button" role="radio" aria-checked={on} title={o.title} onClick={() => onChange(o.value)}
            className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-md px-2.5 py-1.5 text-xs font-medium transition ${
              on ? "bg-white text-slate-900 shadow-sm ring-1 ring-slate-200" : "text-slate-500 hover:text-slate-800"
            }`}>
            {o.label}
          </button>
        );
      })}
    </div>
  );
}

export const formatDate = (iso: string) =>
  new Date(iso).toLocaleDateString(undefined, { day: "2-digit", month: "short", year: "numeric" });
