# Integrating NavGuard

Your code fetches the data, handles credentials and pagination, interprets local rules, and maps the result to one JSON document. NavGuard validates that document and emits a GeoJSON FeatureCollection. The SDK does no network or database I/O. It processes a whole document in memory.

## First run

From the repository root with Node 24 and npm installed, run the following commands.

```sh
cd backend
npm ci --ignore-scripts
npm run build:sdk
node dist/portable/sdk/cli.js examples/airspace.json
node dist/portable/sdk/cli.js - < examples/weather.json
```

The CLI takes one path or stdin. It produces one collection on stdout. Invalid input exits nonzero and writes diagnostics to stderr. When updating a file, write to a temporary path and rename only after success.

To embed the SDK, run `npm pack ./dist/portable` in backend. Install the resulting local tarball in your application. It contains TypeScript declarations, the CLI, the four JSON schemas and the runtime. It excludes example adapters, the HTTP service and database clients.

```js
const { parseInput, createSnapshot, readSnapshot, freshness } = require("navguard-portable");
const fs = require("node:fs");
const result = parseInput(fs.readFileSync("input.json", "utf8"));
for (const entry of result.manifest) {
  console.log(entry.source, entry.count, freshness(entry));
}
const checked = readSnapshot(JSON.parse(JSON.stringify(result)));
```

Use `createSnapshot(input)` when you already have a plain object. Use `parseInput(text)` for raw JSON so duplicate keys are detected before parsing discards them. Use `readSnapshot(value)` to revalidate an output object. All three functions return a new collection or throw. The TypeScript types and JSON Schema draft-07 definitions come from [one source](index.ts). The generated files live under `dist/portable/schemas/`.

| Layer | Example input | Input schema | Output schema | Output version |
| --- | --- | --- | --- | --- |
| airspace | [Area example](../examples/airspace.json) | airInput.json | airOutput.json | airspace/v2 |
| weather | [Weather example](../examples/weather.json) | weatherInput.json | weatherOutput.json | weather/v1 |

## Input rules

Every document has `navguard` set to `navguard/input-v1`, one `layer` and a nonempty `datasets` array. Send airspace and weather in separate documents. All fields are required. Write explicit nulls where permitted. The schema rejects unrecognized fields.

Each dataset contains the following fields.

| Field | Meaning |
| --- | --- |
| source | Stable dataset name, unique within the document |
| count | Number of records expected, including zero for a known empty dataset |
| observedAt | UTC time the data was observed or retrieved, or null |
| validUntil | Exclusive UTC expiry or null |
| coverage | Producer-supplied coverage description or null |
| records | Array of records for the selected layer |

Each record needs a nonempty string id unique within its dataset. Use UTC timestamps ending in Z with seconds and optionally one to three fractional digits. Use WGS84 coordinates in longitude, latitude order. The runtime also validates calendar dates, counts, identity, time windows and polygon topology. A structural JSON schema check alone cannot enforce all these rules.

**Airspace** uses a Polygon or MultiPolygon. Supply name and kind, nullable reason, start and end, and nullable lower and upper limits. Each known limit carries value, unit and reference. Use m or ft with AGL, MSL or unknown, and FL with STD. Split areas at the date line before submission. The SDK preserves source units. It cannot resolve mixed vertical references.

**Weather** uses a Point, a UTC forecastAt timestamp and a level label. Supply elevationM, windMph, gustMph, precipitationMm and visibilityM. Every measurement can be null. Values other than elevation must be nonnegative. Use a distinct record id for each location, level and forecast time. Normalize measurement units in your adapter.

## Output and migration

The output manifest repeats each dataset header and retains empty datasets. Each GeoJSON feature carries the record geometry, its remaining fields in properties, and properties.source. Treat feature.id as opaque. Its value encodes the pair of source and record id. Use properties.id to recover the local id. A malformed dataset rejects the whole document.

Call `freshness(entry)` at consumption time for current, expired, future or unknown. Provenance and coverage are supplied by the producer. Neither an empty collection nor a current timestamp establishes flight clearance. This interface provides data interchange for research and visualization. It does not run the legacy route engine, write to the database or grant operational authorization.

New integrations should implement the input contract directly. Existing airspace/v2 consumers can keep reading the same format. The [legacy importer](../airspace/README.md) accepts older provider envelopes and nonempty v1 snapshots. The [examples](../examples/adapters/) contain the optional AeroAPI, raw GeoJSON and Open-Meteo mappings. Existing sync commands still dispatch to those examples. Weather sync now rejects incomplete forecasts and writes a complete validated grid in one transaction. The legacy database schema remains narrower than the portable contract.

## Contributing

Keep provider-specific code in examples/adapters or your own repository. Supply synthetic fixtures for successful and failed mappings. Run `npm test` from backend. Breaking changes to accepted fields or units require a new version and migration tests.
