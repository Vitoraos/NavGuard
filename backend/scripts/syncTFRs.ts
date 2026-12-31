// scripts/syncTFRs.ts
// Fetches active TFRs from AeroAPI and upserts them into nfz_zones.
// Run every 10 minutes via GitHub Actions cron.
// Never wipes existing data on failure — safe to run repeatedly.

import { fetchTFRs } from "./aero";
import { Pool } from "pg";
import dotenv from "dotenv";
import { normalizeAeroAPITFR, NFZZone, AeroAPITFR } from "./normalizeToNFZZone";

dotenv.config();

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: { rejectUnauthorized: false },
});

async function upsertZone(zone: NFZZone): Promise<void> {
  await pool.query(`
    INSERT INTO public.nfz_zones
      (external_id, name, reason, source, type,
       altitude_floor, altitude_ceiling, start_time, end_time, last_synced, geom)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,NOW(),ST_SetSRID(ST_GeomFromGeoJSON($10),4326))
    ON CONFLICT (external_id) DO UPDATE SET
      name             = EXCLUDED.name,
      reason           = EXCLUDED.reason,
      type             = EXCLUDED.type,
      altitude_floor   = EXCLUDED.altitude_floor,
      altitude_ceiling = EXCLUDED.altitude_ceiling,
      start_time       = EXCLUDED.start_time,
      end_time         = EXCLUDED.end_time,
      last_synced      = NOW(),
      geom             = EXCLUDED.geom
  `, [
    zone.external_id, zone.name, zone.reason, zone.source, zone.type,
    zone.altitude_floor, zone.altitude_ceiling,
    zone.start_time?.toISOString() ?? null,
    zone.end_time?.toISOString()   ?? null,
    JSON.stringify(zone.geom),
  ]);
}

async function deleteExpired(): Promise<number> {
  const result = await pool.query(`
    DELETE FROM public.nfz_zones
    WHERE end_time IS NOT NULL AND end_time < NOW() AND type = 'TFR'
  `);
  return result.rowCount ?? 0;
}

async function main() {
  console.log(`[${new Date().toISOString()}] Starting TFR sync...`);

  let rawTFRs: AeroAPITFR[];
  try {
    rawTFRs = await fetchTFRs(process.env.AEROAPI_KEY ?? "");
    console.log(`Fetched ${rawTFRs.length} TFRs from AeroAPI`);
  } catch (err) {
    console.error("Failed to fetch from AeroAPI:", err);
    process.exit(1);
  }

  let inserted = 0, skipped = 0;
  for (const raw of rawTFRs) {
    const zone = normalizeAeroAPITFR(raw);
    if (!zone) { skipped++; continue; }
    try {
      await upsertZone(zone);
      inserted++;
    } catch (err) {
      console.error(`Failed to upsert zone ${raw.tfr_id}:`, err);
      skipped++;
    }
  }

  const deleted = await deleteExpired();
  console.log(`Sync complete — inserted/updated: ${inserted}, skipped: ${skipped}, deleted expired: ${deleted}`);
  await pool.end();
}

main().catch((err) => { console.error("Sync crashed:", err); process.exit(1); });
