// These definitions generate both TypeScript types and portable draft-07 schemas.
import { Type as T, Static, TProperties, TSchema } from "@sinclair/typebox";
const object = <P extends TProperties>(properties: P) =>
  T.Object(properties, { additionalProperties: false });
const nullable = <S extends TSchema>(schema: S) => T.Union([schema, T.Null()]);
const label = T.String({ minLength: 1, pattern: "^[^\\u0000]+$" });
const timestamp = T.String({
  pattern: "^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(\\.[0-9]{1,3})?Z$",
});
const metadata = {
  observedAt: nullable(timestamp),
  validUntil: nullable(timestamp),
  coverage: nullable(label),
};
const header = {
  source: label,
  count: T.Integer({ minimum: 0, maximum: Number.MAX_SAFE_INTEGER }),
  ...metadata,
};
const position = T.Tuple([
  T.Number({ minimum: -180, maximum: 180 }),
  T.Number({ minimum: -90, maximum: 90 }),
]);
const polygon = T.Array(T.Array(position, { minItems: 4 }), { minItems: 1 });
const area = T.Union([
  object({ type: T.Literal("Polygon"), coordinates: polygon }),
  object({ type: T.Literal("MultiPolygon"), coordinates: T.Array(polygon, { minItems: 1 }) }),
]);
const limit = T.Union([
  object({
    value: T.Number(),
    unit: T.Union([T.Literal("m"), T.Literal("ft")]),
    reference: T.Union([T.Literal("AGL"), T.Literal("MSL"), T.Literal("unknown")]),
  }),
  object({ value: T.Number(), unit: T.Literal("FL"), reference: T.Literal("STD") }),
]);
const air = {
  id: label,
  name: label,
  kind: label,
  reason: nullable(label),
  lower: nullable(limit),
  upper: nullable(limit),
  start: nullable(timestamp),
  end: nullable(timestamp),
};
const quantity = nullable(T.Number({ minimum: 0 }));
const weather = {
  id: label,
  forecastAt: timestamp,
  level: label,
  elevationM: nullable(T.Number()),
  windMph: quantity,
  gustMph: quantity,
  precipitationMm: quantity,
  visibilityM: quantity,
};
const point = object({ type: T.Literal("Point"), coordinates: position });
const zone = object({ ...air, geometry: area });
const observation = object({ ...weather, geometry: point });
function input<L extends string, S extends TSchema>(layer: L, record: S) {
  return object({
    navguard: T.Literal("navguard/input-v1"),
    layer: T.Literal(layer),
    datasets: T.Array(object({ ...header, records: T.Array(record) }), { minItems: 1 }),
  });
}
function output<V extends string, P extends TProperties, G extends TSchema>(
  version: V,
  properties: P,
  geometry: G,
) {
  return object({
    navguard: T.Literal(version),
    type: T.Literal("FeatureCollection"),
    manifest: T.Array(object(header), { minItems: 1 }),
    features: T.Array(
      object({
        type: T.Literal("Feature"),
        id: label,
        properties: object({ ...properties, source: label }),
        geometry,
      }),
    ),
  });
}
export const airInput = input("airspace", zone);
export const weatherInput = input("weather", observation);
export const airOutput = output("airspace/v2", air, area);
export const weatherOutput = output("weather/v1", weather, point);
export type AirInput = Static<typeof airInput>;
export type WeatherInput = Static<typeof weatherInput>;
export type Input = AirInput | WeatherInput;
export type AirOutput = Static<typeof airOutput>;
export type WeatherOutput = Static<typeof weatherOutput>;
export type Output = AirOutput | WeatherOutput;
export type Zone = Static<typeof zone>;
export type Observation = Static<typeof observation>;
export type Limit = Static<typeof limit>;
export type Metadata = Pick<
  AirOutput["manifest"][number],
  "observedAt" | "validUntil" | "coverage"
>;
