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

export type QueueItem = {
  key: string;
  files: File[];
  name: string;
  size: number;
  kindNote?: string;
  progress: number;
  state: "waiting" | "uploading" | "done" | "duplicate" | "error";
  message?: string;
};

export function splitShpName(file: Pick<File, "name"> & { webkitRelativePath?: string }): { dir: string; stem: string; ext: string } {
  const rel = file.webkitRelativePath || "";
  const dir = rel.includes("/") ? rel.slice(0, rel.lastIndexOf("/")) : "";
  const lower = file.name.toLowerCase();
  if (lower.endsWith(".shp.xml")) return { dir, stem: file.name.slice(0, -8), ext: ".xml" };
  const dot = file.name.lastIndexOf(".");
  return dot > 0 ? { dir, stem: file.name.slice(0, dot), ext: file.name.slice(dot).toLowerCase() } : { dir, stem: file.name, ext: "" };
}

/** Group shapefile components (.cpg, .dbf, .shp, .prj, .shx) into one queue item and validate completeness. */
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
    const errorMsg = missing.length
      ? `Missing ${missing.join(", ")} — upload a .zip or include .cpg, .dbf, .shp, .prj, and .shx in one folder`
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
    items.push({
      key: `${file.name}-${file.size}-${file.lastModified}`,
      files: [file],
      name: file.name,
      size: file.size,
      progress: 0,
      state: file.size > MAX_UPLOAD_BYTES ? "error" : "waiting",
      message: file.size > MAX_UPLOAD_BYTES ? "Larger than the 1 GB limit" : undefined,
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
