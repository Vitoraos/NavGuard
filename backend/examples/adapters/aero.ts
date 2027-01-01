import { AeroAPITFR, circleToPolygon } from "./normalizeToNFZZone";
import { parseFeed } from "../../validation/strictJson";
import { provider, Limit, Provider, Metadata } from "./airspace";

const AEROAPI_BASE = "https://aeroapi.flightaware.com/aeroapi";

export const DFW_BBOX = {
  minLat: 31.5,
  maxLat: 34.0,
  minLon: -98.5,
  maxLon: -95.5,
};

export async function fetchTFRs(key: string, bounds = DFW_BBOX): Promise<AeroAPITFR[]> {
  if (!key) throw new Error("Missing AeroAPI key");
  const url =
    `${AEROAPI_BASE}/tfrs?` +
    `min_latitude=${bounds.minLat}&max_latitude=${bounds.maxLat}` +
    `&min_longitude=${bounds.minLon}&max_longitude=${bounds.maxLon}`;

  const seen = new Set<string>();
  const ids = new Set<string>();
  const rows: AeroAPITFR[] = [];
  let page = new URL(url);
  let total: number | undefined;
  while (true) {
    if (seen.size >= 100 || seen.has(page.href)) throw new Error("Pagination cycle or limit");
    seen.add(page.href);
    const res = await fetch(page.href, {
      headers: { "x-apikey": key, Accept: "application/json" },
      redirect: "error",
      signal: AbortSignal.timeout(15000),
    });
    if (!res.ok) throw new Error("AeroAPI error " + res.status);
    const data = parseFeed(await res.text());
    const next = continuation(data);
    if (data.total_count !== undefined) {
      if (
        !Number.isSafeInteger(data.total_count) ||
        data.total_count < 0 ||
        (total !== undefined && total !== data.total_count)
      )
        throw new Error("Invalid page total");
      total = data.total_count;
    }
    for (const row of data.tfrs) {
      if (typeof row?.tfr_id !== "string" || !row.tfr_id.trim() || ids.has(row.tfr_id)) {
        throw new Error("Missing or duplicate TFR id");
      }
      ids.add(row.tfr_id);
      rows.push(row);
    }
    if (next === null) break;
    page = new URL(next, page);
    if (
      page.origin !== new URL(AEROAPI_BASE).origin ||
      page.pathname !== "/aeroapi/tfrs" ||
      page.username ||
      page.password ||
      page.hash
    )
      throw new Error("Invalid continuation URL");
  }
  if (total !== undefined && total !== rows.length) throw new Error("Incomplete page count");
  return rows;
}

function continuation(data: any): string | null {
  if (!Array.isArray(data?.tfrs)) throw new Error("Missing TFR array");
  if (data.links != null && (typeof data.links !== "object" || Array.isArray(data.links))) {
    throw new Error("Invalid page links");
  }
  const next = data.links?.next ?? null;
  if (next !== null && (typeof next !== "string" || !next.trim()))
    throw new Error("Invalid next page");
  if (data.next != null || data.next_cursor != null || (data.has_more && !next)) {
    throw new Error("Unsupported continuation");
  }
  return next;
}

export function archive(data: any): AeroAPITFR[] {
  if (
    continuation(data) !== null ||
    (data.total_count !== undefined && data.total_count !== data.tfrs.length)
  ) {
    throw new Error("Incomplete archive");
  }
  return data.tfrs;
}

function altitude(raw: AeroAPITFR["altitude_lower"]): Limit | null {
  if (raw == null) return null;
  const unit = raw.units.toUpperCase();
  if (unit === "FL") return { value: raw.value, unit, reference: "STD" };
  if (unit !== "FT" && unit !== "M") throw new Error("Unknown altitude unit");
  return { value: raw.value, unit: unit === "FT" ? "ft" : "m", reference: "unknown" };
}

// Accept archived records or a caller-supplied fetcher. No implicit credentials.
export function aero(read: Provider<AeroAPITFR>["read"], source = "AeroAPI", metadata?: Metadata) {
  return provider<AeroAPITFR>({
    source,
    metadata,
    read,
    map(row) {
      let geometry = row.geometry;
      if (
        geometry === undefined &&
        row.center &&
        typeof row.radius_nm === "number" &&
        row.radius_nm > 0
      ) {
        const { latitude, longitude } = row.center;
        if (!Number.isFinite(latitude) || !Number.isFinite(longitude))
          throw new Error("Invalid center");
        geometry = circleToPolygon(latitude, longitude, row.radius_nm);
      }
      return {
        id: row.tfr_id,
        name: row.name ?? row.tfr_id,
        kind: row.type ?? "TFR",
        reason: row.reason ?? null,
        start: row.effective_start ?? null,
        end: row.effective_end ?? null,
        lower: altitude(row.altitude_lower),
        upper: altitude(row.altitude_upper),
        geometry,
      };
    },
  });
}
