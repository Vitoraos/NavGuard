# NavGuard

Bring your own airspace and weather data. NavGuard validates one versioned input format and returns GeoJSON for applications and research tools.

[Offline analysis engine](backend/core/engine/README.md) · [Integration guide](backend/contracts/README.md) · [Airspace input](backend/examples/airspace.json) · [Weather input](backend/examples/weather.json) · [Optional adapters](backend/examples/adapters/)

```sh
cd backend
npm ci --ignore-scripts
npm run build:sdk
node dist/portable/sdk/cli.js examples/airspace.json
```

The standalone SDK runs offline. The output describes the data supplied by the caller and cannot establish flight clearance.

## Legacy HTTP service

The remaining sections describe the separate PostgreSQL and Redis application. Its database projections, endpoints and scheduled example jobs are independent of the portable SDK.

[![TypeScript](https://img.shields.io/badge/TypeScript-5.3-blue?logo=typescript)](https://www.typescriptlang.org/)
[![Node](https://img.shields.io/badge/Node-18%2B-green?logo=node.js)](https://nodejs.org/)
[![PostGIS](https://img.shields.io/badge/PostGIS-3.4-orange?logo=postgresql)](https://postgis.net/)
[![Redis](https://img.shields.io/badge/Redis-7-red?logo=redis)](https://redis.io/)
[![License](https://img.shields.io/badge/License-MIT-black)](LICENSE)

---

## Table of Contents

- [Overview](#overview)
- [Architecture](#architecture)
- [Key Features](#key-features)
- [API Reference](#api-reference)
- [Database Schema](#database-schema)
- [Environment Variables](#environment-variables)
- [Quick Start](#quick-start)
- [Sync Jobs](#sync-jobs)
- [Deployment](#deployment)
- [Monitoring & Alerting](#monitoring--alerting)
- [License](#license)

---

## Overview

NavGuard is the backend engine for a drone compliance SaaS. It ingests live Temporary Flight Restrictions (TFRs) from [AeroAPI](https://flightaware.com/commercial/aeroapi/), hourly weather forecasts from [Open-Meteo](https://open-meteo.com/), and exposes a REST + SSE API that answers three critical questions for drone operators:

1. **Can I fly this route?** — Pre-flight airspace & weather scan (`POST /scan`)
2. **Is my airspace still safe?** — Live zone monitoring with 5-minute polling (`POST /zones` + SSE stream)
3. **Am I still compliant right now?** — In-flight position checks with heading-aware ETA (`POST /flight/:id/position`)

The system is built around **3D volumetric analysis** — weather and restrictions are evaluated across altitude bands (`surface`, `925hPa`, `850hPa`) so a delivery drone at 300 ft AGL and a survey drone at 4,000 ft MSL are never evaluated against the same atmospheric slice.

---

## Architecture

```
┌─────────────────────────────────────────────────────────────────────────────┐
│                              CLIENT LAYER                                    │
│  ┌──────────────┐  ┌──────────────┐  ┌──────────────┐  ┌─────────────────┐  │
│  │ Flight Planner│  │ GCS / Ground │  │   Monitor    │  │  Router / FMS   │  │
│  │   (Scan)      │  │  Station     │  │  Dashboard   │  │                 │  │
│  └──────┬───────┘  └──────┬───────┘  └──────┬───────┘  └────────┬────────┘  │
└─────────┼────────────────┼────────────────┼─────────────────┼───────────┘
          │                │                │                 │
          ▼                ▼                ▼                 ▼
┌─────────────────────────────────────────────────────────────────────────────┐
│                           API GATEWAY (Express)                              │
│  ┌─────────────┐ ┌─────────────┐ ┌─────────────┐ ┌─────────────────────────┐ │
│  │  Auth       │ │   Scan      │ │   Zones     │ │      Flight Sessions    │ │
│  │ Middleware  │ │ Controller  │ │ Controller  │ │      Controller         │ │
│  │ (API Keys)  │ │             │ │             │ │                         │ │
│  └──────┬──────┘ └──────┬──────┘ └──────┬──────┘ └───────────┬─────────────┘ │
└─────────┼───────────────┼───────────────┼────────────────────┼───────────────┘
          │               │               │                    │
          ▼               ▼               ▼                    ▼
┌─────────────────────────────────────────────────────────────────────────────┐
│                           SERVICE LAYER                                      │
│  ┌──────────────┐ ┌──────────────┐ ┌──────────────┐ ┌──────────────────────┐ │
│  │ ruleService  │ │ zoneEngine   │ │ flightService│ │    monitorService    │ │
│  │              │ │              │ │              │ │   (Redis Pub/Sub)    │ │
│  │ • Airspace   │ │ • Safe vol   │ │ • Position   │ │ • SSE broadcast      │ │
│  │   queries    │ │ • No-fly     │ │   checks     │ │ • Distributed lock   │ │
│  │ • Weather    │ │   union      │ │ • ETA / div  │ │ • Session TTL        │ │
│  │   timeline   │ │ • Violation  │ │ • IDW interp │ │ • Snapshot replay    │ │
│  │   (minute)   │ │   detection  │ │ • Horizon    │ │                      │ │
│  └──────────────┘ └──────────────┘ └──────────────┘ └──────────────────────┘ │
└─────────────────────────────────────────────────────────────────────────────┘
          │               │               │                    │
          ▼               ▼               ▼                    ▼
┌─────────────────────────────────────────────────────────────────────────────┐
│                           DATA LAYER                                         │
│  ┌─────────────────────────────┐    ┌─────────────────────────────────────┐ │
│  │      PostgreSQL + PostGIS   │    │              Redis                  │ │
│  │  ┌─────────┐ ┌───────────┐  │    │  ┌─────────┐ ┌─────────┐ ┌───────┐ │ │
│  │  │nfz_zones│ │weather_grid│  │    │  │ session │ │  lock   │ │ viol  │ │ │
│  │  │(TFR/NFZ)│ │(hourly)    │  │    │  │  meta   │ │  poll   │ │ set   │ │ │
│  │  └─────────┘ └───────────┘  │    │  │  snap   │ │  pubsub │ │       │ │ │
│  │  ┌─────────┐ ┌───────────┐  │    │  └─────────┘ └─────────┘ └───────┘ │ │
│  │  │flight_  │ │audit_log  │  │    │                                     │ │
│  │  │sessions │ │           │  │    │                                     │ │
│  │  └─────────┘ └───────────┘  │    │                                     │ │
│  └─────────────────────────────┘    └─────────────────────────────────────┘ │
└─────────────────────────────────────────────────────────────────────────────┘
          ▲                                    ▲
          │                                    │
┌─────────┴────────────────────────────────────┴─────────────────────────────┐
│                           SYNC LAYER (Cron / GitHub Actions)                 │
│  ┌─────────────────────────┐              ┌───────────────────────────────┐  │
│  │   scripts/syncTFRs.ts   │              │  scripts/syncWeatherGrid.ts   │  │
│  │   • AeroAPI fetch       │              │  • Open-Meteo batch fetch     │  │
│  │   • Normalize → NFZZone │              │  • 3-band write (surface/     │  │
│  │   • Upsert / expire     │              │     925hPa / 850hPa)          │  │
│  │                         │              │  • IDW-ready grid             │  │
│  └─────────────────────────┘              └───────────────────────────────┘  │
└─────────────────────────────────────────────────────────────────────────────┘
```

### Design Principles

| Principle | Implementation |
|-----------|----------------|
| **Safety-first** | Stale TFR or weather data triggers a `503 airspace_data_stale` — we refuse to return a "safe" answer against untrustworthy data. |
| **3D-aware** | Altitude bands (`surface` / `925hPa` / `850hPa`) mean wind, gust, and restriction queries are always scoped to the actual flight volume. |
| **Smooth interpolation** | Weather is blended via **Inverse Distance Weighting (IDW)** across the 4 nearest grid cells — no hard jumps at cell boundaries. |
| **Distributed by default** | Redis-backed pub/sub + distributed polling locks let you scale the API horizontally without SSE session affinity. |
| **Audit everything** | Every decision (scan, position check, zone compute) is hashed and logged to `audit_log` for post-flight analysis and compliance evidence. |

---

## Key Features

### 1. Pre-Flight Route Scanning (`POST /scan`)
Computes the safe airspace corridor between an origin and destination, accounting for:
- Active TFRs and permanent NFZs intersecting the buffered flight line
- Weather restrictions along the route timeline (minute-by-minute ETA-matched forecast)
- Contingency landing site validation
- Automatic flight duration estimation with configurable drone speed

Returns a GeoJSON `safe_airspace` polygon, `no_fly` unions, `restricted_windows`, and a `path_connected` boolean. If the safe volume is fractured into disconnected pieces, `safe_fragments` is returned so the client can suggest alternate waypoints.

### 2. Live Zone Monitoring (`POST /zones` + SSE)
For persistent operations (e.g., a delivery hub monitoring a 30×30 km service area):
- Creates a **monitor session** backed by Redis with 12-hour TTL
- Opens an SSE stream at `/api/zones/stream/:sessionId`
- Re-computes the safe volume every **5 minutes** via distributed lock (only one instance polls per session)
- Diffs violated grid points against the previous tick and emits `zone_update` events with `new_violations` and `recovered_ids`
- Reconnecting clients receive the last snapshot immediately

### 3. In-Flight Position Checks (`POST /flight/:id/position`)
Real-time compliance telemetry with sophisticated kinematic awareness:
- **Heading-aware ETA**: Uses the dot product of reported heading vs. bearing-to-destination. A drone flying perpendicular to its destination line gets a realistic (longer) ETA instead of `distance / speed`.
- **Closure factor & divergence tracking**: Detects sustained off-course flight via Redis. Alerts fire once after 20 seconds of low closure, then re-alert at most every 60 seconds.
- **Immediate horizon scan**: Checks the weather corridor ahead of the drone (up to 120 seconds or 5 km) along its actual heading vector, not just the current position.
- **Safe airspace validation**: Verifies the drone is still inside its pre-computed safe volume and hasn't drifted into a newly activated TFR.

### 4. Weather Grid Sync
- Fetches 12-hour hourly forecasts from Open-Meteo across a configurable bounding box
- Writes **three altitude bands** per grid point per hour (`surface`, `925hPa`, `850hPa`)
- Includes **wind gusts** (`wind_gusts_10m`) alongside sustained wind — a critical distinction for small airframes
- Uses index-assisted KNN (`<->` operator) for fast nearest-cell lookups

### 5. TFR Sync
- Pulls active TFRs from FlightAware AeroAPI within a configurable bounding box
- Normalizes every source into a consistent `NFZZone` shape — swap AeroAPI for FAA NOTAM later without touching downstream code
- Upserts into `nfz_zones` with conflict resolution; expired TFRs are auto-deleted
- Circle geometries (center + radius) are tessellated into 64-point polygons for PostGIS compatibility

---

## API Reference

### Authentication
All endpoints (except `/health`) require an active API key in the header:
```
X-API-Key: <your-key>
```

### Endpoints

| Method | Path | Description |
|--------|------|-------------|
| `GET` | `/health` | Liveness probe |
| `POST` | `/api/scan` | Pre-flight airspace & weather scan |
| `POST` | `/api/zones` | Initialize a monitor session |
| `GET` | `/api/zones/stream/:sessionId` | SSE stream for live zone updates |
| `POST` | `/api/flight/start` | Begin a flight session |
| `POST` | `/api/flight/:id/position` | In-flight position update |
| `POST` | `/api/flight/:id/contingency` | Update contingency landing point |
| `DELETE` | `/api/flight/:id` | End flight session |

#### `POST /api/scan`
**Body:**
```json
{
  "origin": { "lat": 32.7767, "lon": -96.7970 },
  "destination": { "lat": 32.8975, "lon": -97.0404 },
  "buffer_km": 10,
  "altitude_floor": 0,
  "altitude_ceiling": 400,
  "start_time": "2026-08-07T14:00:00Z",
  "thresholds": {
    "max_wind_mph": 25,
    "max_gust_mph": 35,
    "max_precip": 2,
    "min_visibility": 1000
  },
  "contingency_landing": { "lat": 32.85, "lon": -96.92 },
  "ground_speed_kmh": 48
}
```

**Response (200 — path connected):**
```json
{
  "safe_airspace": { "type": "Polygon", "coordinates": [...] },
  "corridor": { "type": "Polygon", "coordinates": [...] },
  "no_fly": { "regulatory": {...}, "weather": null },
  "restrictions": [...],
  "path_connected": true,
  "has_weather_warning": false,
  "restricted_windows": [],
  "flight_window": {
    "start": "2026-08-07T14:00:00.000Z",
    "end": "2026-08-07T14:22:00.000Z",
    "estimated_minutes": 22,
    "speed_kmh": 48
  },
  "weather": { "data_freshness": "2026-08-07T13:45:00.000Z", "stale": false, "stale_minutes": 15 },
  "contingency": { "cleared": true, "restrictions": [], "weather_clear": true, "no_fly": {...} }
}
```

**Response (422 — path blocked):**
```json
{
  "error": "flight_path_blocked",
  "reason": "Airspace or weather restriction creates disconnected safe space...",
  "safe_fragments": [...],
  "restricted_windows": [...]
}
```

**Response (503 — stale data):**
```json
{
  "error": "airspace_data_stale",
  "last_synced": "2026-08-07T12:30:00.000Z",
  "message": "TFR data older than 15 minutes. Do not use for active flight planning."
}
```

#### `POST /api/flight/start`
**Body:**
```json
{
  "destination": { "lat": 32.8975, "lon": -97.0404 },
  "altitude_ceiling": 400,
  "safe_airspace": { "type": "Polygon", "coordinates": [...] },
  "monitor_session_id": "550e8400-e29b-41d4-a716-446655440000"
}
```

**Response:**
```json
{
  "flight_session_id": "f47ac10b-58cc-4372-a567-0e02b2c3d479",
  "expires_at": "2026-08-07T16:00:00.000Z",
  "message": "Flight session started. Send GPS position to /api/flight/:id/position"
}
```

#### `POST /api/flight/:id/position`
**Body:**
```json
{
  "lat": 32.81,
  "lon": -96.91,
  "altitude": 150,
  "ground_speed_ms": 13.4,
  "heading": 285,
  "thresholds": { "max_wind_mph": 25, "max_gust_mph": 35, "max_precip": 2, "min_visibility": 1000 }
}
```

**Response:**
```json
{
  "safe": true,
  "inside_safe_airspace": true,
  "new_tfr_activated": false,
  "tfr_name": null,
  "current_weather": {
    "restricted": false,
    "wind_mph": 12.3,
    "gust_mph": 18.5,
    "precip": 0,
    "visibility": 16093,
    "reasons": [],
    "cells_used": 4
  },
  "remaining_minutes": 8,
  "on_course": true,
  "closure_factor": 0.97,
  "seconds_off_course": 0,
  "path_weather_safe": true,
  "alert_pushed": false,
  "checked_at": "2026-08-07T14:05:32.000Z"
}
```

---

## Database Schema

### `nfz_zones`
```sql
CREATE TABLE nfz_zones (
  id              SERIAL PRIMARY KEY,
  external_id     TEXT UNIQUE NOT NULL,
  name            TEXT,
  reason          TEXT,
  source          TEXT,
  type            TEXT CHECK (type IN ('TFR','NFZ','NOTAM')),
  altitude_floor  INT DEFAULT 0,
  altitude_ceiling INT DEFAULT 18000,
  start_time      TIMESTAMPTZ,
  end_time        TIMESTAMPTZ,
  last_synced     TIMESTAMPTZ DEFAULT NOW(),
  geom            GEOMETRY(Polygon, 4326)
);
CREATE INDEX nfz_geom_idx ON nfz_zones USING GIST (geom);
```

### `weather_grid`
```sql
CREATE TABLE weather_grid (
  cell_id         BIGINT,
  geom            GEOMETRY(Point, 4326),
  elevation_m     FLOAT,
  altitude_band   TEXT CHECK (altitude_band IN ('surface','925hPa','850hPa')),
  wind_mph        FLOAT,
  gust_mph        FLOAT,
  precip          FLOAT,
  visibility      FLOAT,
  forecast_time   TIMESTAMPTZ,
  fetched_at      TIMESTAMPTZ,
  PRIMARY KEY (cell_id, altitude_band, forecast_time)
);
CREATE INDEX weather_grid_geom_gist ON weather_grid USING GIST (geom);
```

### `flight_sessions`
```sql
CREATE TABLE flight_sessions (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  api_key_id            TEXT NOT NULL,
  destination_lat       FLOAT,
  destination_lon       FLOAT,
  altitude_floor        INT DEFAULT 0,
  altitude_ceiling      INT DEFAULT 400,
  safe_airspace         GEOMETRY,
  monitor_session_id    UUID,
  expires_at            TIMESTAMPTZ DEFAULT NOW() + INTERVAL '2 hours',
  created_at            TIMESTAMPTZ DEFAULT NOW(),
  contingency_lat       FLOAT,
  contingency_lon       FLOAT,
  contingency_cleared   BOOLEAN,
  contingency_checked_at TIMESTAMPTZ,
  contingency_restrictions JSONB
);
```

### `weather_monitor_sessions`
```sql
CREATE TABLE weather_monitor_sessions (
  id                UUID PRIMARY KEY,
  bbox              JSONB NOT NULL,
  thresholds        JSONB NOT NULL,
  altitude_floor    INT DEFAULT 0,
  altitude_ceiling  INT DEFAULT 400,
  last_snapshot     JSONB,
  expires_at        TIMESTAMPTZ DEFAULT NOW() + INTERVAL '12 hours',
  created_at        TIMESTAMPTZ DEFAULT NOW()
);
```

### `audit_log`
```sql
CREATE TABLE audit_log (
  id                SERIAL PRIMARY KEY,
  api_key_id        TEXT,
  endpoint          TEXT,
  flight_session_id UUID,
  decision_summary  JSONB,
  response_hash     TEXT,
  computed_at       TIMESTAMPTZ DEFAULT NOW()
);
```

---

## Environment Variables

| Variable | Required | Default | Description |
|----------|----------|---------|-------------|
| `DATABASE_URL` | ✅ | — | PostgreSQL connection string |
| `REDIS_URL` | ✅ | — | Redis connection string (TLS for production) |
| `AEROAPI_KEY` | ✅ | — | FlightAware AeroAPI key |
| `PORT` | ❌ | `4000` | HTTP server port |
| `NODE_ENV` | ❌ | — | Set to `production` to enable TLS for DB/Redis |
| `DEFAULT_DRONE_SPEED_KMH` | ❌ | `48` | Default speed for ETA estimation |
| `DURATION_BUFFER` | ❌ | `1.5` | ETA multiplier (headwind/diversion margin) |
| `CLOSURE_FLOOR` | ❌ | `0.05` | Minimum closure factor clamp |
| `DIVERGENCE_ALERT_SECONDS` | ❌ | `20` | Seconds off-course before first alert |
| `DIVERGENCE_REALERT_SECONDS` | ❌ | `60` | Minimum seconds between re-alerts |
| `HORIZON_MAX_SECONDS` | ❌ | `120` | Lookahead window for immediate weather scan |
| `HORIZON_MAX_DISTANCE_M` | ❌ | `5000` | Max lookahead distance |
| `IDW_NEAREST_N` | ❌ | `4` | Number of grid cells for weather interpolation |
| `WEATHER_DATA_STALE_MIN` | ❌ | `40` | Weather data freshness threshold (minutes) |
| `WEATHER_STALE_MINUTES` | ❌ | `35` | Staleness threshold for weather freshness API |

---

## Quick Start

### Prerequisites
- Node.js 18+
- PostgreSQL 14+ with PostGIS extension
- Redis 7+ (or Upstash / Redis Cloud)

### 1. Clone & Install
```bash
git clone https://github.com/your-org/navguard-core.git
cd navguard-core/backend
npm install
```

### 2. Database Setup
```bash
# Enable PostGIS on your database
psql $DATABASE_URL -c "CREATE EXTENSION IF NOT EXISTS postgis;"

# Run schema (see Database Schema section above or your migration tool)
```

### 3. Configure Environment
```bash
cp .env.example .env
# Edit .env with your DATABASE_URL, REDIS_URL, and AEROAPI_KEY
```

### 4. Run Sync Jobs (one-time or via cron)
```bash
# Fetch TFRs
npm run sync:tfrs

# Fetch weather grid (run every hour via cron/GitHub Actions)
npm run sync:weather
```

### 5. Start Server
```bash
# Development
npm run dev

# Production
npm run build
npm start
```

---

## Sync Jobs

### `scripts/syncTFRs.ts`
Fetches active TFRs from AeroAPI and upserts them into `nfz_zones`. Safe to run repeatedly — uses `ON CONFLICT` upsert and deletes expired rows. Recommended schedule: **every 10 minutes**.

### `scripts/syncWeatherGrid.ts`
Fetches a 12-hour hourly forecast from Open-Meteo across a configurable bounding box. Writes one row per grid point per hour per altitude band. Recommended schedule: **every hour**.

### GitHub Actions Example
```yaml
name: Sync TFRs
on:
  schedule:
    - cron: '*/10 * * * *'
jobs:
  sync:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: '20'
      - run: npm ci
      - run: npm run sync:tfrs
        env:
          DATABASE_URL: ${{ secrets.DATABASE_URL }}
          AEROAPI_KEY: ${{ secrets.AEROAPI_KEY }}
```

---

## Deployment

### Horizontal Scaling
NavGuard is stateless except for SSE client sockets. Redis handles:
- Session metadata and snapshots
- Distributed polling locks (`lock:poll:{sessionId}`)
- Pub/Sub fan-out for zone updates across instances

You can run `N` API instances behind any load balancer — SSE clients will receive broadcasts from whichever instance is holding the polling lock.

### Health Checks
```bash
curl https://api.navguard.io/health
# → { "status": "ok", "message": "Drone Compliance Core Backend is alive" }
```

### Recommended Infrastructure
| Component | Spec | Notes |
|-----------|------|-------|
| API Server | 2+ vCPU, 4GB RAM | Stateless, scale horizontally |
| PostgreSQL | 2 vCPU, 8GB RAM | PostGIS required; SSD recommended for geospatial queries |
| Redis | 1GB | Upstash or Elasticache; pub/sub enabled |
| Sync Runner | GitHub Actions / Cron | Runs `syncTFRs` every 10 min, `syncWeatherGrid` hourly |

---

## Monitoring & Alerting

### Key Metrics to Watch
| Metric | Source | Alert When |
|--------|--------|------------|
| `tfr_last_synced` | `nfz_zones` | > 15 minutes old |
| `weather_freshness` | `weather_grid` | > 40 minutes old |
| `audit_log` write latency | Application | > 500ms (should be fire-and-forget) |
| SSE client count | `monitorService` logs | Unexpected drop |
| `flight_sessions` expired rate | DB | Spikes may indicate client bugs |

### Logs
All services prefix logs with their namespace:
```
[monitor] Session created in Redis: 550e8400-...
[monitor] ALERT — session 550e8400-...: 3 new violation(s)
[audit] Failed to write audit row: <error>
[redis] Connected
```

---

## License

MIT © EO7

---

> *Built for operators who can't afford to guess whether the sky is open.*

