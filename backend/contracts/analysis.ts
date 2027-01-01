import { Static, Type as T, TProperties } from "@sinclair/typebox";
const obj = <P extends TProperties>(p: P) => T.Object(p, { additionalProperties: false });
const name = T.String({ minLength: 1 });
const utc = T.String({
  pattern: "^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(\\.[0-9]{1,3})?Z$",
});
const nonnegative = T.Number({ minimum: 0 });
const sources = T.Array(name, { minItems: 1, uniqueItems: true });
const waypoint = obj({
  lon: T.Number({ minimum: -180, maximum: 180 }),
  lat: T.Number({ exclusiveMinimum: -90, exclusiveMaximum: 90 }),
  time: utc,
  altitude: T.Number(),
});
const weather = obj({
  sources,
  level: name,
  radiusM: nonnegative,
  toleranceMs: T.Integer({ minimum: 0, maximum: Number.MAX_SAFE_INTEGER }),
  maxWindMph: nonnegative,
  maxGustMph: nonnegative,
  maxPrecipitationMm: nonnegative,
  minVisibilityM: nonnegative,
});
export const analysisQuery = obj({
  version: T.Literal("analysis/v1"),
  asOf: utc,
  track: T.Array(waypoint, { minItems: 1 }),
  vertical: T.Union([
    obj({
      unit: T.Union([T.Literal("m"), T.Literal("ft")]),
      reference: T.Union([T.Literal("MSL"), T.Literal("AGL")]),
    }),
    obj({ unit: T.Literal("FL"), reference: T.Literal("STD") }),
  ]),
  sources,
  rules: T.Array(obj({ kind: name, effect: T.Union([T.Literal("exclude"), T.Literal("report")]) })),
  weather: T.Union([weather, T.Null()]),
});
export type Query = Static<typeof analysisQuery>;
export type Vertex = Query["track"][number];
export type WeatherPolicy = NonNullable<Query["weather"]>;
const finding = obj({
  layer: T.Union([T.Literal("airspace"), T.Literal("weather")]),
  source: name,
  id: T.Union([name, T.Null()]),
  index: T.Union([T.Integer({ minimum: 0 }), T.Null()]),
  status: T.Union([T.Literal("conflict"), T.Literal("unknown"), T.Literal("information")]),
  reason: name,
  evidence: T.Record(T.String(), T.Union([T.Number(), T.String(), T.Boolean(), T.Null()])),
});
export const analysisResult = obj({
  version: T.Literal("analysis/v1"),
  asOf: utc,
  status: T.Union([T.Literal("conflict"), T.Literal("unknown"), T.Literal("no-match")]),
  incomplete: T.Boolean(),
  weatherScope: T.Union([T.Literal("disabled"), T.Literal("vertices")]),
  findings: T.Array(finding),
});
export type Finding = Static<typeof finding>;
export type Analysis = Static<typeof analysisResult>;
