# Dataset Upload, Validation, Security & Processing — Technical Documentation

> **System:** SLCR Decision Support System (Holistic Ideum)  
> **Frontend:** `https://holistic.slcrdss.in` (Next.js App Router)  
> **Backend API:** `https://holistic.slcrdss.xyz` (FastAPI + Celery + PostgreSQL + Redis + GeoServer + CIFS NAS via Cloudflare Tunnel)

---

## 1. Root Cause: Why the 206 MB `.tif` Upload Got Stuck at 5%

Evidence from `backend/logs/app.log` (UTC; IST = UTC + 5:30):

```text
2026-12-30 07:19:22 | INFO | uvicorn.access | 172.22.0.6:48302 - "OPTIONS /api/datasets/upload HTTP/1.1" 200
(no POST /api/datasets/upload ever reached FastAPI)

2026-12-30 08:40:21 | INFO | uvicorn.access | 172.22.0.6:48230 - "GET /api/auth/me HTTP/1.1" 401
2026-12-30 08:40:21 | INFO | uvicorn.access | 172.22.0.6:48230 - "POST /api/auth/refresh HTTP/1.1" 200
2026-12-30 08:40:21 | INFO | uvicorn.access | 172.22.0.6:48230 - "GET /api/auth/me HTTP/1.1" 200
2026-12-30 08:40:21 | INFO | uvicorn.access | 172.22.0.6:48230 - "OPTIONS /api/datasets/upload HTTP/1.1" 200
(no POST /api/datasets/upload reached FastAPI between 08:40:21 UTC and 09:03:57 UTC)
```

Four compounding issues caused large uploads (`44R_20250101-20251231.tif`, 206 MB) to stall indefinitely with `Response headers (0)`:

1. **Cloudflare Tunnel 100 MB single-request cap & proxy timeouts:** The legacy flow sent the entire 206 MB file as one `POST /api/datasets/upload` request through `cloudflared` (`172.22.0.6`). Cloudflare Free/Pro plans enforce a **100 MB max HTTP request body size**, so large single-POST bodies stall around ~5% (~10 MB buffered), time out, or fail without returning CORS headers.
2. **Short JWT access token lifetime (5 minutes):** Notice `08:40:21` refreshed the token and `08:45:20` returned `401` again. A single long-running XHR cannot refresh its token mid-transfer.
3. **Double disk buffering on legacy multipart upload:** Starlette spools the entire multipart body to temp disk before the route handler runs, and `Dataset_service.upload()` then copies it again over CIFS/SMB onto the NAS (`//iit_bhu.local/holistic_database`).
4. **No per-request timeout or retry:** The original `apiUpload()` XHR had no timeout, no retry, and no abort cleanup.

**Fix:** Implemented a **chunked, resumable upload protocol** using **8 MB raw `application/octet-stream` chunks**, per-chunk stall timeout (120s), exponential-backoff retry (up to 4 attempts), automatic mid-upload JWT refresh on `401`, live speed/ETA display, and cancel cleanup. Every chunk stays well under Cloudflare's 100 MB limit.

---

## 2. High-Level System Architecture

```mermaid
flowchart TD
    Browser["Browser (holistic.slcrdss.in)<br/>Next.js Admin UI"]
    CF["Cloudflare Edge + Tunnel<br/>(holistic.slcrdss.xyz)"]
    MW["SecurityMiddleware<br/>Headers • CSRF Origin Check • Body Size Cap"]
    CORS["CORSMiddleware<br/>Strict Origins & Methods"]
    Auth["Auth Dependency<br/>JWT Bearer / HttpOnly Cookie • is_superuser"]
    Guard["Network Policy • Rate Limiter<br/>HeavyRequestGuard (Concurrency)"]
    API["FastAPI Routes<br/>/api/datasets/upload/* & /api/auth/*"]
    Val["upload_validator.py<br/>Allowlist • Double-Ext • MIME • Magic Bytes • Safe ZIP"]
    Stage["Local Temp Staging<br/>media/temp/_upload_sessions/{upload_id}"]
    NAS["CIFS / SMB NAS<br/>media/datasets/{Pillar}/{Criterion}/{Title}/"]
    DB[("PostgreSQL<br/>datasets • users • audit_logs")]
    Redis[("Redis<br/>Rate Limits • Celery Broker • WS Pub/Sub")]
    Celery["Celery Worker<br/>processing.py (COG / GPKG / CSV / Excel)"]
    GS["GeoServer<br/>workspace: dss_uploads"]
    S3["Optional MinIO / S3<br/>object_storage.py"]

    Browser -->|"HTTPS (8 MB chunks + Auth)"| CF
    CF --> CORS
    CORS --> MW
    MW --> API
    API --> Auth
    Auth --> Guard
    Guard --> Val
    Val --> Stage
    Stage -->|"On complete: move once"| NAS
    API --> DB
    Guard -.->|"Sliding window"| Redis
    API -->|"dispatch_dataset_processing()"| Redis
    Redis --> Celery
    Celery --> NAS
    Celery --> GS
    Celery -.->|"If configured"| S3
    Celery --> DB
```

---

## 3. End-to-End Chunked Upload Flow

```mermaid
sequenceDiagram
    autonumber
    actor Admin as Data Admin
    participant UI as admin/datasets/page.tsx
    participant Q as shapefileQueue.ts
    participant Svc as datasetService.ts
    participant API as routes/datasets.py
    participant Val as upload_validator.py
    participant CU as chunked_upload.py
    participant NAS as CIFS NAS
    participant DB as PostgreSQL
    participant Worker as Celery / BackgroundTasks

    Admin->>UI: Drop file(s) & click Upload Dataset
    UI->>Q: buildUploadQueueItems(files)
    Q-->>UI: Validate ext, double-ext, size (<=1GB), SHP completeness

    UI->>Svc: uploadChunked(files, meta, onProgress)
    Svc->>API: POST /api/datasets/upload/init
    API->>API: Auth (superuser) + IP/Country + Rate Limit
    API->>CU: init_upload()
    CU->>NAS: Verify NAS mounted & writable
    CU->>Val: validate_filename_and_ext() + MIME screen
    CU->>CU: Enforce max concurrent uploads (user & global)
    CU->>DB: Write audit_logs (dataset_upload_init + IP)
    CU-->>Svc: 201 { upload_id, chunk_size: 8MB }

    loop For each 8 MB slice (offset = 0, 8MB, 16MB, ...)
        Svc->>API: PUT /api/datasets/upload/{upload_id}/chunk?file_index=0&offset=N
        alt Token expired (401)
            Svc->>API: POST /api/auth/refresh
            API-->>Svc: New access_token
            Note over Svc,API: Retry chunk transparently
        end
        API->>CU: receive_chunk() (owner check + TTL check)
        opt First chunk (offset == 0)
            CU->>Val: validate_magic_bytes(first 4KB)
            Note over CU,Val: Spoofed EXE/ELF/HTML fails IMMEDIATELY!
        end
        CU->>CU: Append chunk to media/temp/_upload_sessions/{id}/part_0.ext
        CU-->>Svc: 200 { received_bytes, complete }
        Svc-->>UI: Update progress %, chunk i/N, speed MB/s, ETA
    end

    Svc->>API: POST /api/datasets/upload/{upload_id}/complete
    API->>CU: complete_upload()
    CU->>Val: validate_complete_file() (magic bytes + ZIP bomb/Zip-Slip/SHP check)
    CU->>CU: Compute SHA-256 (matches legacy upload hashing)
    CU->>DB: Check duplicate file_hash (409 if exists)
    CU->>DB: Insert Dataset row (status = "processing")
    CU->>NAS: Move assembled file(s) -> Pillar/Criterion/Title/ + description.txt
    CU->>DB: Write audit_logs (dataset_upload + SHA-256 + IP)
    CU->>CU: Delete staging directory
    API->>Worker: dispatch_dataset_processing(ds.id)
    API-->>Svc: 202 Accepted (Dataset JSON)
    Svc-->>UI: Mark done, refresh table & poll status every 3s
```

### Legacy Single-Shot Upload (`POST /api/datasets/upload`)

Kept for API/test backward compatibility, now protected by:
- Early `Content-Length` cap in `SecurityMiddleware`: **95 MB** (`MAX_SINGLE_UPLOAD_BYTES`) — returns `413` instructing clients to use the chunked upload protocol instead of stalling at Cloudflare.
- Identical `upload_validator` checks (extension allowlist, double extensions, MIME screening, magic bytes on first chunk, ZIP safety).
- Rate limiting (`15/min` per user) and `HeavyRequestGuard` concurrency cap.

---

## 4. Defense-in-Depth Security & File Validation Pipeline

```mermaid
flowchart LR
    Req["Incoming Request"] --> L1["Layer 1: Cloudflare Edge<br/>TLS • DDoS • Optional WAF"]
    L1 --> L2["Layer 2: CORSMiddleware<br/>Strict origins (dev wildcards OFF in prod)"]
    L2 --> L3["Layer 3: SecurityMiddleware<br/>Origin/Referer CSRF Check • Body Size Cap • Security Headers"]
    L3 --> L4["Layer 4: Auth & Role<br/>JWT Bearer / HttpOnly Cookie • Active DB User • is_superuser"]
    L4 --> L5["Layer 5: Network Policy<br/>Optional ADMIN_ALLOWED_IPS & ADMIN_ALLOWED_COUNTRIES"]
    L5 --> L6["Layer 6: Abuse Protection<br/>Redis Sliding-Window Rate Limit • Concurrency Guard"]
    L6 --> L7["Layer 7: File Validation<br/>Allowlist • Blocklist • Double-Ext • Magic Bytes • Zip-Slip/Bomb"]
    L7 --> L8["Layer 8: Ownership & Audit<br/>Session user_id binding • SHA-256 Dedup • AuditLog + IP"]
```

### 4.1 Supported File Types & Magic-Byte Signatures

| Category | Allowed Extensions | Content / Magic-Byte Signature Check |
| :--- | :--- | :--- |
| **Raster** | `.tif`, `.tiff` | `II*\x00`, `MM\x00*`, BigTIFF `II+\x00`, `MM\x00+` |
| **Vector (Archive)** | `.zip` | `PK\x03\x04` + Zip-Slip/symlink/bomb/executable scan + requires `.shp`, `.shx`, `.dbf`, `.prj` |
| **Vector (Folder)** | `.cpg`, `.dbf`, `.shp`, `.prj`, `.shx` (+ optional `.sbn`, `.sbx`, `.qpj`, `.xml`, `.fix`, `.aih`, `.ain`, `.atx`, `.mxs`) | `.shp` / `.shx` checked for ESRI file code `0x0000270A`; all 5 required parts with matching stem |
| **Vector (Open)** | `.geojson`, `.json`, `.gpkg`, `.kml`, `.kmz` | JSON starts with `{`/`[`; GPKG has `SQLite format 3\x00`; KML starts with XML `<` (no scripts); KMZ safe ZIP |
| **Tabular** | `.csv`, `.tsv`, `.xlsx`, `.xls`, `.ods` | CSV/TSV reject null-byte binaries & `<script>`/`<?php`/`<!doctype html>`; XLSX/ODS safe ZIP; XLS OLE2/PK |
| **Documents** | `.pdf`, `.doc`, `.docx`, `.odt`, `.rtf`, `.ppt`, `.pptx`, `.odp`, `.txt`, `.md`, `.xml` | PDF requires `%PDF-`; OOXML/ODF safe ZIP; legacy DOC/PPT OLE2; RTF `{\rtf`; text rejects binaries/scripts |
| **Images** | `.png`, `.jpg`, `.jpeg`, `.gif`, `.webp`, `.bmp` | Exact image header magic bytes |

**Explicitly blocked everywhere (filename, double extension like `evil.php.pdf`, MIME header, and inside `.zip`):**
- Executables & libraries: `.exe`, `.dll`, `.so`, `.dylib`, `.msi`, `.elf`, `.bin`, `.apk`, `.deb`, `.rpm`, `.jar`, `.class`
- Scripts & active web files: `.sh`, `.bash`, `.bat`, `.cmd`, `.ps1`, `.vbs`, `.js`, `.mjs`, `.php`, `.py`, `.rb`, `.pl`, `.asp`, `.aspx`, `.jsp`, `.html`, `.htm`, `.xhtml`, `.svg`, `.swf`
- Dangerous binary magic prefixes: Windows PE (`MZ`), Linux ELF (`\x7fELF`), Mach-O/Java (`\xca\xfe\xba\xbe`), shell shebangs (`#!`)

### 4.2 Rate Limits & Concurrency Guards

| Endpoint / Action | Rate Limit | Window | Subject | Concurrency Cap |
| :--- | :--- | :--- | :--- | :--- |
| `POST /api/datasets/upload/init` | 20 req | 60 s | User ID | `MAX_CONCURRENT_UPLOADS_PER_USER` (2) / `GLOBAL` (6) |
| `PUT /api/datasets/upload/{id}/chunk` | 300 req | 60 s | User ID | Bound to active session |
| `POST /api/datasets/upload/{id}/complete` | 20 req | 60 s | User ID | Bound to active session |
| `GET /api/datasets/upload/{id}/status` | 120 req | 60 s | User ID | — |
| `DELETE /api/datasets/upload/{id}` | 30 req | 60 s | User ID | — |
| `POST /api/datasets/upload` (legacy) | 15 req | 60 s | User ID | `MAX_CONCURRENT_UPLOADS_GLOBAL` (6) |
| `PATCH / DELETE / retry` dataset | 20–60 req | 60 s | User ID | Owner-only for delete |
| `GET .../download` (converted export) | 20–30 req | 60 s | Client IP | `MAX_CONCURRENT_HEAVY_REQUESTS` (4) |
| `POST .../clip` (dataset & GeoServer) | 30 req | 60 s | Client IP | `MAX_CONCURRENT_HEAVY_REQUESTS` (4) |
| `POST /api/auth/login` | 15 req | 60 s | Client IP | — |
| `POST /api/auth/register` | 10 req | 300 s | Client IP | — |
| `POST /api/auth/forgot-password` | 5 req | 300 s | Client IP | — |
| `POST /api/auth/reset-password` | 10 req | 300 s | Client IP | — |

> **Backend storage:** Uses Redis sliding-window sorted sets (`rl:{bucket}:{ident}`), falling back gracefully to a thread-safe in-memory sliding window if Redis is unreachable or during unit tests.

### 4.3 Security Response Headers
Every API response includes:
- `X-Content-Type-Options: nosniff`
- `X-Frame-Options: DENY`
- `Referrer-Policy: strict-origin-when-cross-origin`
- `Permissions-Policy: camera=(), microphone=(), geolocation=(self)`

---

## 5. Authentication & Token Refresh Flow

```mermaid
sequenceDiagram
    participant Browser as Frontend (holistic.slcrdss.in)
    participant MW as Next.js middleware.ts
    participant AC as authClient.ts
    participant API as Backend (holistic.slcrdss.xyz)
    participant DB as PostgreSQL

    Browser->>API: POST /api/auth/login { email, password, portal: "admin" }
    API->>DB: Verify bcrypt hash + is_superuser + is_active
    API-->>Browser: 200 { access_token, refresh_token, user } + HttpOnly cookies

    Note over Browser,MW: Subsequent page navigation
    Browser->>MW: GET /admin/datasets
    MW->>MW: Read dss_role cookie (UI redirect gate only)
    MW-->>Browser: Render page (real enforcement is always on backend!)

    Note over Browser,API: API calls use Bearer header + credentials: "include"
    Browser->>AC: apiFetch("/api/datasets/upload/...")
    AC->>API: Request with Authorization: Bearer <access_token>
    alt Access token expired (401)
        API-->>AC: 401 Token expired
        AC->>API: POST /api/auth/refresh (refresh_token or cookie)
        API->>DB: Check user still exists & is_active
        API-->>AC: 200 New access_token + refresh_token
        AC->>API: Replay original request once
    end
```

---

## 6. Background GIS Processing & Dataset Lifecycle

```mermaid
stateDiagram-v2
    [*] --> Uploading: upload/init (session in local temp)
    Uploading --> Aborted: DELETE /upload/{id} or TTL expired (6h)
    Uploading --> Rejected: Bad ext / MIME / magic bytes / Zip-Slip (400)
    Uploading --> Duplicate: SHA-256 already exists (409)
    Uploading --> Processing: upload/complete (moved to NAS + DB row created)
    Processing --> Ready: COG/GPKG normalized + GeoServer published
    Processing --> Failed: Invalid CRS / corrupt file / server restart
    Failed --> Processing: POST /api/datasets/{id}/retry (owner/admin)
    Ready --> SoftDeleted: DELETE /api/datasets/{id} (uploader only)
    Failed --> SoftDeleted: DELETE /api/datasets/{id} (uploader only)
    SoftDeleted --> [*]: Moved to NAS deleted/ folder + GeoServer unpublished
```

```mermaid
flowchart TD
    Start["dispatch_dataset_processing(ds.id)"] --> Check{"USE_CELERY_WORKER?"}
    Check -->|true| Celery["Celery Task: datasets.process"]
    Check -->|false or Redis err| BG["FastAPI BackgroundTasks"]
    Celery --> Proc["processing.py: process_dataset(id)"]
    BG --> Proc
    Proc --> Switch{"source_format"}
    Switch -->|geotiff| R["process_raster()<br/>Verify CRS → Convert to COG (DEFLATE + overviews)<br/>Sample stats → Publish GeoServer coveragestore"]
    Switch -->|shapefile / geojson / gpkg / kml| V["process_vector()<br/>Read via pyogrio → Reproject EPSG:4326 → Repair geom<br/>Write indexed data.gpkg → Publish GeoServer datastore"]
    Switch -->|csv| C["process_csv()<br/>lat/lon → points GPKG<br/>Zone names → zone join GPKG<br/>Otherwise → plain table"]
    Switch -->|excel| E["process_excel()<br/>Extract first sheet to CSV → process_csv()"]
    Switch -->|pdf / office / image / txt| F["process_file()<br/>Keep as uploaded for inline preview / download"]
    R --> S3["Optional MinIO/S3 mirror"]
    V --> S3
    C --> S3
    E --> S3
    F --> S3
    S3 --> Ready["status = ready • Save bbox / info / geoserver_layer"]
```

---

## 7. Complete File-by-File Reference

### Backend

| File | Role |
| :--- | :--- |
| `backend/app/main.py` | FastAPI app bootstrap, lifespan startup, registers `SecurityMiddleware` **before** `CORSMiddleware` (so CORS headers wrap `403`/`413` responses), Prometheus metrics, Sentry. |
| `backend/app/conf/settings.py` | Central Pydantic settings: upload limits (`MAX_UPLOAD_BYTES`, `UPLOAD_CHUNK_BYTES`, `MAX_SINGLE_UPLOAD_BYTES`, `UPLOAD_SESSION_TTL_SECONDS`), CORS, optional IP/country policies, rate-limit & concurrency caps. |
| `backend/app/api/service/security.py` | `SecurityMiddleware` (security headers, CSRF Origin/Referer guard, early `Content-Length` guard), client IP/country extraction (`CF-Connecting-IP`, `CF-IPCountry`), trusted origin matcher, `enforce_admin_network_policy()`, Redis-backed rate limiter with in-memory fallback, `HeavyRequestGuard`. |
| `backend/app/api/service/datasets/upload_validator.py` | Strict extension allowlist, executable/script blocklist, double-extension check, MIME screening, magic-byte inspection, Zip-Slip / symlink / zip-bomb / executable-in-zip validation, safe path containment helper. |
| `backend/app/api/service/datasets/chunked_upload.py` | Chunked resumable upload engine: `init_upload()`, `get_upload_status()`, `receive_chunk()` (with immediate magic-byte check on offset `0` & ownership binding), `complete_upload()` (integrity check, SHA-256 dedup, single move to NAS, audit log), `abort_upload()`, expired session cleanup. |
| `backend/app/api/service/datasets/dataset_service.py` | Core dataset CRUD, NAS CIFS mount probe (`nas_status()`), legacy single-shot upload (now wired to `upload_validator`), serving (`features`, `rows`, `summary`, `tilejson`, `clip`, `export`), soft-delete to `NAS/deleted/`. |
| `backend/app/api/service/datasets/processing.py` | Heavy GIS normalization (`process_raster`, `process_vector`, `process_csv`, `process_excel`, `process_file`) updating `status` from `processing` → `ready`/`failed`. |
| `backend/app/api/service/datasets/geoserver_publish.py` | Registers processed COG/GPKG files in GeoServer workspace `dss_uploads` by reference (zero file copy). |
| `backend/app/api/service/datasets/object_storage.py` | Optional S3/MinIO mirror adapter for cloud-native serving (TiTiler/Martin). |
| `backend/app/api/service/datasets/exports.py` | Format conversion writers (`geojson`, `gpkg`, `shp`, `kml`, `parquet`, `csv`, `xlsx`, `json`, `tif`) using auto-cleaned temp dirs. |
| `backend/app/api/routes/datasets.py` | REST endpoints: `/upload-policy`, `/upload/init`, `/upload/{id}/status`, `/upload/{id}/chunk`, `/upload/{id}/complete`, `DELETE /upload/{id}`, legacy `/upload`, CRUD, serving, clipping, exporting — wired with auth, network policy, rate limits, and `HeavyRequestGuard`. |
| `backend/app/api/routes/auth.py` | Auth endpoints (`/login`, `/register`, `/forgot-password`, `/reset-password`, `/refresh`, `/me`, `/logout`) with sliding-window rate limits. |
| `backend/app/api/service/auth/auth_service.py` | bcrypt hashing, JWT access/refresh token generation & validation, HttpOnly cookie helpers, `get_current_user` / `get_superuser` dependencies. |
| `backend/app/api/schema/dataset_schema.py` | Pydantic schemas including `UploadFileSpec` and `ChunkedUploadInitRequest`. |
| `backend/app/api/service/audit_service.py` | Append-only DB audit trail writer recording `dataset_upload_init`, `dataset_upload`, `dataset_upload_rejected`, `dataset_delete`, and auth events with client metadata. |
| `backend/app/database/models/model_dataset.py` | SQLAlchemy `Dataset` model (`file_hash` unique index, `status`, `kind`, `geoserver_layer`, `bbox`, `info`). |
| `backend/app/database/models/model_audit.py` | SQLAlchemy `AuditLog` model (`detail` JSON stores `client_ip`, `country`, `user_agent`, `origin`, `sha256`, `upload_mode`). |
| `backend/app/tasks/dataset_tasks.py` | Celery task `datasets.process` with graceful fallback to FastAPI `BackgroundTasks`. |

### Frontend

| File | Role |
| :--- | :--- |
| `frontend/app/admin/datasets/page.tsx` | Admin UI: repository table/cards, data dictionary picker, upload queue with `accept` filter, chunked upload progress (%, chunk `i/N`, speed, ETA), Cancel button, and preserved metadata on error. |
| `frontend/app/admin/datasets/shapefileQueue.ts` | Client-side validation (`validateUploadFilename`, `ALLOWED_UPLOAD_EXTS`, `BLOCKED_UPLOAD_EXTS`, `UPLOAD_ACCEPT_ATTR`), shapefile folder grouping, and uploader-only delete helper. |
| `frontend/app/shared/services/datasetService.ts` | API client including `uploadChunked()` (8 MB slices, 120s chunk timeout, 4x retry with exponential backoff/`Retry-After`, automatic `401` token refresh mid-upload, cancel cleanup). |
| `frontend/app/shared/auth/authClient.ts` | Cookie + Bearer fallback auth client, `apiFetch()` auto-refresh, and exported `refreshSession()` used during multi-minute chunked uploads. |
| `frontend/middleware.ts` | Next.js edge route guard steering unauthenticated visitors away from `/admin/*` (UI gate only; backend always enforces JWT & role). |

### Infrastructure & Tests

| File | Role |
| :--- | :--- |
| `docker-compose.yml` | Defines `backend`, `celery_worker`, `database`, `redis`, `geoserver`, `cloudflared`, and CIFS `nas_datasets` volume. |
| `docker-compose.prod.yml` | Production override (`ENVIRONMENT=production`, `COOKIE_SECURE=true`, Gunicorn `--timeout 120`). |
| `backend/tests/test_upload_security.py` | Tests extension/double-extension blocking, magic bytes, Zip-Slip/executable-in-zip, full chunked upload flow, session ownership (`403`), spoofed chunk-0 rejection (`400`), and CSRF origin blocking (`403`). |
| `backend/tests/test_datasets.py` | Existing integration tests for NAS status, folder hierarchy, shapefile rules, duplicates, permissions, and soft-delete. |
| `frontend/tests/frontend-logic.test.mjs` | Node unit tests including client-side `validateUploadFilename` checks. |

---

## 8. Configuration Reference (Optional `.env` Flags)

All new settings have safe defaults and require no mandatory changes to existing `.env` files:

```env
# Chunked upload tuning
MAX_UPLOAD_BYTES=1073741824          # 1 GB total upload cap
UPLOAD_CHUNK_BYTES=8388608           # 8 MB per chunk (safe under Cloudflare's 100 MB limit)
MAX_SINGLE_UPLOAD_BYTES=99614720     # 95 MB hard cap for legacy POST /api/datasets/upload
UPLOAD_SESSION_TTL_SECONDS=21600     # 6 hours before stale chunk sessions auto-clean

# CORS & Origin protection
ENVIRONMENT=production               # Automatically disables *.trycloudflare.com / *.vercel.app wildcards
CORS_ALLOWED_ORIGINS=                # Optional comma-separated extra trusted origins
CORS_ALLOW_DEV_WILDCARDS=false       # Keep false in production

# Optional network / geographic restriction for admin upload mutations
ADMIN_ALLOWED_IPS=                   # e.g. 172.16.0.0/12,203.0.113.10
ADMIN_ALLOWED_COUNTRIES=             # e.g. IN (uses Cloudflare CF-IPCountry header)

# Abuse & heavy-request protection
RATE_LIMIT_ENABLED=true
MAX_CONCURRENT_UPLOADS_PER_USER=2
MAX_CONCURRENT_UPLOADS_GLOBAL=6
MAX_CONCURRENT_HEAVY_REQUESTS=4
```

### Recommended Deployment Steps
1. Restart backend (and frontend rebuild) so the new routes and UI bundle go live.
2. In Cloudflare WAF (optional extra layer), add a rule restricting `/api/datasets/upload*` by country/IP if desired, or set `ADMIN_ALLOWED_COUNTRIES=IN` / `ADMIN_ALLOWED_IPS=...` in `backend/.env`.
3. Confirm `ENVIRONMENT=production` in `docker-compose.prod.yml` so arbitrary `*.trycloudflare.com` and `*.vercel.app` origins are automatically excluded from CORS.

---

## 9. Troubleshooting Guide

| Symptom / Status | Likely Cause | Fix |
| :--- | :--- | :--- |
| `400 Unsupported file type` / `double extension` | Disallowed extension or disguised name like `a.php.pdf` | Upload an allowed GIS/document/image format with a single clean extension. |
| `400 ... header signature mismatch` | File content does not match its extension (e.g., renamed `.exe` or corrupt `.tif`) | Re-export the file properly; verify it opens locally in QGIS / viewer. |
| `400 ... unsafe path entry` / `blocked file type` | `.zip` contains `../`, symlinks, executables, or encrypted entries | Re-zip only the shapefile parts (`.shp`, `.shx`, `.dbf`, `.prj`, `.cpg`). |
| `403 Cross-origin request blocked` | Request sent from an untrusted `Origin`/`Referer` | Access from `https://holistic.slcrdss.in` or add the approved domain to `CORS_ALLOWED_ORIGINS`. |
| `403 Access from this network/region` | Blocked by `ADMIN_ALLOWED_IPS` or `ADMIN_ALLOWED_COUNTRIES` | Connect from an authorized campus/VPN IP or update policy in `.env`. |
| `409 Duplicate data` | Exact same SHA-256 already exists in `datasets` table | Use the existing dataset in Repository or remove the old duplicate first. |
| `413 Single-request upload exceeds 95 MB` | External client called legacy `POST /api/datasets/upload` with a huge file | Use the Admin UI or the `/upload/init` → `/chunk` → `/complete` endpoints. |
| `429 Too many requests` / `active upload(s)` | Rate limit hit or too many simultaneous uploads/clips | Wait for `Retry-After` seconds or finish/cancel existing active uploads. |
| `503 Cannot upload: NAS is not mounted` | CIFS share `//iit_bhu.local/holistic_database` disconnected | Remount the NAS share on the host and verify container health (`/api/health/ready`). |
