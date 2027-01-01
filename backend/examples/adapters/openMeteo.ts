import { createSnapshot, WeatherInput } from "../../sdk";
import { parseFeed } from "../../validation/strictJson";
import pkg from "pg";
const { Pool } = pkg;
import dotenv from "dotenv";
const BBOX = { minLat: 32.0, maxLat: 33.5, minLon: -97.5, maxLon: -96.0 };
const STEP = 0.25;
const HOURS = 12;
const BATCH_SIZE = 10;

// FIX-PRESSURE-BAND: altitude bands and the pressure level each maps to.
// Keep in sync with selectBand() in flightService.ts / ruleService.ts.
const ALTITUDE_BANDS = [
  { band: "surface", pressureLevel: null as string | null },
  { band: "925hPa", pressureLevel: "925hPa" },
  { band: "850hPa", pressureLevel: "850hPa" },
];

function cellId(lat: number, lon: number): number {
  return Math.round((lat + 90) * 1000) * 1000000 + Math.round((lon + 180) * 1000);
}

interface GridPoint {
  lat: number;
  lon: number;
  cell_id: number;
}

function generateGrid(): GridPoint[] {
  const points: GridPoint[] = [];
  for (let lat = BBOX.minLat; lat <= BBOX.maxLat; lat = +(lat + STEP).toFixed(4)) {
    for (let lon = BBOX.minLon; lon <= BBOX.maxLon; lon = +(lon + STEP).toFixed(4)) {
      points.push({ lat, lon, cell_id: cellId(lat, lon) });
    }
  }
  return points;
}

interface WeatherReading {
  cell_id: number;
  lat: number;
  lon: number;
  elevation_m: number;
  altitude_band: string;
  wind_mph: number;
  gust_mph: number | null; // null = not modeled at this level (925hPa/850hPa)
  precip: number;
  visibility: number;
  forecast_time: string; // ISO string — the hour this row represents
  fetched_at: string; // ISO string — when this sync ran
}

// FIX-API-NAMING: Open-Meteo renamed these at their 1.0.0 release for
// consistency ("windspeed_10m" -> "wind_speed_10m", etc). Using the old
// names means the API silently omits these keys from the response instead
// of erroring, which made isValidForecast() reject every point's forecast
// with no visible failure — the sync would appear to succeed while writing
// zero usable rows.
interface OpenMeteoHourly {
  time: string[];
  wind_speed_10m: number[];
  wind_gusts_10m: number[];
  precipitation: number[];
  visibility: number[];
  wind_speed_925hPa?: number[];
  wind_speed_850hPa?: number[];
}

interface OpenMeteoResponse {
  latitude: number;
  longitude: number;
  elevation: number;
  hourly: OpenMeteoHourly;
}

function isValidForecast(data: any): data is OpenMeteoResponse {
  if (!data || !data.hourly) return false;
  const h = data.hourly;
  // Validate pressure series per band before accepting the batch.
  if (
    !Array.isArray(h.time) ||
    !Array.isArray(h.wind_speed_10m) ||
    !Array.isArray(h.wind_gusts_10m) ||
    !Array.isArray(h.precipitation) ||
    !Array.isArray(h.visibility)
  )
    return false;
  if (
    h.time.length === 0 ||
    h.time.length !== h.wind_speed_10m.length ||
    h.time.length !== h.wind_gusts_10m.length ||
    h.time.length !== h.precipitation.length ||
    h.time.length !== h.visibility.length
  )
    return false;
  return true;
}

async function fetchRawWeather(points: GridPoint[], maxRetries = 3): Promise<any[]> {
  const lats = points.map((p) => p.lat).join(",");
  const lons = points.map((p) => p.lon).join(",");
  const hourlyParams = [
    "wind_speed_10m",
    "wind_gusts_10m",
    "precipitation",
    "visibility",
    "wind_speed_925hPa",
    "wind_speed_850hPa",
  ].join(",");
  const url = `https://api.open-meteo.com/v1/forecast?latitude=${lats}&longitude=${lons}&hourly=${hourlyParams}&wind_speed_unit=mph&forecast_days=2&timezone=UTC`;

  for (let attempt = 1; attempt <= maxRetries; attempt++) {
    try {
      const res = await fetch(url);
      if (res.status === 429) {
        const retryAfter = res.headers.get("Retry-After");
        const delay = retryAfter ? parseInt(retryAfter) * 1000 : 2000 * attempt;
        console.warn(`[API] Rate limited. Retrying in ${delay}ms...`);
        await new Promise((r) => setTimeout(r, delay));
        continue;
      }
      if (!res.ok) throw new Error(`Open-Meteo ${res.status}: ${await res.text()}`);
      const data = parseFeed(await res.text());
      return Array.isArray(data) ? data : [data];
    } catch (err: any) {
      if (attempt === maxRetries) throw err;
      const backoffMs = 1000 * Math.pow(2, attempt);
      console.warn(
        `[API] Fetch failed, retrying in ${backoffMs}ms... (Attempt ${attempt}/${maxRetries})`,
      );
      await new Promise((r) => setTimeout(r, backoffMs));
    }
  }
  throw new Error("Weather request retries exhausted");
}

// FIX-PRESSURE-BAND: emits one reading PER BAND per hour (surface + 925hPa +
// 850hPa), instead of one reading per hour total. Precip/visibility are
// surface-only in Open-Meteo's model — there's no per-level equivalent — so
// every band reuses the surface precip/visibility reading. That's a known
// simplification: it means precip/visibility restrictions are still
// effectively surface-based even in the 3D volume, only wind (and gust, at
// surface) are genuinely altitude-differentiated. Worth revisiting if
// precip/visibility at altitude turns out to matter for your ops profile.
export function transformToReadings(
  points: GridPoint[],
  forecasts: any[],
  now = new Date(),
): WeatherReading[] {
  if (!points.length || forecasts.length !== points.length)
    throw new Error("Incomplete weather feed");
  const nowHourISO = now.toISOString().slice(0, 13); // "2026-06-03T14"
  const fetchedAt = now.toISOString(); // sync run timestamp
  const readings: WeatherReading[] = [];

  // FIX-POINT-MATCH: Open-Meteo returns multi-location results in the same
  // order as the requested latitude/longitude lists, so pair by index
  // rather than by coordinate proximity. The API's returned lat/lon is the
  // center of whatever grid cell the model actually uses, which the docs
  // note "might be a few kilometres away" from the requested point — for
  // coarser global models that offset can exceed a fixed degree-based
  // tolerance and silently drop the point. Index pairing sidesteps that;
  // the proximity check below is now just a sanity guard against a
  // response-order mismatch, not the primary matching method.
  forecasts.forEach((rawForecast, idx) => {
    if (!isValidForecast(rawForecast)) throw new Error("Invalid forecast at " + idx);
    const point = points[idx];
    if (
      !Number.isFinite(rawForecast.latitude) ||
      !Number.isFinite(rawForecast.longitude) ||
      Math.abs(point.lat - rawForecast.latitude) > 1 ||
      Math.abs(point.lon - rawForecast.longitude) > 1
    )
      throw new Error("Unexpected forecast location");
    const times = rawForecast.hourly.time;
    const startIdx = times.findIndex((t: string) => t.startsWith(nowHourISO));
    if (startIdx < 0 || times.length - startIdx < HOURS)
      throw new Error("Incomplete forecast horizon");
    const from = startIdx;
    const elevationM = rawForecast.elevation;

    for (const { band, pressureLevel } of ALTITUDE_BANDS) {
      const pressureKey = pressureLevel ? (`wind_speed_${pressureLevel}` as const) : null;
      const pressureSeries: number[] | undefined = pressureKey
        ? (rawForecast.hourly as any)[pressureKey]
        : undefined;

      if (
        pressureLevel &&
        (!Array.isArray(pressureSeries) || pressureSeries.length !== times.length)
      ) {
        throw new Error("Missing pressure band " + band);
      }

      for (let h = 0; h < HOURS; h++) {
        const i = from + h;
        const expected = new Date(Date.parse(nowHourISO + ":00:00Z") + h * 3600000)
          .toISOString()
          .slice(0, 16);
        if (times[i] !== expected) throw new Error("Non-contiguous forecast");

        const windMph =
          band === "surface" ? rawForecast.hourly.wind_speed_10m[i] : pressureSeries![i];

        readings.push({
          cell_id: point.cell_id,
          lat: point.lat,
          lon: point.lon,
          elevation_m: elevationM,
          altitude_band: band,
          wind_mph: windMph,
          gust_mph: band === "surface" ? rawForecast.hourly.wind_gusts_10m[i] : null,
          precip: rawForecast.hourly.precipitation[i],
          visibility: rawForecast.hourly.visibility[i],
          forecast_time: new Date(times[i] + ":00Z").toISOString(), // the hour this row IS
          fetched_at: fetchedAt, // when we synced
        });
      }
    }
  });

  return readings;
}

export function weatherInputFromRows(rows: WeatherReading[], source = "Open-Meteo"): WeatherInput {
  if (!rows.length) throw new Error("Empty weather sync");
  const observedAt = rows[0].fetched_at;
  const records = rows.map((r) => {
    if (r.fetched_at !== observedAt || !Number.isSafeInteger(r.cell_id))
      throw new Error("Invalid weather row identity");
    return {
      id: JSON.stringify([r.cell_id, r.altitude_band, r.forecast_time]),
      geometry: { type: "Point" as const, coordinates: [r.lon, r.lat] as [number, number] },
      forecastAt: r.forecast_time,
      level: r.altitude_band,
      elevationM: r.elevation_m,
      windMph: r.wind_mph,
      gustMph: r.gust_mph,
      precipitationMm: r.precip,
      visibilityM: r.visibility,
    };
  });
  return {
    navguard: "navguard/input-v1",
    layer: "weather",
    datasets: [
      { source, count: records.length, records, observedAt, validUntil: null, coverage: null },
    ],
  };
}

async function upsertBatch(pool: pkg.PoolClient, readings: WeatherReading[]): Promise<void> {
  if (!readings.length) return;

  // FIX-PRESSURE-BAND: altitude_band and gust_mph are now actually in the
  // column list and UNNEST array — this was the root cause of 925hPa/850hPa
  // queries always returning zero rows.
  await pool.query(
    `
    INSERT INTO public.weather_grid
      (cell_id, geom, elevation_m, altitude_band, wind_mph, gust_mph, precip, visibility, forecast_time, fetched_at)
    SELECT
      cell_id,
      ST_SetSRID(ST_MakePoint(lon, lat), 4326),
      elev, band, wind, gust, precip, vis,
      ft::timestamptz,
      fa::timestamptz
    FROM UNNEST(
      $1::bigint[], $2::float[], $3::float[], $4::float[], $5::text[],
      $6::float[], $7::float[], $8::float[], $9::float[],
      $10::text[], $11::text[]
    ) AS t(cell_id, lat, lon, elev, band, wind, gust, precip, vis, ft, fa)
    ON CONFLICT (cell_id, altitude_band, forecast_time)
    DO UPDATE SET
      wind_mph      = EXCLUDED.wind_mph,
      gust_mph      = EXCLUDED.gust_mph,
      precip        = EXCLUDED.precip,
      visibility    = EXCLUDED.visibility,
      elevation_m   = EXCLUDED.elevation_m,
      geom          = EXCLUDED.geom,
      fetched_at    = EXCLUDED.fetched_at
  `,
    [
      readings.map((r) => r.cell_id),
      readings.map((r) => r.lat),
      readings.map((r) => r.lon),
      readings.map((r) => r.elevation_m),
      readings.map((r) => r.altitude_band),
      readings.map((r) => r.wind_mph),
      readings.map((r) => r.gust_mph),
      readings.map((r) => r.precip),
      readings.map((r) => r.visibility),
      readings.map((r) => r.forecast_time),
      readings.map((r) => r.fetched_at),
    ],
  );
}

async function deleteStale(pool: pkg.PoolClient): Promise<number> {
  // Delete rows whose forecast_time is in the past — no longer useful
  // Keep rows fetched within last 50 minutes in case of brief API outage
  const { rowCount } = await pool.query(`
    DELETE FROM public.weather_grid
    WHERE forecast_time < NOW() - INTERVAL '1 hour'
      AND fetched_at < NOW() - INTERVAL '50 minutes'
  `);
  return rowCount ?? 0;
}

export async function main() {
  console.log(
    `[${new Date().toISOString()}] Starting weather grid sync (${HOURS}h forecast, ${ALTITUDE_BANDS.length} bands)...`,
  );
  const grid = generateGrid();
  console.log(
    `Grid: ${grid.length} points × ${HOURS} hours × ${ALTITUDE_BANDS.length} bands = up to ${grid.length * HOURS * ALTITUDE_BANDS.length} readings`,
  );

  const rows: WeatherReading[] = [];
  const now = new Date();
  for (let i = 0; i < grid.length; i += BATCH_SIZE) {
    const batch = grid.slice(i, i + BATCH_SIZE);
    rows.push(...transformToReadings(batch, await fetchRawWeather(batch), now));
    if (i + BATCH_SIZE < grid.length) await new Promise((r) => setTimeout(r, 150));
  }
  dotenv.config();
  const pool = new Pool({
    connectionString: process.env.DATABASE_URL,
    ssl: process.env.NODE_ENV === "production",
  });
  try {
    await applyWeatherBatch(pool, rows);
  } finally {
    await pool.end();
  }
}

export async function applyWeatherBatch(pool: pkg.Pool, rows: WeatherReading[]) {
  // Reject malformed rows before touching the legacy store. Its columns require
  // complete measurements, unlike the portable nullable interchange.
  createSnapshot(weatherInputFromRows(rows));
  if (
    rows.some((r) =>
      [
        r.elevation_m,
        r.wind_mph,
        r.precip,
        r.visibility,
        ...(r.altitude_band === "surface" ? [r.gust_mph] : []),
      ].some((v) => v == null),
    )
  )
    throw new Error("Missing legacy weather measurement");
  const client = await pool.connect();
  let discard = false;
  try {
    await client.query("BEGIN");
    await upsertBatch(client, rows);
    const removed = await deleteStale(client);
    await client.query("COMMIT");
    console.log("Committed", rows.length, "removed", removed);
  } catch (error) {
    try {
      await client.query("ROLLBACK");
    } catch (rollback) {
      discard = true;
      throw new AggregateError([error, rollback], "Weather rollback failed");
    }
    throw error;
  } finally {
    client.release(discard);
  }
}

if (require.main === module)
  main().catch((error) => {
    console.error("Weather sync failed", error);
    process.exitCode = 1;
  });
