import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createJiti } from "jiti";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");
const jiti = createJiti(import.meta.url, { alias: { "@": rootDir } });

const { splitShpName, buildUploadQueueItems, canDeleteDataset } = await jiti.import(
  path.join(rootDir, "app/admin/datasets/shapefileQueue.ts"),
);
const { formatBytes } = await jiti.import(
  path.join(rootDir, "app/shared/services/datasetService.ts"),
);
const { fromDataset, matchesSearch } = await jiti.import(
  path.join(rootDir, "app/database/items.ts"),
);
const { getTabId, broadcastWorkspaceEvent, subscribeWorkspaceEvents, connectSyncRoom } = await jiti.import(
  path.join(rootDir, "app/shared/sync/crossTabSync.ts"),
);

function makeFakeFile(name, size = 128, webkitRelativePath = "") {
  return { name, size, lastModified: 1700000000, webkitRelativePath };
}

test("splitShpName handles double extension .shp.xml and relative directories", () => {
  assert.deepEqual(splitShpName(makeFakeFile("rivers.shp.xml", 10, "basin/rivers.shp.xml")), {
    dir: "basin",
    stem: "rivers",
    ext: ".xml",
  });
  assert.deepEqual(splitShpName(makeFakeFile("rivers.cpg", 5, "basin/rivers.cpg")), {
    dir: "basin",
    stem: "rivers",
    ext: ".cpg",
  });
});

test("buildUploadQueueItems groups valid 5-file shapefile folder into 1 waiting item", () => {
  const files = [".cpg", ".dbf", ".shp", ".prj", ".shx"].map((ext) =>
    makeFakeFile(`zones${ext}`, 100, `zones_dir/zones${ext}`),
  );
  const items = buildUploadQueueItems(files);
  assert.equal(items.length, 1);
  assert.equal(items[0].state, "waiting");
  assert.equal(items[0].name, "zones.shp");
  assert.equal(items[0].size, 500);
  assert.equal(items[0].files.length, 5);
});

test("buildUploadQueueItems flags incomplete shapefile missing .cpg or .prj", () => {
  const files = [".dbf", ".shp", ".shx"].map((ext) => makeFakeFile(`bad${ext}`, 50));
  const items = buildUploadQueueItems(files);
  assert.equal(items.length, 1);
  assert.equal(items[0].state, "error");
  assert.match(items[0].message, /\.cpg/);
  assert.match(items[0].message, /\.prj/);
});

test("canDeleteDataset allows only the superuser who uploaded the dataset", () => {
  const uploader = { id: 1, email: "a@example.com", role: "superuser" };
  const otherAdmin = { id: 2, email: "b@example.com", role: "superuser" };
  const normalUser = { id: 1, email: "a@example.com", role: "user" };
  const ds = { uploaded_by_id: 1, uploaded_by: "a@example.com" };

  assert.equal(canDeleteDataset(uploader, ds), true);
  assert.equal(canDeleteDataset(otherAdmin, ds), false);
  assert.equal(canDeleteDataset(normalUser, ds), false);
  assert.equal(canDeleteDataset(null, ds), false);
});

test("formatBytes formats B, KB, MB, and GB accurately", () => {
  assert.equal(formatBytes(512), "512 B");
  assert.equal(formatBytes(2048), "2.0 KB");
  assert.equal(formatBytes(5 * 1024 * 1024), "5.0 MB");
  assert.equal(formatBytes(2 * 1024 ** 3), "2.0 GB");
});

test("fromDataset and matchesSearch cover dataset description and metadata", () => {
  const item = fromDataset({
    id: 10,
    title: "Monsoon Rainfall",
    category: "aviral",
    category_label: "Aviral Ganga",
    criterion: "Rainfall",
    description: "Varuna sub-basin gauge measurements",
    kind: "raster",
    source_format: "geotiff",
    original_filename: "rain_2025.tif",
    size_bytes: 1024 * 1024,
    status: "ready",
    error: null,
    geoserver_layer: "dss_uploads:ds_10",
    bbox: [82.5, 25.1, 83.2, 25.6],
    feature_count: null,
    info: {},
    uploader_name: "Anas",
    uploaded_by: "a@example.com",
    preview: null,
    download_formats: [{ key: "tif", label: "GeoTIFF" }],
    created_at: "2026-12-24T00:00:00Z",
  });
  assert.equal(matchesSearch(item, "sub-basin gauge"), true);
  assert.equal(matchesSearch(item, "nonexistent"), false);
});

test("crossTabSync helpers safely handle SSR/Node environments without window", () => {
  assert.ok(typeof getTabId() === "string" && getTabId().length > 0);
  broadcastWorkspaceEvent({ type: "DATASET_CATALOG_UPDATED", datasetId: 1 });
  const unsub = subscribeWorkspaceEvents(() => {});
  assert.equal(typeof unsub, "function");
  unsub();
  const room = connectSyncRoom("room-1", () => {});
  room.send({ type: "DATASET_CATALOG_UPDATED" });
  room.close();
});
