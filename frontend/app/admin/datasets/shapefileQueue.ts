export const MAX_UPLOAD_BYTES = 1024 ** 3;
export const SHP_REQUIRED_EXTS = [".cpg", ".dbf", ".shp", ".prj", ".shx"] as const;
export const SHP_COMPANION_EXTS = new Set<string>([
  ...SHP_REQUIRED_EXTS,
  ".sbn",
  ".sbx",
  ".qpj",
  ".xml",
  ".fix",
  ".aih",
  ".ain",
  ".atx",
  ".mxs",
]);

/** Allowed single-file extensions (kept in sync with backend upload_validator.ALLOWED_SINGLE_EXTS). */
export const ALLOWED_UPLOAD_EXTS = new Set<string>([
  ".tif", ".tiff",
  ".zip", ".geojson", ".json", ".gpkg", ".kml", ".kmz",
  ".csv", ".tsv", ".xlsx", ".xls", ".ods",
  ".pdf", ".doc", ".docx", ".odt", ".rtf",
  ".ppt", ".pptx", ".odp",
  ".png", ".jpg", ".jpeg", ".gif", ".webp", ".bmp",
  ".txt", ".md", ".xml",
]);

/** Executable / script / active-web extensions blocked anywhere, including double extensions. */
export const BLOCKED_UPLOAD_EXTS = new Set<string>([
  ".exe", ".dll", ".so", ".dylib", ".com", ".msi", ".msp", ".scr", ".pif", ".sys", ".drv",
  ".sh", ".bash", ".zsh", ".csh", ".ksh", ".bat", ".cmd", ".ps1", ".psm1", ".vbs", ".vbe",
  ".js", ".mjs", ".cjs", ".jsx", ".ts", ".tsx", ".jse", ".wsf", ".wsh", ".hta",
  ".php", ".php3", ".php4", ".php5", ".phtml", ".phar",
  ".py", ".pyc", ".pyo", ".pyd", ".rb", ".pl", ".cgi", ".asp", ".aspx", ".jsp", ".jspx",
  ".html", ".htm", ".xhtml", ".shtml", ".svg", ".svgz", ".swf",
  ".jar", ".war", ".ear", ".class", ".elf", ".bin", ".apk", ".ipa", ".deb", ".rpm",
  ".reg", ".lnk", ".url", ".scf", ".iso", ".img", ".dmg", ".app", ".run",
]);

export const UPLOAD_ACCEPT_ATTR = [
  ...Array.from(ALLOWED_UPLOAD_EXTS),
  ...SHP_REQUIRED_EXTS,
].join(",");

export type QueueItem = {
  key: string;
  files: File[];
  name: string;
  size: number;
  kindNote?: string;
  progress: number;
  bytesUploaded?: number;
  speedBps?: number;
  etaSeconds?: number;
  chunkLabel?: string;
  state: "waiting" | "uploading" | "done" | "duplicate" | "error";
  message?: string;
};

/** Client-side filename/extension/double-extension pre-validation (server enforces magic bytes & zip safety too). */
export function validateUploadFilename(filename: string, isShapefilePart = false): string | undefined {
  const clean = filename.replace(/\\/g, "/").split("/").pop()?.trim() || "";
  if (!clean || clean === "." || clean === "..") return "Invalid filename";

  const lower = clean.toLowerCase();
  const baseForSplit = lower.endsWith(".shp.xml") ? clean.slice(0, -8) : clean;
  const parts = baseForSplit.split(".");
  if (parts.length > 2) {
    for (const seg of parts.slice(1, -1)) {
      const candidate = `.${seg.toLowerCase()}`;
      if (BLOCKED_UPLOAD_EXTS.has(candidate)) {
        return `Blocked suspicious double extension (${candidate}) in "${clean}"`;
      }
    }
  }

  const { ext } = splitShpName({ name: clean });
  if (!ext) return `File "${clean}" must have a supported extension`;
  if (BLOCKED_UPLOAD_EXTS.has(ext)) return `File type "${ext}" is blocked for security reasons`;
  if (isShapefilePart) {
    if (!SHP_COMPANION_EXTS.has(ext)) return `Unsupported shapefile component "${clean}" (${ext})`;
    return undefined;
  }
  if ((SHP_REQUIRED_EXTS as readonly string[]).includes(ext) || ext === ".sbn" || ext === ".sbx") {
    return "Shapefile must be uploaded as a .zip, or drop the complete folder (.cpg, .dbf, .shp, .prj, .shx)";
  }
  if (!ALLOWED_UPLOAD_EXTS.has(ext)) {
    return `Unsupported file type "${ext}". Supported: GeoTIFF, SHP/ZIP, GeoJSON, GPKG, KML, CSV, XLSX, PDF, Office docs, images, TXT.`;
  }
  return undefined;
}

export function splitShpName(file: Pick<File, "name"> & { webkitRelativePath?: string }): { dir: string; stem: string; ext: string } {
  const rel = file.webkitRelativePath || "";
  const dir = rel.includes("/") ? rel.slice(0, rel.lastIndexOf("/")) : "";
  const lower = file.name.toLowerCase();
  if (lower.endsWith(".shp.xml")) return { dir, stem: file.name.slice(0, -8), ext: ".xml" };
  const dot = file.name.lastIndexOf(".");
  return dot > 0 ? { dir, stem: file.name.slice(0, dot), ext: file.name.slice(dot).toLowerCase() } : { dir, stem: file.name, ext: "" };
}

/** Group shapefile components (.cpg, .dbf, .shp, .prj, .shx) into one queue item and validate completeness & file type. */
export function buildUploadQueueItems(rawFiles: File[]): QueueItem[] {
  const shpGroups = new Map<string, { stem: string; files: File[] }>();
  const singles: File[] = [];

  for (const file of rawFiles) {
    const { dir, stem, ext } = splitShpName(file);
    if (SHP_COMPANION_EXTS.has(ext) && ext !== ".xml") {
      const gKey = `${dir}::${stem.toLowerCase()}`;
      const g = shpGroups.get(gKey) ?? { stem, files: [] };
      g.files.push(file);
      shpGroups.set(gKey, g);
    } else {
      singles.push(file);
    }
  }

  const remainingSingles: File[] = [];
  for (const file of singles) {
    const { dir, stem, ext } = splitShpName(file);
    const gKey = `${dir}::${stem.toLowerCase()}`;
    if (ext === ".xml" && shpGroups.has(gKey)) {
      shpGroups.get(gKey)!.files.push(file);
    } else {
      remainingSingles.push(file);
    }
  }

  const items: QueueItem[] = [];
  for (const [gKey, group] of shpGroups) {
    const exts = new Set(group.files.map((f) => splitShpName(f).ext));
    const missing = SHP_REQUIRED_EXTS.filter((req) => !exts.has(req));
    const totalSize = group.files.reduce((sum, f) => sum + f.size, 0);
    const shpFile = group.files.find((f) => splitShpName(f).ext === ".shp");
    const displayName = shpFile ? shpFile.name : `${group.stem}.shp`;
    const partError = group.files.map((f) => validateUploadFilename(f.name, true)).find(Boolean);
    const errorMsg = missing.length
      ? `Missing ${missing.join(", ")} — upload a .zip or include .cpg, .dbf, .shp, .prj, and .shx in one folder`
      : partError
        ? partError
        : totalSize > MAX_UPLOAD_BYTES
          ? "Larger than the 1 GB limit"
          : undefined;
    items.push({
      key: `shp-${gKey}-${totalSize}`,
      files: group.files,
      name: displayName,
      size: totalSize,
      kindNote: `Shapefile folder · ${group.files.length} files`,
      progress: 0,
      state: errorMsg ? "error" : "waiting",
      message: errorMsg,
    });
  }

  for (const file of remainingSingles) {
    const typeError = validateUploadFilename(file.name, false);
    const sizeError = file.size > MAX_UPLOAD_BYTES ? "Larger than the 1 GB limit" : file.size === 0 ? "File is empty" : undefined;
    const errorMsg = typeError || sizeError;
    items.push({
      key: `${file.name}-${file.size}-${file.lastModified}`,
      files: [file],
      name: file.name,
      size: file.size,
      progress: 0,
      state: errorMsg ? "error" : "waiting",
      message: errorMsg,
    });
  }

  return items;
}

/** Only the Data Admin who uploaded a dataset is allowed to delete it. */
export function canDeleteDataset(
  user: { id: number; email: string; role?: string } | null | undefined,
  ds: { uploaded_by_id?: number | null; uploaded_by?: string | null },
): boolean {
  if (!user || user.role !== "superuser") return false;
  if (ds.uploaded_by_id != null) return ds.uploaded_by_id === user.id;
  return !!ds.uploaded_by && ds.uploaded_by.toLowerCase() === user.email.toLowerCase();
}
