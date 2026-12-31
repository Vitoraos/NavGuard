import Decimal from "decimal.js";
const jsts = require("jsts");
const Exact = Decimal.clone({ precision: 32 });

export interface Metadata {
  observedAt: string | null;
  validUntil: string | null;
  coverage: string | null;
}
const unknown: Metadata = { observedAt: null, validUntil: null, coverage: null };

export type Limit = {
  value: number;
  unit: "m" | "ft" | "FL";
  reference: "AGL" | "MSL" | "STD" | "unknown";
};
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
  metadata?: Metadata;
  read(): AsyncIterable<T> | Iterable<T> | Promise<Iterable<T> | AsyncIterable<T>>;
  map(record: T): Zone;
}

function check(condition: unknown, field: string): asserts condition {
  if (!condition) throw new TypeError("Invalid " + field);
}
function label(value: unknown, key: string) {
  check(
    typeof value === "string" && value.trim() && value.trim() === value && !value.includes("\0"),
    key,
  );
  return value;
}
function time(value: string | null) {
  if (value === null) return null;
  check(
    typeof value === "string" && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?Z$/.test(value),
    "UTC time",
  );
  const date = new Date(value);
  check(
    Number.isFinite(+date) && date.toISOString().slice(0, 19) === value.slice(0, 19),
    "calendar time",
  );
  return date.toISOString();
}
function limit(input: Limit | null) {
  if (input === null) return null;
  const { value, unit, reference } = input;
  check(Number.isFinite(value) && ["m", "ft", "FL"].includes(unit), "vertical limit");
  check(["AGL", "MSL", "STD", "unknown"].includes(reference), "vertical reference");
  check((unit === "FL") === (reference === "STD"), "flight level reference");
  return { value, unit, reference };
}
function polygon(rings: unknown) {
  check(Array.isArray(rings) && rings.length, "polygon");
  return Array.from(rings, (ring) => {
    check(Array.isArray(ring) && ring.length >= 4, "ring");
    const points = Array.from(ring, (point) => {
      check(Array.isArray(point) && point.length === 2, "position");
      const [x, y] = point;
      check(
        Number.isFinite(x) && Math.abs(x) <= 180 && Number.isFinite(y) && Math.abs(y) <= 90,
        "longitude/latitude",
      );
      return [x as number, y as number];
    });
    check(
      points.every((p, i) => !i || Math.abs(p[0] - points[i - 1][0]) <= 180),
      "split geometry at antimeridian",
    );
    const last = points[points.length - 1];
    check(points[0][0] === last[0] && points[0][1] === last[1], "open ring");
    check(new Set(points.map((p) => p.join(","))).size >= 3, "distinct vertices");
    return points;
  });
}
function coordinates(input: unknown) {
  const g = input as { type: string; coordinates: unknown };
  check(g && !("crs" in g), "geometry");
  if (g.type === "Polygon")
    return { type: "Polygon" as const, coordinates: polygon(g.coordinates) };
  check(
    g.type === "MultiPolygon" && Array.isArray(g.coordinates) && g.coordinates.length,
    "area geometry",
  );
  return { type: "MultiPolygon" as const, coordinates: Array.from(g.coordinates, polygon) };
}
function geometry(input: unknown) {
  const shape = coordinates(input);
  const parsed = new jsts.io.GeoJSONReader().read(shape);
  check(
    new jsts.operation.valid.IsValidOp(parsed).isValid() && parsed.getArea() > 0,
    "polygon topology",
  );
  return shape;
}
function feature(source: string, z: Zone) {
  const id = label(z.id, "id");
  const start = time(z.start),
    end = time(z.end);
  check(!start || !end || start < end, "time window");
  const lower = limit(z.lower),
    upper = limit(z.upper);
  if (lower && upper && lower.reference === upper.reference) {
    const magnitude = (v: Limit) => new Exact(v.value).times(v.unit === "ft" ? "0.3048" : 1);
    check(magnitude(lower).lte(magnitude(upper)), "limit order");
  }
  const properties = {
    source,
    id,
    name: label(z.name, "name"),
    kind: label(z.kind, "kind"),
    reason: z.reason === null ? null : label(z.reason, "reason"),
    start,
    end,
    lower,
    upper,
  };
  return {
    type: "Feature" as const,
    id: JSON.stringify([source, id]),
    properties,
    geometry: geometry(z.geometry),
  };
}

type Feature = ReturnType<typeof feature>;
type Manifest = Metadata & { source: string; count: number | null };
type Feed = (() => AsyncIterable<Feature>) & { manifest: Manifest[] };

function descriptor(
  source: string,
  meta: Metadata = unknown,
  count: number | null = null,
): Manifest {
  const observedAt = time(meta.observedAt),
    validUntil = time(meta.validUntil);
  check(!observedAt || !validUntil || observedAt < validUntil, "freshness window");
  const coverage = meta.coverage === null ? null : label(meta.coverage, "coverage");
  return { source: label(source, "source"), observedAt, validUntil, coverage, count };
}

export function provider<T>(adapter: Provider<T>): Feed {
  const source = label(adapter.source, "source");
  async function* read() {
    let index = 0;
    for await (const record of await adapter.read()) {
      try {
        yield feature(source, adapter.map(record));
      } catch (error) {
        throw new Error(source + " record " + index + ": " + String(error), { cause: error });
      }
      index++;
    }
  }
  return Object.assign(read, { manifest: [descriptor(source, adapter.metadata)] });
}

export async function snapshot(...sources: Feed[]) {
  check(sources.length, "missing provider");
  const features: Feature[] = [];
  const ids = new Set<string>();
  const manifest: Manifest[] = [];
  const seen = new Set<string>();
  for (const read of sources) {
    const counts = new Map<string, number>();
    for (const m of read.manifest) {
      check(!seen.has(m.source), "duplicate source " + m.source);
      seen.add(m.source);
      counts.set(m.source, 0);
    }
    for await (const item of read()) {
      const source = item.properties.source;
      check(counts.has(source), "undeclared source");
      check(!ids.has(item.id), "duplicate " + item.id);
      ids.add(item.id);
      counts.set(source, counts.get(source)! + 1);
      features.push(item);
    }
    for (const m of read.manifest) {
      const count = counts.get(m.source)!;
      check(m.count === null || m.count === count, "source count");
      manifest.push(descriptor(m.source, m, count));
    }
  }
  return {
    type: "FeatureCollection" as const,
    navguard: "airspace/v2" as const,
    manifest,
    features,
  };
}

// Evaluate on demand so saved data cannot carry a permanently fresh flag.
export function freshness(meta: Metadata, now = Date.now()) {
  check(Number.isFinite(now), "clock");
  const m = descriptor("check", meta);
  if (m.observedAt && Date.parse(m.observedAt) > now) return "future";
  if (m.validUntil && Date.parse(m.validUntil) <= now) return "expired";
  return m.observedAt && m.validUntil ? "current" : "unknown";
}

export function fromGeoJSON(data: any, source?: string, metadata?: Metadata): Feed {
  check(
    data?.type === "FeatureCollection" && Array.isArray(data.features) && !("crs" in data),
    "collection",
  );
  const saved = source === undefined;
  let manifest: Manifest[];
  if (saved) {
    check(metadata === undefined, "metadata override");
    if (data.navguard === "airspace/v1") {
      check(!("manifest" in data), "legacy manifest");
      const names = new Set<string>(
        data.features.map((f: any) => label(f?.properties?.source, "source")),
      );
      check(names.size, "legacy empty snapshot without provenance");
      manifest = Array.from(names, (name) => descriptor(name));
    } else {
      check(
        data.navguard === "airspace/v2" && Array.isArray(data.manifest) && data.manifest.length,
        "version or manifest",
      );
      manifest = Array.from(data.manifest, (m: any) => {
        check(Number.isSafeInteger(m.count) && m.count >= 0, "count");
        return descriptor(m.source, m, m.count);
      });
    }
  } else {
    check(!("navguard" in data) && !("manifest" in data), "snapshot relabel");
    manifest = [descriptor(source, metadata)];
  }
  async function* read() {
    for (const f of data.features) {
      check(f?.type === "Feature" && f.properties && !("crs" in f), "feature");
      const p = f.properties;
      if (saved) {
        for (const key of [
          "id",
          "source",
          "name",
          "kind",
          "reason",
          "lower",
          "upper",
          "start",
          "end",
        ]) {
          check(Object.hasOwn(p, key) && p[key] !== undefined, "missing " + key);
        }
      } else {
        check(!Object.hasOwn(p, "source") || p.source === source, "source mismatch");
        check(
          !Object.hasOwn(p, "id") || !Object.hasOwn(f, "id") || p.id === f.id,
          "conflicting ids",
        );
      }
      const item = feature(source ?? label(p.source, "source"), {
        id: saved ? p.id : (p.id ?? f.id),
        name: p.name,
        kind: p.kind,
        reason: p.reason ?? null,
        lower: p.lower ?? null,
        upper: p.upper ?? null,
        start: p.start ?? null,
        end: p.end ?? null,
        geometry: f.geometry,
      });
      if (saved) check(f.id === item.id, "feature identity");
      yield item;
    }
  }
  return Object.assign(read, { manifest });
}
