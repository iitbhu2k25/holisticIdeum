import type { ComponentType } from "react";
import {
  Database,
  File as FileIcon,
  FileArchive,
  FileCode2,
  FileImage,
  FileJson,
  FileSpreadsheet,
  FileText,
  FileType2,
  FolderArchive,
  Globe,
  Grid3x3,
  Layers,
  Presentation,
  Spline,
  Table2,
} from "lucide-react";
import type { DatasetKind } from "../../shared/services/datasetService";

type IconComponent = ComponentType<{ className?: string }>;

export type FileTypeKey =
  | "geotiff"
  | "shapefile"
  | "geojson"
  | "geopackage"
  | "kml"
  | "csv"
  | "excel"
  | "pdf"
  | "word"
  | "powerpoint"
  | "image"
  | "text"
  | "archive"
  | "folder"
  | "raster"
  | "vector"
  | "table"
  | "file";

export type FileTypeMeta = {
  key: FileTypeKey;
  label: string;
  extBadge: string;
  Icon: IconComponent;
  tile: string;
  badge: string;
  category: "spatial" | "tabular" | "document" | "media" | "archive" | "other";
};

const FILE_TYPE_META: Record<FileTypeKey, FileTypeMeta> = {
  geotiff: {
    key: "geotiff",
    label: "GeoTIFF Raster",
    extBadge: "TIF",
    Icon: Grid3x3,
    tile: "bg-amber-50 text-amber-700 ring-amber-200/90",
    badge: "bg-amber-50 text-amber-800 ring-amber-200",
    category: "spatial",
  },
  shapefile: {
    key: "shapefile",
    label: "ESRI Shapefile",
    extBadge: "SHP",
    Icon: Layers,
    tile: "bg-sky-50 text-sky-700 ring-sky-200/90",
    badge: "bg-sky-50 text-sky-800 ring-sky-200",
    category: "spatial",
  },
  geojson: {
    key: "geojson",
    label: "GeoJSON / JSON",
    extBadge: "GEOJSON",
    Icon: FileJson,
    tile: "bg-teal-50 text-teal-700 ring-teal-200/90",
    badge: "bg-teal-50 text-teal-800 ring-teal-200",
    category: "spatial",
  },
  geopackage: {
    key: "geopackage",
    label: "GeoPackage",
    extBadge: "GPKG",
    Icon: Database,
    tile: "bg-indigo-50 text-indigo-700 ring-indigo-200/90",
    badge: "bg-indigo-50 text-indigo-800 ring-indigo-200",
    category: "spatial",
  },
  kml: {
    key: "kml",
    label: "KML / KMZ",
    extBadge: "KML",
    Icon: Globe,
    tile: "bg-emerald-50 text-emerald-700 ring-emerald-200/90",
    badge: "bg-emerald-50 text-emerald-800 ring-emerald-200",
    category: "spatial",
  },
  csv: {
    key: "csv",
    label: "CSV Spreadsheet",
    extBadge: "CSV",
    Icon: FileSpreadsheet,
    tile: "bg-violet-50 text-violet-700 ring-violet-200/90",
    badge: "bg-violet-50 text-violet-800 ring-violet-200",
    category: "tabular",
  },
  excel: {
    key: "excel",
    label: "Excel Workbook",
    extBadge: "XLSX",
    Icon: Table2,
    tile: "bg-green-50 text-green-700 ring-green-200/90",
    badge: "bg-green-50 text-green-800 ring-green-200",
    category: "tabular",
  },
  pdf: {
    key: "pdf",
    label: "PDF Document",
    extBadge: "PDF",
    Icon: FileText,
    tile: "bg-rose-50 text-rose-700 ring-rose-200/90",
    badge: "bg-rose-50 text-rose-800 ring-rose-200",
    category: "document",
  },
  word: {
    key: "word",
    label: "Word Document",
    extBadge: "DOCX",
    Icon: FileType2,
    tile: "bg-blue-50 text-blue-700 ring-blue-200/90",
    badge: "bg-blue-50 text-blue-800 ring-blue-200",
    category: "document",
  },
  powerpoint: {
    key: "powerpoint",
    label: "Presentation",
    extBadge: "PPTX",
    Icon: Presentation,
    tile: "bg-orange-50 text-orange-700 ring-orange-200/90",
    badge: "bg-orange-50 text-orange-800 ring-orange-200",
    category: "document",
  },
  image: {
    key: "image",
    label: "Image File",
    extBadge: "IMG",
    Icon: FileImage,
    tile: "bg-fuchsia-50 text-fuchsia-700 ring-fuchsia-200/90",
    badge: "bg-fuchsia-50 text-fuchsia-800 ring-fuchsia-200",
    category: "media",
  },
  text: {
    key: "text",
    label: "Text / Code",
    extBadge: "TXT",
    Icon: FileCode2,
    tile: "bg-slate-100 text-slate-700 ring-slate-200/90",
    badge: "bg-slate-100 text-slate-700 ring-slate-200",
    category: "document",
  },
  archive: {
    key: "archive",
    label: "Compressed Archive",
    extBadge: "ZIP",
    Icon: FileArchive,
    tile: "bg-yellow-50 text-yellow-800 ring-yellow-300/80",
    badge: "bg-yellow-50 text-yellow-800 ring-yellow-300",
    category: "archive",
  },
  folder: {
    key: "folder",
    label: "Shapefile Folder",
    extBadge: "DIR",
    Icon: FolderArchive,
    tile: "bg-sky-50 text-sky-700 ring-sky-200/90",
    badge: "bg-sky-50 text-sky-800 ring-sky-200",
    category: "spatial",
  },
  raster: {
    key: "raster",
    label: "Raster Layer",
    extBadge: "RASTER",
    Icon: Grid3x3,
    tile: "bg-amber-50 text-amber-700 ring-amber-200/90",
    badge: "bg-amber-50 text-amber-800 ring-amber-200",
    category: "spatial",
  },
  vector: {
    key: "vector",
    label: "Vector Layer",
    extBadge: "VECTOR",
    Icon: Spline,
    tile: "bg-sky-50 text-sky-700 ring-sky-200/90",
    badge: "bg-sky-50 text-sky-800 ring-sky-200",
    category: "spatial",
  },
  table: {
    key: "table",
    label: "Tabular Data",
    extBadge: "TABLE",
    Icon: Table2,
    tile: "bg-violet-50 text-violet-700 ring-violet-200/90",
    badge: "bg-violet-50 text-violet-800 ring-violet-200",
    category: "tabular",
  },
  file: {
    key: "file",
    label: "Document",
    extBadge: "FILE",
    Icon: FileIcon,
    tile: "bg-slate-100 text-slate-600 ring-slate-200/90",
    badge: "bg-slate-100 text-slate-700 ring-slate-200",
    category: "other",
  },
};

function extractExt(filename?: string | null): string {
  if (!filename) return "";
  const clean = filename.split(/[?#]/)[0].trim();
  const base = clean.split(/[/\\]/).pop() || clean;
  const idx = base.lastIndexOf(".");
  if (idx <= 0 || idx === base.length - 1) return "";
  return base.slice(idx + 1).toLowerCase();
}

export function getFileTypeMeta(
  filename?: string | null,
  kind?: DatasetKind,
  sourceFormat?: string | null,
  isFolder?: boolean,
): FileTypeMeta {
  const fmt = (sourceFormat || "").toLowerCase().trim();
  const ext = extractExt(filename);

  if (isFolder) {
    return { ...FILE_TYPE_META.folder, label: "Shapefile Folder", extBadge: "SHP DIR" };
  }

  // Prefer explicit spatial source_format when available (e.g. shapefile uploaded as .zip).
  if (fmt.includes("shapefile") || fmt === "shp") {
    return FILE_TYPE_META.shapefile;
  }
  if (fmt.includes("geotiff") || fmt === "tif" || fmt === "tiff") {
    return FILE_TYPE_META.geotiff;
  }
  if (fmt.includes("geojson")) {
    return FILE_TYPE_META.geojson;
  }
  if (fmt.includes("gpkg") || fmt.includes("geopackage")) {
    return FILE_TYPE_META.geopackage;
  }
  if (fmt === "kml" || fmt === "kmz") {
    return { ...FILE_TYPE_META.kml, extBadge: fmt.toUpperCase() };
  }

  // Match by file extension.
  if (["tif", "tiff", "geotiff", "img", "asc", "dem", "vrt"].includes(ext)) {
    return { ...FILE_TYPE_META.geotiff, extBadge: ext === "tiff" ? "TIF" : ext.toUpperCase() };
  }
  if (["shp", "shx", "dbf", "prj", "cpg"].includes(ext)) {
    return { ...FILE_TYPE_META.shapefile, extBadge: ext.toUpperCase() };
  }
  if (ext === "geojson") return FILE_TYPE_META.geojson;
  if (ext === "json") return { ...FILE_TYPE_META.geojson, label: "JSON Data", extBadge: "JSON" };
  if (ext === "gpkg") return FILE_TYPE_META.geopackage;
  if (ext === "kml" || ext === "kmz") {
    return { ...FILE_TYPE_META.kml, extBadge: ext.toUpperCase() };
  }
  if (ext === "csv" || ext === "tsv") {
    return { ...FILE_TYPE_META.csv, extBadge: ext.toUpperCase() };
  }
  if (["xlsx", "xls", "ods"].includes(ext)) {
    return { ...FILE_TYPE_META.excel, extBadge: ext.toUpperCase() };
  }
  if (ext === "pdf") return FILE_TYPE_META.pdf;
  if (["doc", "docx", "odt", "rtf"].includes(ext)) {
    return { ...FILE_TYPE_META.word, extBadge: ext.toUpperCase() };
  }
  if (["ppt", "pptx", "odp"].includes(ext)) {
    return { ...FILE_TYPE_META.powerpoint, extBadge: ext.toUpperCase() };
  }
  if (["png", "jpg", "jpeg", "webp", "gif", "svg", "bmp"].includes(ext)) {
    return { ...FILE_TYPE_META.image, extBadge: ext === "jpeg" ? "JPG" : ext.toUpperCase() };
  }
  if (["txt", "md", "log", "xml", "yaml", "yml", "py", "sql"].includes(ext)) {
    return { ...FILE_TYPE_META.text, extBadge: ext.toUpperCase() };
  }
  if (["zip", "rar", "7z", "tar", "gz"].includes(ext)) {
    if (kind === "vector") {
      return { ...FILE_TYPE_META.shapefile, label: "Shapefile (.zip)", extBadge: "SHP ZIP" };
    }
    return { ...FILE_TYPE_META.archive, extBadge: ext.toUpperCase() };
  }

  // Fallback by dataset kind.
  if (kind) {
    const base = FILE_TYPE_META[kind];
    if (ext && ext.length <= 6) {
      return { ...base, extBadge: ext.toUpperCase() };
    }
    return base;
  }

  if (ext && ext.length <= 6) {
    return { ...FILE_TYPE_META.file, extBadge: ext.toUpperCase() };
  }
  return FILE_TYPE_META.file;
}

/** Square colored tile icon representing the exact file format (GeoTIFF, SHP, GeoJSON, GPKG, KML, CSV, XLSX, PDF, DOCX, PPTX, IMG, ZIP, ...). */
export function FileTypeIcon({
  filename,
  kind,
  sourceFormat,
  isFolder,
  size = "md",
}: {
  filename?: string | null;
  kind?: DatasetKind;
  sourceFormat?: string | null;
  isFolder?: boolean;
  size?: "sm" | "md" | "lg";
}) {
  const meta = getFileTypeMeta(filename, kind, sourceFormat, isFolder);
  const { Icon, tile, label } = meta;
  const box =
    size === "sm"
      ? "h-7 w-7 rounded-md"
      : size === "lg"
        ? "h-11 w-11 rounded-xl"
        : "h-9 w-9 rounded-lg";
  const icon = size === "sm" ? "h-3.5 w-3.5" : size === "lg" ? "h-5 w-5" : "h-4 w-4";

  return (
    <span
      title={label}
      className={`inline-flex shrink-0 items-center justify-center ring-1 ring-inset ${box} ${tile}`}
    >
      <Icon className={icon} />
    </span>
  );
}

/** Compact pill showing file-type icon + uppercase format label (e.g. TIF, SHP, CSV, PDF, DOCX). */
export function FileTypeBadge({
  filename,
  kind,
  sourceFormat,
  isFolder,
}: {
  filename?: string | null;
  kind?: DatasetKind;
  sourceFormat?: string | null;
  isFolder?: boolean;
}) {
  const meta = getFileTypeMeta(filename, kind, sourceFormat, isFolder);
  const { Icon, badge, extBadge, label } = meta;

  return (
    <span
      title={label}
      className={`inline-flex items-center gap-1 whitespace-nowrap rounded-md px-1.5 py-0.5 font-mono text-[10px] font-semibold tracking-wide ring-1 ring-inset ${badge}`}
    >
      <Icon className="h-3 w-3 shrink-0" />
      {extBadge}
    </span>
  );
}

/** Visual multi-icon strip of all supported upload formats. */
export const SUPPORTED_FORMAT_CHIPS: { key: FileTypeKey; short: string; label: string }[] = [
  { key: "geotiff", short: "TIF", label: "GeoTIFF Raster" },
  { key: "shapefile", short: "SHP", label: "Shapefile (.zip / folder)" },
  { key: "geojson", short: "GeoJSON", label: "GeoJSON" },
  { key: "geopackage", short: "GPKG", label: "GeoPackage" },
  { key: "kml", short: "KML", label: "KML / KMZ" },
  { key: "csv", short: "CSV", label: "CSV Spreadsheet" },
  { key: "excel", short: "XLSX", label: "Excel Workbook" },
  { key: "pdf", short: "PDF", label: "PDF Document" },
  { key: "word", short: "DOCX", label: "Word Document" },
  { key: "powerpoint", short: "PPTX", label: "Presentation" },
  { key: "image", short: "IMG", label: "Images (PNG/JPG)" },
  { key: "text", short: "TXT", label: "Text / Notes" },
  { key: "archive", short: "ZIP", label: "Compressed Archive" },
];

export function FormatIconChip({ typeKey, short, label }: { typeKey: FileTypeKey; short: string; label: string }) {
  const meta = FILE_TYPE_META[typeKey];
  const { Icon, badge } = meta;
  return (
    <span
      title={label}
      className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-[10px] font-semibold ring-1 ring-inset ${badge}`}
    >
      <Icon className="h-3 w-3 shrink-0" />
      {short}
    </span>
  );
}
