// scripts/syncTFRs.ts
// Fetches active TFRs from AeroAPI and upserts them into nfz_zones.
// Run every 10 minutes via GitHub Actions cron.
// Never wipes existing data on failure — safe to run repeatedly.

import { snapshot } from "./airspace";
import { aero, fetchTFRs } from "./aero";
import { Pool, PoolClient } from "pg";
import dotenv from "dotenv";
import { normalizeAeroAPITFR, NFZZone, AeroAPITFR } from "./normalizeToNFZZone";

async function upsertZone(client: PoolClient, zone: NFZZone): Promise<void> {
  const result = await client.query(
    `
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
    WHERE nfz_zones.source = EXCLUDED.source
  `,
    [
      zone.external_id,
      zone.name,
      zone.reason,
      zone.source,
      zone.type,
      zone.altitude_floor,
      zone.altitude_ceiling,
      zone.start_time?.toISOString() ?? null,
      zone.end_time?.toISOString() ?? null,
      JSON.stringify(zone.geom),
    ],
  );
  if (result.rowCount !== 1) throw new Error("Source collision for " + zone.external_id);
}

// Validate the complete batch before obtaining a connection. The legacy schema
// has only Polygon and integer feet, so fail on unsupported geometry.
export async function applyBatch(pool: Pool, rows: AeroAPITFR[]) {
  if (!rows.length) throw new Error("Refusing empty legacy sync");
  await snapshot(aero(() => rows));
  const zones = rows.map((row) => {
    const zone = normalizeAeroAPITFR(row);
    if (!zone || zone.geom.type !== "Polygon") throw new Error("Unsupported legacy zone geometry");
    if (
      !Number.isSafeInteger(zone.altitude_floor) ||
      !Number.isSafeInteger(zone.altitude_ceiling)
    ) {
      throw new Error("Legacy schema requires integer feet");
    }
    return zone;
  });
  const client = await pool.connect();
  let discard = false;
  try {
    await client.query("BEGIN");
    for (const zone of zones) await upsertZone(client, zone);
    const result = await client.query(`
      DELETE FROM public.nfz_zones
      WHERE source = 'AeroAPI' AND end_time IS NOT NULL AND end_time < NOW() AND type = 'TFR'
    `);
    await client.query("COMMIT");
    return { written: zones.length, deleted: result.rowCount };
  } catch (error) {
    try {
      await client.query("ROLLBACK");
    } catch (rollback) {
      discard = true;
      throw new AggregateError([error, rollback], "Sync and rollback failed");
    }
    throw error;
  } finally {
    client.release(discard);
  }
}

export async function main() {
  dotenv.config();
  const rows = await fetchTFRs(process.env.AEROAPI_KEY ?? "");
  const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: true });
  try {
    console.log("Sync committed", await applyBatch(pool, rows));
  } finally {
    await pool.end();
  }
}

if (require.main === module)
  main().catch((error) => {
    console.error("Sync failed", error);
    process.exitCode = 1;
  });
