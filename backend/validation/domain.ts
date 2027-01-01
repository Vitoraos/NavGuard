import Decimal from "decimal.js";
const jsts = require("jsts");
const Exact = Decimal.clone({ precision: 32 });

import type { Limit, Metadata, Zone } from "../contracts";
export function check(condition: unknown, field: string): asserts condition {
  if (!condition) throw new TypeError("Invalid " + field);
}
export function label(value: unknown, key: string) {
  check(
    typeof value === "string" && value.trim() && value.trim() === value && !value.includes("\0"),
    key,
  );
  return value;
}
export function time(value: string | null) {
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
  return { value, unit, reference } as Limit;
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
      return [x, y] as [number, number];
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
export function feature(source: string, z: Zone) {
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

export function descriptor(source: string, meta: Metadata, count: number = 0) {
  const observedAt = time(meta.observedAt),
    validUntil = time(meta.validUntil);
  check(!observedAt || !validUntil || observedAt < validUntil, "freshness window");
  const coverage = meta.coverage === null ? null : label(meta.coverage, "coverage");
  return { source: label(source, "source"), observedAt, validUntil, coverage, count };
}

// Evaluate on demand so saved data cannot carry a permanently fresh flag.
export function freshness(meta: Metadata, now = Date.now()) {
  check(Number.isFinite(now), "clock");
  const m = descriptor("check", meta);
  if (m.observedAt && Date.parse(m.observedAt) > now) return "future";
  if (m.validUntil && Date.parse(m.validUntil) <= now) return "expired";
  return m.observedAt && m.validUntil ? "current" : "unknown";
}
