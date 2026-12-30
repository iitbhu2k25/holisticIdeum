# SLCR Decision Support System (Holistic Ideum)

Full-stack geospatial Decision Support System with:
- **Frontend:** Next.js hosted on **Vercel** (`https://holistic.slcrdss.in`)
- **Backend stack (Docker on host server):** **FastAPI + Celery**, **PostgreSQL**, **Redis**, **GeoServer**, **CIFS NAS** dataset storage, and **Cloudflare Tunnel** (`https://holistic.slcrdss.xyz`)

> Architecture, chunked upload flow, file validation, and security details: [docs/DATASET_UPLOAD_SECURITY_ARCHITECTURE.md](docs/DATASET_UPLOAD_SECURITY_ARCHITECTURE.md)

---

## Prerequisites

- Docker & Docker Compose
- Environment files configured:
  - `.env` (must include `NAS_USER`, `NAS_PASSWORD`, `TUNNEL_TOKEN`)
  - `backend/.env`
  - `database/.db.env`
  - `frontend/.env.local`
- Access to the CIFS NAS share (`//iit_bhu.local/holistic_database`)

---

## Fresh Start (after `docker compose down -v`)

> `down -v` wipes Docker named volumes (`postgres_data`, `geoserver_data`, `redis_data`, and the `nas_datasets` volume handle). Files stored on the remote CIFS NAS are **not** deleted.

### 1. Build & Start Backend Stack

Since the frontend is hosted on **Vercel**, you only need to start the backend services in Docker (`backend`, `celery_worker`, `database`, `redis`, `geoserver`, `cloudflared`):

```bash
docker compose up -d --build
```

*(With Gunicorn + `ENVIRONMENT=production` + Prometheus/Grafana — backend only, skipping the local `frontend` container:)*
```bash
docker compose -f docker-compose.yml -f docker-compose.prod.yml --profile observability up -d --build backend celery_worker database redis geoserver cloudflared prometheus grafana
```

> **Deploy frontend changes:** Commit and push your changes so **Vercel** rebuilds and deploys the updated upload UI (`holistic.slcrdss.in`). Keep `https://holistic.slcrdss.in` and `https://holistic-ideum.vercel.app` — both are already allowed in backend CORS/CSRF settings. If you use Vercel preview URLs, add them to `CORS_ALLOWED_ORIGINS` in `backend/.env`.

### 2. Wait for Containers to Be Healthy

```bash
docker compose ps
```

Wait until `database`, `redis`, `backend`, `geoserver`, and `cloudflared` show `Up` / `healthy` (GeoServer may take 30–60s on a fresh volume).

### 3. Initialize Database, Users, Seed Data & GeoServer

```bash
./start.sh
```

`start.sh` performs:
1. Regenerates and runs Alembic migrations (`alembic upgrade head`)
2. Syncs users from `backend/media/user/users.csv` (`create_user.py --sync-csv`)
3. Restores existing datasets from the NAS into PostgreSQL and re-publishes GIS layers to GeoServer (`sync_nas_datasets.py --skip-if-nas-disconnected` — idempotent via SHA-256)
4. Runs seed scripts on the host (`dashboard_run_all.py`, `run_all.py`)
5. Publishes base layers to GeoServer (`push_to_geoserver.py`)

> **If a host seed script fails due to a missing Python package:** activate your Python/conda environment and re-run only the seed/GeoServer step:
> ```bash
> python backend/media/csv_file/dashboard_run_all.py
> python backend/media/run_all.py
> docker compose exec -T backend bash -c "cd script && python push_to_geoserver.py"
> ```

---

## Normal Restart / Update (keeping existing data)

```bash
docker compose up -d --build backend celery_worker
```

Stop without deleting volumes:
```bash
docker compose down
```

Full wipe (⚠️ deletes Postgres DB, Redis, and GeoServer data volumes):
```bash
docker compose down -v
```

---

## Run Frontend Locally (Dev Mode)

```bash
cd frontend
npm install
npm run dev
```

---

## Verification & Health Checks

```bash
# 1. Container status
docker compose ps

# 2. Readiness check (Database, Redis, NAS, GeoServer)
curl -s http://localhost:9000/api/health/ready | python3 -m json.tool

# 3. Upload policy check (chunked upload limits & allowed extensions)
curl -s http://localhost:9000/api/datasets/upload-policy | python3 -m json.tool

# 4. Recent logs
docker compose logs -f --tail=100 backend celery_worker cloudflared
```

---

## Running Tests

**Backend (inside Docker container):**
```bash
docker compose exec backend pytest -v
```

**Frontend (unit tests & TypeScript check):**
```bash
cd frontend
npm test
npx tsc --noEmit
```

---

## Service Ports (Default)

| Service | Port | Notes |
| :--- | :---: | :--- |
| Frontend | Vercel | `https://holistic.slcrdss.in` (local dev: `3000`) |
| Backend API | `9000` | FastAPI (`/api/health`, `/api/docs`) |
| GeoServer | `9090` | `/geoserver` |
| PostgreSQL | `5450` | Host-mapped to container `5432` |
| Redis | `6379` | Celery broker, rate limits, WS pub/sub |
| Prometheus (observability/prod) | `9092` | Metrics |
| Grafana (observability/prod) | `3030` | Dashboards |

---

## Optional Profiles

```bash
# Observability (Prometheus + Grafana)
docker compose --profile observability up -d

# Cloud-native stack (MinIO + TiTiler + Martin)
docker compose --profile cloudnative up -d

# SSO (Keycloak)
docker compose --profile sso up -d
```

---

## Optional Security Settings (`backend/.env`)

```env
# Automatically disables *.trycloudflare.com / *.vercel.app CORS wildcards in prod
ENVIRONMENT=production
CORS_ALLOW_DEV_WILDCARDS=false
CORS_ALLOWED_ORIGINS=

# Optional network / country restriction for upload & admin mutations
ADMIN_ALLOWED_IPS=                   # e.g. 172.16.0.0/12,203.0.113.10
ADMIN_ALLOWED_COUNTRIES=             # e.g. IN (uses Cloudflare CF-IPCountry)

# Upload & abuse protection defaults
UPLOAD_CHUNK_BYTES=8388608           # 8 MB chunks (safe under Cloudflare's 100 MB cap)
MAX_SINGLE_UPLOAD_BYTES=99614720     # 95 MB cap on legacy POST /api/datasets/upload
RATE_LIMIT_ENABLED=true
```
