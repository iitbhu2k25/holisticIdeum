import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createJiti } from "jiti";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");
const jiti = createJiti(import.meta.url, { alias: { "@": rootDir } });

const { splitShpName, buildUploadQueueItems, canDeleteDataset, validateUploadFilename } = await jiti.import(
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

test("validateUploadFilename blocks executables, unsupported extensions, and double extensions", () => {
  assert.equal(validateUploadFilename("44R_20250101-20251231.tif"), undefined);
  assert.equal(validateUploadFilename("report_2026.pdf"), undefined);
  assert.equal(validateUploadFilename("stations.zip"), undefined);
  assert.match(validateUploadFilename("malware.exe"), /blocked/i);
  assert.match(validateUploadFilename("shell.sh"), /blocked/i);
  assert.match(validateUploadFilename("page.html"), /blocked/i);
  assert.match(validateUploadFilename("xss.svg"), /blocked/i);
  assert.match(validateUploadFilename("payload.php.pdf"), /double extension/i);
  assert.match(validateUploadFilename("fake.exe.tif"), /double extension/i);
  assert.match(validateUploadFilename("unknown.abcxyz"), /unsupported/i);

  const rejected = buildUploadQueueItems([makeFakeFile("exploit.php.pdf", 256)]);
  assert.equal(rejected.length, 1);
  assert.equal(rejected[0].state, "error");
});

test("validateUploadFilename and buildUploadQueueItems handle edge cases and 1 GB boundaries", () => {
  // Uppercase, Windows path, unicode, spaces, .shp.xml companion
  assert.equal(validateUploadFilename("C:\\data\\44R_LULC_भारत.TIF"), undefined);
  assert.equal(validateUploadFilename("my report (final).PDF"), undefined);
  assert.equal(validateUploadFilename("rivers.shp.xml", true), undefined);
  assert.match(validateUploadFilename("rivers.shp", false), /zip|folder/i);
  assert.match(validateUploadFilename("a.js.json"), /double extension/i);
  assert.match(validateUploadFilename("noextension"), /extension/i);
  assert.match(validateUploadFilename("   "), /invalid/i);

  // Exact 1 GB allowed, 1 GB + 1 byte rejected, 0-byte rejected
  const ONE_GB = 1024 ** 3;
  const ok1gb = buildUploadQueueItems([makeFakeFile("exact_1gb.tif", ONE_GB)]);
  assert.equal(ok1gb[0].state, "waiting");
  const over1gb = buildUploadQueueItems([makeFakeFile("over_1gb.tif", ONE_GB + 1)]);
  assert.equal(over1gb[0].state, "error");
  assert.match(over1gb[0].message, /1 GB/);
  const empty = buildUploadQueueItems([makeFakeFile("empty.tif", 0)]);
  assert.equal(empty[0].state, "error");
  assert.match(empty[0].message, /empty/i);

  // Shapefile folder containing a blocked double-extension file is flagged as error
  const badShp = buildUploadQueueItems([
    makeFakeFile("z.cpg", 5),
    makeFakeFile("z.dbf", 50),
    makeFakeFile("z.shp", 50),
    makeFakeFile("z.prj", 50),
    makeFakeFile("z.shx", 50),
    makeFakeFile("z.exe.xml", 50),
  ]);
  const badItem = badShp.find((i) => i.name === "z.exe.xml");
  assert.ok(badItem);
  assert.equal(badItem.state, "error");
  assert.match(badItem.message, /double extension/i);
});

test("datasetService.uploadChunked handles 206 MB slicing, 401 refresh, 502 retry, 409 resync, and abort cleanup", async () => {
  const { datasetService } = await jiti.import(path.join(rootDir, "app/shared/services/datasetService.ts"));
  const origFetch = globalThis.fetch;
  const origXHR = globalThis.XMLHttpRequest;

  const CHUNK_SIZE = 512 * 1024; // 512 KB (minimum server-honored chunk size)
  const makeFakeLargeFile = (name, size, type = "image/tiff") => ({
    name,
    size,
    type,
    slice(start, end) {
      return { size: Math.max(0, end - start), start, end };
    },
  });

  // Scenario A: 4-chunk file with 401 refresh, 502 transient retry, and 409 offset resync
  const calls = { init: 0, chunks: [], complete: 0, deleted: [], refreshed: 0 };
  let injected401 = false;
  let injected502 = false;
  let injected409 = false;

  globalThis.fetch = async (url, init = {}) => {
    const u = String(url);
    if (u.endsWith("/api/datasets/upload/init")) {
      calls.init += 1;
      return new Response(JSON.stringify({ upload_id: "a".repeat(32), chunk_size: CHUNK_SIZE }), { status: 201 });
    }
    if (u.endsWith("/api/auth/refresh")) {
      calls.refreshed += 1;
      return new Response(
        JSON.stringify({
          access_token: "fresh-token",
          refresh_token: "fresh-refresh",
          user: { id: 1, email: "a@slcr.in", full_name: "Admin", role: "superuser" },
        }),
        { status: 200 },
      );
    }
    if (u.endsWith("/complete")) {
      calls.complete += 1;
      return new Response(JSON.stringify({ id: 77, status: "processing" }), { status: 202 });
    }
    if (init.method === "DELETE") {
      calls.deleted.push(u);
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    }
    throw new Error(`Unexpected fetch: ${u}`);
  };

  class MockXHR {
    constructor() {
      this.upload = {};
      this.headers = {};
    }
    open(method, url) { this.method = method; this.url = url; }
    setRequestHeader(k, v) { this.headers[k] = v; }
    getResponseHeader(k) { return k === "Retry-After" ? "0.01" : null; }
    abort() { this.onabort?.(); }
    send(blob) {
      const m = /offset=(\d+)/.exec(this.url);
      const offset = m ? Number(m[1]) : 0;
      calls.chunks.push({ offset, size: blob.size });
      queueMicrotask(() => {
        if (offset === CHUNK_SIZE && !injected401) {
          injected401 = true;
          this.status = 401;
          this.responseText = JSON.stringify({ detail: "Token expired" });
          this.onload?.();
          return;
        }
        if (offset === CHUNK_SIZE && !injected502) {
          injected502 = true;
          this.status = 502;
          this.responseText = JSON.stringify({ detail: "Bad gateway" });
          this.onload?.();
          return;
        }
        if (offset === CHUNK_SIZE * 2 && !injected409) {
          injected409 = true;
          this.status = 409;
          this.responseText = JSON.stringify({ detail: "offset mismatch", received_bytes: CHUNK_SIZE * 2 });
          this.onload?.();
          return;
        }
        this.upload.onprogress?.({ lengthComputable: true, loaded: blob.size, total: blob.size });
        this.status = 200;
        this.responseText = JSON.stringify({ received_bytes: offset + blob.size });
        this.onload?.();
      });
    }
  }
  globalThis.XMLHttpRequest = MockXHR;

  try {
    const progressEvents = [];
    const total = CHUNK_SIZE * 3 + 12345;
    const { promise } = datasetService.uploadChunked(
      makeFakeLargeFile("44R_2025.tif", total),
      { category: "other", uploaderName: "Anas", title: "LULC UP", criterion: "LULC" },
      (p) => progressEvents.push(p),
    );
    const res = await promise;
    assert.equal(res.status, 202);
    assert.equal(calls.init, 1);
    assert.equal(calls.refreshed, 1);
    assert.equal(calls.complete, 1);
    assert.equal(calls.deleted.length, 0);
    assert.equal(progressEvents[progressEvents.length - 1].fraction, 1);
    assert.ok(progressEvents.every((p) => p.fraction >= 0 && p.fraction <= 1));

    // Scenario B: 400 on chunk 0 (spoofed magic bytes) fails fast & deletes session
    const badDeleted = [];
    globalThis.fetch = async (url, init = {}) => {
      if (String(url).endsWith("/init")) {
        return new Response(JSON.stringify({ upload_id: "b".repeat(32), chunk_size: CHUNK_SIZE }), { status: 201 });
      }
      if (init.method === "DELETE") {
        badDeleted.push(String(url));
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      }
      throw new Error(`Unexpected fetch: ${url}`);
    };
    globalThis.XMLHttpRequest = class {
      constructor() { this.upload = {}; }
      open() {}
      setRequestHeader() {}
      getResponseHeader() { return null; }
      send() {
        queueMicrotask(() => {
          this.status = 400;
          this.responseText = JSON.stringify({ detail: "Invalid GeoTIFF magic header" });
          this.onload?.();
        });
      }
    };
    const badRes = await datasetService.uploadChunked(
      makeFakeLargeFile("spoof.tif", CHUNK_SIZE * 10),
      { category: "other", uploaderName: "Anas", title: "Spoof" },
      () => {},
    ).promise;
    assert.equal(badRes.status, 400);
    assert.equal(badDeleted.length, 1);
    assert.match(badDeleted[0], /bbbb/);

    // Scenario C: Abort during init cleans up session once init resolves
    const abortDeleted = [];
    let releaseInit;
    globalThis.fetch = async (url, init = {}) => {
      if (String(url).endsWith("/init")) {
        await new Promise((r) => { releaseInit = r; });
        return new Response(JSON.stringify({ upload_id: "c".repeat(32), chunk_size: CHUNK_SIZE }), { status: 201 });
      }
      if (init.method === "DELETE") {
        abortDeleted.push(String(url));
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      }
      throw new Error(`Unexpected fetch: ${url}`);
    };
    const task = datasetService.uploadChunked(
      makeFakeLargeFile("abort.tif", CHUNK_SIZE * 2),
      { category: "other", uploaderName: "Anas", title: "Abort" },
      () => {},
    );
    await new Promise((r) => setTimeout(r, 10));
    task.abort();
    releaseInit();
    await assert.rejects(task.promise, /cancelled/i);
    assert.equal(abortDeleted.length, 1);
    assert.match(abortDeleted[0], /cccc/);
  } finally {
    globalThis.fetch = origFetch;
    globalThis.XMLHttpRequest = origXHR;
  }
});
