// Portable, dependency-free airspace overlays. All input coordinates are WGS84.
export type Limit = { value: number; unit: "m" | "ft" | "FL"; reference: "AGL" | "MSL" | "STD" | "unknown" };
export interface Zone {
  id: string;
  name: string;
  kind: string;
  reason: string | null;
  lower: Limit | null;
  upper: Limit | null;
  start: string | null;
  end: string | null;
  geometry: unknown;
}

export interface Provider<T> {
  source: string;
  read(): AsyncIterable<T> | Iterable<T> | Promise<Iterable<T> | AsyncIterable<T>>;
  map(record: T): Zone;
}

function check(condition: unknown, field: string): asserts condition {
  if (!condition) throw new TypeError("Invalid " + field);
}
function label(value: unknown, key: string) {
  check(typeof value === "string" && value.trim() && value.trim() === value && !value.includes("\0"), key);
  return value;
}
function time(value: string | null) {
  if (value === null) return null;
  check(typeof value === "string" && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?Z$/.test(value), "UTC time");
  const date = new Date(value);
  check(Number.isFinite(+date) && date.toISOString().slice(0,19) === value.slice(0,19), "calendar time");
  return date.toISOString();
}
function limit(input: Limit | null) {
  if (input === null) return null;
  const {value, unit, reference} = input;
  check(Number.isFinite(value) && ["m","ft","FL"].includes(unit), "vertical limit");
  check(["AGL","MSL","STD","unknown"].includes(reference), "vertical reference");
  check((unit === "FL") === (reference === "STD"), "flight level reference");
  return {value, unit, reference};
}
function polygon(rings: unknown) {
  check(Array.isArray(rings) && rings.length, "polygon");
  return rings.map(ring => {
    check(Array.isArray(ring) && ring.length >= 4, "ring");
    const points = ring.map(point => {
      check(Array.isArray(point) && point.length === 2, "position");
      const [x,y] = point;
      check(Number.isFinite(x) && Math.abs(x)<=180 && Number.isFinite(y) && Math.abs(y)<=90, "longitude/latitude");
      return [x as number,y as number];
    });
    const last = points[points.length-1];
    check(points[0][0] === last[0] && points[0][1] === last[1], "open ring");
    check(new Set(points.map(p => p.join(","))).size >= 3, "distinct vertices");
    return points;
  });
}
function geometry(input: unknown) {
  const g = input as {type: string; coordinates: unknown};
  check(g && !("crs" in g), "geometry");
  if (g.type === "Polygon") return {type: "Polygon" as const, coordinates: polygon(g.coordinates)};
  check(g.type === "MultiPolygon" && Array.isArray(g.coordinates) && g.coordinates.length, "area geometry");
  return {type: "MultiPolygon" as const, coordinates: g.coordinates.map(polygon)};
}
function feature(source: string, z: Zone) {
  const id = label(z.id,"id");
  const start = time(z.start), end = time(z.end);
  check(!start || !end || start < end, "time window");
  const lower = limit(z.lower), upper = limit(z.upper);
  if (lower && upper && lower.reference !== "unknown" && lower.reference === upper.reference) {
    const magnitude = (v: Limit) => v.unit === "ft" ? v.value * 0.3048 : v.value;
    check(magnitude(lower) <= magnitude(upper), "limit order");
  }
  const properties = {source, id, name: label(z.name,"name"), kind: label(z.kind,"kind"),
    reason: z.reason === null ? null : label(z.reason,"reason"), start, end, lower, upper};
  return {type: "Feature" as const, id: JSON.stringify([source,id]), properties, geometry: geometry(z.geometry)};
}

// Heterogeneous sources keep their record types inside closures.
export function provider<T>(adapter: Provider<T>) {
  const source = label(adapter.source,"source");
  return async function* () {
    let index = 0;
    for await (const record of await adapter.read()) {
      try { yield feature(source,adapter.map(record)); }
      catch (error) { throw new Error(source+" record "+index+": "+String(error), {cause:error}); }
      index++;
    }
  };
}
export async function snapshot(...sources: ReturnType<typeof provider>[]) {
  check(sources.length, "missing provider");
  const features: ReturnType<typeof feature>[] = [];
  const ids = new Set<string>();
  for (const read of sources) {
    for await (const item of read()) {
      check(!ids.has(item.id), "duplicate "+item.id);
      ids.add(item.id);
      features.push(item);
    }
  }
  return {type:"FeatureCollection" as const, navguard:"airspace/v1" as const, features};
}

// Revalidate wire data when reading exported snapshots.
export function fromGeoJSON(data: any, source?: string) {
  check(data?.type === "FeatureCollection" && Array.isArray(data.features) && !("crs" in data), "collection");
  check(data.navguard === undefined || data.navguard === "airspace/v1", "version");
  if (source !== undefined) label(source,"source");
  else check(data.navguard === "airspace/v1","version");
  return async function* () {
    for (const f of data.features) {
      check(f?.type === "Feature" && f.properties && !("crs" in f), "feature");
      const p = f.properties;
      const item = feature(source ?? label(p.source,"source"), {
        id: source === undefined ? p.id : p.id ?? f.id, name:p.name, kind:p.kind,
        reason:p.reason ?? null, lower:p.lower ?? null, upper:p.upper ?? null,
        start:p.start ?? null, end:p.end ?? null, geometry:f.geometry
      });
      if (source === undefined) check(f.id === item.id,"feature identity");
      yield item;
    }
  };
}
