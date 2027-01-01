import Ajv from "ajv";
import type { AirOutput, WeatherOutput } from "../../contracts";
import { analysisQuery, Analysis, Finding, Query } from "../../contracts/analysis";
import { check, freshness, label, time } from "../../validation/domain";
import { readSnapshot } from "../index";
import { indexAreas, overlap } from "./spatial";
import { indexWeather, metrics, compareMeasurement } from "./weather";
const validate = new Ajv({ ownProperties: true, strict: true }).compile<Query>(analysisQuery);

function inspect(q: Query) {
  if (!validate(q)) throw new TypeError(JSON.stringify(validate.errors));
  const rules = new Map<string, string>();
  for (const r of q.rules) {
    check(!rules.has(r.kind), "duplicate rule");
    rules.set(label(r.kind, "kind"), r.effect);
  }
  if (q.weather) label(q.weather.level, "level");
  const track = q.track.map((p) => ({ ...p, time: time(p.time)! }));
  for (let i = 1; i < track.length; i++) {
    check(track[i].time > track[i - 1].time, "non-increasing track time");
    check(Math.abs(track[i].lon - track[i - 1].lon) < 180, "ambiguous longitude span");
  }
  return { asOf: time(q.asOf)!, track, rules };
}

export function createEngine(areas: AirOutput, weather?: WeatherOutput) {
  const air = readSnapshot(areas);
  check(air.navguard === "airspace/v2", "airspace layer");
  const wx = weather === undefined ? undefined : readSnapshot(weather);
  check(!wx || wx.navguard === "weather/v1", "weather layer");
  const intersections = indexAreas(air.features);
  const samples = indexWeather(wx?.navguard === "weather/v1" ? wx.features : []);
  function analyze(query: Query): Analysis {
    const { asOf, track, rules } = inspect(query);
    const findings: Finding[] = [];
    function assess(layer: Finding["layer"], manifest: AirOutput["manifest"], required: string[]) {
      const sources = new Map<string, boolean>();
      for (const source of required) {
        label(source, "source");
        const m = manifest.find((x) => x.source === source);
        const age = m ? freshness(m, Date.parse(asOf)) : "missing";
        const reason =
          age !== "current" ? age : !m?.count ? "empty" : !m.coverage ? "coverage" : null;
        if (reason)
          findings.push({
            layer,
            source,
            id: null,
            index: null,
            status: "unknown",
            reason,
            evidence: {
              observedAt: m?.observedAt ?? null,
              validUntil: m?.validUntil ?? null,
              count: m?.count ?? null,
            },
          });
        sources.set(source, age === "current");
      }
      return sources;
    }
    const selected = assess("airspace", air.manifest, query.sources);
    for (let index = 0; index < Math.max(track.length - 1, 1); index++) {
      const a = track[index],
        b = track[index + 1] ?? a;
      for (const { area, span } of intersections(a, b)) {
        const p = area.properties;
        if (!selected.has(p.source)) continue;
        const interval = overlap(span, p, a, b, query.vertical);
        if (!interval) continue;
        const rule = rules.get(p.kind);
        const reason = !selected.get(p.source)
          ? "unverified-source"
          : interval.gaps
            ? "incomplete-bounds"
            : (rule ?? "unmapped-kind");
        findings.push({
          layer: "airspace",
          index,
          source: p.source,
          id: p.id,
          status:
            reason === "exclude" ? "conflict" : reason === "report" ? "information" : "unknown",
          reason,
          evidence: {
            ...interval,
            kind: p.kind,
            name: p.name,
            lower: p.lower?.value ?? null,
            lowerUnit: p.lower?.unit ?? null,
            lowerReference: p.lower?.reference ?? null,
            upper: p.upper?.value ?? null,
            upperUnit: p.upper?.unit ?? null,
            upperReference: p.upper?.reference ?? null,
            rule: rule ?? null,
            start: p.start,
            end: p.end,
          },
        });
      }
    }
    const policy = query.weather;
    if (policy) {
      const stations = assess("weather", wx?.manifest ?? [], policy.sources);
      for (const [index, vertex] of track.entries()) {
        for (const [source, current] of stations) {
          if (!current) continue;
          let matched = false;
          for (const { row, distanceM, offsetMs } of samples(vertex, source, policy)) {
            matched = true;
            const p = row.properties;
            for (const [metric, key] of metrics) {
              const actual = p[metric],
                limit = policy[key];
              const violated = compareMeasurement(metric, actual, limit);
              findings.push({
                layer: "weather",
                index,
                source,
                id: p.id,
                status: actual === null ? "unknown" : violated ? "conflict" : "information",
                reason:
                  actual === null
                    ? "missing-measurement"
                    : violated
                      ? "threshold"
                      : "within-threshold",
                evidence: {
                  metric,
                  actual,
                  limit,
                  level: p.level,
                  forecastAt: p.forecastAt,
                  distanceM,
                  offsetMs,
                },
              });
            }
          }
          if (!matched)
            findings.push({
              layer: "weather",
              index,
              source,
              id: null,
              status: "unknown",
              reason: "no-sample",
              evidence: { level: policy.level },
            });
        }
      }
    }
    const ordered = findings
      .map((f) => ({ key: JSON.stringify(f), f }))
      .sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))
      .map((x) => x.f);
    const incomplete = ordered.some((f) => f.status === "unknown");
    return {
      version: "analysis/v1",
      asOf,
      incomplete,
      weatherScope: policy ? "vertices" : "disabled",
      status: ordered.some((f) => f.status === "conflict")
        ? "conflict"
        : incomplete
          ? "unknown"
          : "no-match",
      findings: ordered,
    };
  }
  return Object.freeze({ analyze });
}
