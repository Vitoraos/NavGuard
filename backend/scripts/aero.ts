import { AeroAPITFR, circleToPolygon } from "./normalizeToNFZZone";
import { provider, Limit, Provider } from "./airspace";

const AEROAPI_BASE = "https://aeroapi.flightaware.com/aeroapi";


export const DFW_BBOX = {
  minLat: 31.5, maxLat: 34.0,
  minLon: -98.5, maxLon: -95.5,
};

export async function fetchTFRs(key: string, bounds = DFW_BBOX): Promise<AeroAPITFR[]> {
  if (!key) throw new Error("Missing AeroAPI key");
  const url =
    `${AEROAPI_BASE}/tfrs?` +
    `min_latitude=${bounds.minLat}&max_latitude=${bounds.maxLat}` +
    `&min_longitude=${bounds.minLon}&max_longitude=${bounds.maxLon}`;

  const res = await fetch(url, {
    headers: { "x-apikey": key, "Accept": "application/json; charset=UTF-8" },
  });

  if (!res.ok) {
    throw new Error(`AeroAPI error ${res.status}`);
  }

  const data = await res.json();
  if (!Array.isArray(data?.tfrs)) throw new Error("Missing TFR array");
  return data.tfrs;
}

function altitude(raw: AeroAPITFR["altitude_lower"]): Limit | null {
  if (raw == null) return null;
  const unit = raw.units.toUpperCase();
  if (unit === "FL") return {value:raw.value, unit, reference:"STD"};
  if (unit !== "FT" && unit !== "M") throw new Error("Unknown altitude unit");
  return {value:raw.value, unit:unit === "FT" ? "ft" : "m", reference:"unknown"};
}

// Accept archived records or a caller-supplied fetcher. No implicit credentials.
export function aero(read: Provider<AeroAPITFR>["read"], source = "AeroAPI") {
  return provider<AeroAPITFR>({ source, read, map(row) {
    let geometry = row.geometry;
    if (!geometry && row.center && typeof row.radius_nm === "number" && row.radius_nm > 0) {
      const {latitude,longitude} = row.center;
      if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) throw new Error("Invalid center");
      geometry = circleToPolygon(latitude,longitude,row.radius_nm);
    }
    return {
      id:row.tfr_id, name:row.name ?? row.tfr_id, kind:row.type ?? "TFR",
      reason:row.reason ?? null, start:row.effective_start ?? null, end:row.effective_end ?? null,
      lower:altitude(row.altitude_lower), upper:altitude(row.altitude_upper), geometry
    };
  }});
}
