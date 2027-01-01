import { compareMeasurement } from "../../core/engine/weather";
import type { AirspaceThresholds } from "./ruleService";
export function selectBand(feet: number) {
  if (!Number.isFinite(feet)) throw new Error("Invalid legacy altitude");
  return feet < 2500 ? "surface" : feet < 5000 ? "925hPa" : "850hPa";
}
export function legacyWeather(
  row: Record<string, number | null>,
  policy: AirspaceThresholds,
  level: string,
) {
  const checks = [
    compareMeasurement("windMph", row.wind_mph, policy.max_wind_mph),
    compareMeasurement("visibilityM", row.visibility, policy.min_visibility),
    compareMeasurement("precipitationMm", row.precip, policy.max_precip),
  ];
  if (level === "surface" || row.gust_mph != null)
    checks.push(compareMeasurement("gustMph", row.gust_mph, policy.max_gust_mph));
  return {
    restricted: checks.includes(true) ? true : checks.includes(null) ? null : false,
    gap: checks.includes(null),
  };
}
