import type { WeatherOutput } from "../../contracts";
import type { Vertex, WeatherPolicy } from "../../contracts/analysis";
type Row = WeatherOutput["features"][number];
function distance(a: Vertex, [lon, lat]: number[]) {
  const rad = Math.PI / 180;
  const h =
    Math.sin(((lat - a.lat) * rad) / 2) ** 2 +
    Math.cos(lat * rad) * Math.cos(a.lat * rad) * Math.sin(((lon - a.lon) * rad) / 2) ** 2;
  return 12742017.6 * Math.asin(Math.sqrt(Math.min(1, h)));
}
export function indexWeather(rows: Row[]) {
  const groups = new Map<string, { row: Row; ms: number }[]>();
  for (const row of rows) {
    const { source, level, forecastAt } = row.properties,
      key = JSON.stringify([source, level]);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push({ row, ms: Date.parse(forecastAt) });
  }
  for (const list of groups.values()) list.sort((a, b) => a.ms - b.ms);
  return function* samples(vertex: Vertex, source: string, policy: WeatherPolicy) {
    const list = groups.get(JSON.stringify([source, policy.level])) ?? [];
    const t = Date.parse(vertex.time);
    let lo = 0,
      hi = list.length;
    while (lo < hi) {
      const mid = Math.floor((lo + hi) / 2);
      if (list[mid].ms < t - policy.toleranceMs) lo = mid + 1;
      else hi = mid;
    }
    for (let i = lo; i < list.length && list[i].ms <= t + policy.toleranceMs; i++) {
      const { row, ms } = list[i];
      const distanceM = distance(vertex, row.geometry.coordinates);
      if (distanceM <= policy.radiusM) yield { row, distanceM, offsetMs: ms - t };
    }
  };
}
export const metrics = [
  ["windMph", "maxWindMph"],
  ["gustMph", "maxGustMph"],
  ["precipitationMm", "maxPrecipitationMm"],
  ["visibilityM", "minVisibilityM"],
] as const;
export function compareMeasurement(
  metric: (typeof metrics)[number][0],
  value: number | null,
  limit: number,
) {
  if (
    value === null ||
    !Number.isFinite(value) ||
    value < 0 ||
    !Number.isFinite(limit) ||
    limit < 0
  )
    return null;
  return metric === "visibilityM" ? value < limit : value > limit;
}
