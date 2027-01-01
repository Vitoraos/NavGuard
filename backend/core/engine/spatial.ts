import Decimal from "decimal.js";
import type { AirOutput, Limit } from "../../contracts";
import type { Vertex, Query } from "../../contracts/analysis";
const jsts = require("jsts");
const D = Decimal.clone({ precision: 40 });
type Area = AirOutput["features"][number];
type Indexed = { areas: Area[]; polygon: any };
type Span = [number, number];
const reader = new jsts.io.GeoJSONReader();
export function indexAreas(features: Area[]) {
  const tree = new jsts.index.strtree.STRtree();
  // One geometry may carry several authority records or validity windows.
  const groups = new Map<string, Indexed>();
  for (const area of features) {
    const key = JSON.stringify(area.geometry);
    const existing = groups.get(key);
    if (existing) {
      existing.areas.push(area);
      continue;
    }
    const polygon = reader.read(area.geometry);
    const entry = { areas: [area], polygon };
    groups.set(key, entry);
    tree.insert(polygon.getEnvelopeInternal(), entry);
  }
  tree.build();
  return function intersections(a: Vertex, b: Vertex) {
    const dx = b.lon - a.lon,
      dy = b.lat - a.lat,
      stationary = !dx && !dy;
    const line = reader.read(
      stationary
        ? { type: "Point", coordinates: [a.lon, a.lat] }
        : {
            type: "LineString",
            coordinates: [
              [a.lon, a.lat],
              [b.lon, b.lat],
            ],
          },
    );
    const candidates: Indexed[] = tree.query(line.getEnvelopeInternal()).toArray();
    const matches: { area: Area; span: Span }[] = [];
    for (const { areas, polygon } of candidates) {
      if (stationary) {
        if (polygon.covers(line)) for (const area of areas) matches.push({ area, span: [0, 1] });
        continue;
      }
      const clipped = line.intersection(polygon);
      for (let i = 0; i < clipped.getNumGeometries(); i++) {
        const part = clipped.getGeometryN(i);
        if (part.isEmpty()) continue;
        let min = 1,
          max = 0;
        for (const p of part.getCoordinates()) {
          const t = Math.abs(dx) >= Math.abs(dy) ? (p.x - a.lon) / dx : (p.y - a.lat) / dy;
          min = Math.min(min, t);
          max = Math.max(max, t);
        }
        for (const area of areas)
          matches.push({ area, span: [Math.max(0, min), Math.min(1, max)] });
      }
    }
    return matches;
  };
}
const scalar = (value: number, unit: Limit["unit"]) =>
  new D(value).times(unit === "ft" ? "0.3048" : "1");
// Time and altitude must overlap the same connected portion of the segment.
export function overlap(
  span: Span,
  p: Area["properties"],
  a: Vertex,
  b: Vertex,
  v: Query["vertical"],
) {
  let [lo, hi] = span;
  const start = Date.parse(a.time),
    duration = Date.parse(b.time) - start;
  const end = p.end === null ? Infinity : Date.parse(p.end);
  const begin = p.start === null ? -Infinity : Date.parse(p.start);
  if (!duration) {
    if (start < begin || start >= end) return null;
  } else {
    lo = Math.max(lo, (begin - start) / duration);
    hi = Math.min(hi, (end - start) / duration);
  }
  const x = scalar(a.altitude, v.unit),
    delta = scalar(b.altitude, v.unit).minus(x);
  const gaps: string[] = [];
  if (!p.start || !p.end) gaps.push("time");
  for (const key of ["lower", "upper"] as const) {
    const bound = p[key];
    if (!bound || bound.reference !== v.reference) {
      gaps.push(key);
      continue;
    }
    const diff = scalar(bound.value, bound.unit).minus(x);
    if (delta.isZero()) {
      if (key === "lower" ? diff.gt(0) : diff.lt(0)) return null;
    } else {
      const t = diff.div(delta).toNumber();
      if ((key === "lower") === delta.gt(0)) lo = Math.max(lo, t);
      else hi = Math.min(hi, t);
    }
  }
  if (lo > hi || (duration && lo >= (end - start) / duration)) return null;
  return {
    fromFraction: lo,
    toFraction: hi,
    endExclusive: duration > 0 && hi === (end - start) / duration,
    gaps: gaps.join(","),
  };
}
