# Offline analysis engine 0.2

The SDK evaluates a timestamped point or a piecewise linear track against caller-selected data and rules. Use the findings to inspect supplied data in research and simulation. No result certifies coverage, permission or flight safety.

## Run from backend

```sh
npm ci --ignore-scripts
npm run build:sdk
node - <<'JS'
const {createEngine,createSnapshot} = require("./dist/portable");
const areas = createSnapshot(require("./examples/airspace.json"));
const engine = createEngine(areas);
console.log(engine.analyze(require("./examples/analysis.json")));
JS
```

The example intentionally yields unknown because the sample dataset has no expiry and the zone lacks complete bounds. For optional weather, pass a weather/v1 snapshot as the second argument of createEngine. Replace the query's null weather field with an object like this.

```json
{
  "sources": ["demo.weather"],
  "level": "surface",
  "radiusM": 1000,
  "toleranceMs": 60000,
  "maxWindMph": 10,
  "maxGustMph": 15,
  "maxPrecipitationMm": 0,
  "minVisibilityM": 500
}
```

These numbers are synthetic test settings. The caller supplies its own thresholds. Run npm pack ./dist/portable to install the SDK in another project. Import navguard-portable there. Query and Analysis types and schemas/analysisQuery.json and schemas/analysisResult.json ship with the package.

## Evaluation rules

- The engine revalidates and detaches snapshots at construction. Build once and reuse across queries. Construct another instance when data changes. Analysis reads only the supplied asOf clock, snapshots and query.
- Choose required dataset names in sources. Other datasets are ignored. Missing, empty, future, expired and undated sources produce unknown findings. Missing coverage text also produces an unknown. Coverage text is a producer declaration and is never treated as a geometric coverage proof.
- Track coordinates use longitude and latitude. Time increases strictly. Split date-line crossings externally and exclude poles. Edges are planar in longitude and latitude. Time and altitude vary linearly with segment fraction. A single vertex is an instant. Geometry is a centerline, with no implied corridor width or obstacle clearance.
- The spatial index retrieves candidates. Exact geometry operations in floating point clip each segment to connected polygon parts including boundaries. Holes and separate parts retain their gaps. An area must coincide in space, time and altitude. Activity includes start and excludes end. Vertical bounds include both endpoints. A missing bound or incompatible vertical reference leaves a possible overlap unknown unless another bound rules it out. Feet use exactly 0.3048 metres. No implicit terrain or pressure conversion occurs.
- Rules map exact kind strings to exclude or report. A known exclusion produces conflict. Report produces an informational finding. Unmapped kinds are unknown. Retain both contradictory evidence and data gaps. The engine does not assign precedence between authorities.
- Weather evaluates supplied vertices only. It uses a time index per source and level, absolute time difference, and spherical distance with mean radius 6371008.8 metres. Every sample within both inclusive tolerances is evaluated. No interpolation, gap filling or continuous weather coverage is implied. Missing measurements and unmatched vertices yield unknown. Equality is within the specified weather threshold.
- Findings identify layer, source, record and zero-based segment or weather vertex index. Source findings use null indices. Segment fractions are relative to the segment, with endExclusive marking a time cutoff. Adjacent segments can both touch the same boundary. Preserve the input snapshots and query with the result for replay.
- Conflict takes precedence over unknown, then no-match. The incomplete flag survives conflicts. No-match only describes the checks performed. Invalid inputs and geometry errors throw before any report is returned.

## Baseline and verification

At c76d1e2 the 76 existing tests covered the portable data interchange and adapters. The legacy timeline depended on a restricted column absent from the documented table and dropped missing steps. The position query defaulted to calm weather. The three legacy services repeated a pressure-band heuristic. These are compatibility risks, so regression tests use independently specified expectations.

Run npm test for unit, package and seeded differential tests. Run node tests/engine-bench.cjs and node tests/dense-bench.cjs separately for sparse and dense synthetic workloads. The optional database suite creates an in-memory PostgreSQL database and loads the PostGIS extension. It uses the DDL in the repository README and stubs Redis and alert delivery.

```sh
npm install --prefix ../engine-check --ignore-scripts @electric-sql/pglite@0.6.4 @electric-sql/pglite-postgis@0.3.4
NODE_PATH=../engine-check/node_modules node tests/postgis-engine.cjs
```

The HTTP service retains its own PostGIS corridor, weather weighting, sessions, alerts and live clock. Legacy callers receive nullable weather fields on gaps and must handle unavailable elevation. Direct timeline callers must supply thresholds for a known verdict. Legacy bands are compatibility labels. The SDK does not reproduce the service's buffered geometry or promise agreement with provider-specific assumptions.

## Implementation map

| Stage | Implementation and evidence |
| --- | --- |
| E01 | Baseline above and regression fixtures in tests/engine-fixture.cjs |
| E02 | contracts/analysis.ts defines query, findings and result types |
| E03 | createEngine owns detached snapshots and accepts an explicit evaluation clock |
| E04–E06 | spatial.ts intersects connected parts, time windows and comparable altitude limits |
| E07–E08 | weather.ts matches observations and compares metrics. The query supplies limits and zone rules |
| E09–E10 | Analysis reports include unknowns alongside conflicts, original record identifiers and measured values |
| E11 | STRtree spatial index, shared identical polygon shapes and time-sorted weather groups |
| E12 | Seeded interval oracle, PostGIS differential checks and corruption tests |
| E13 | Legacy weather policy bridge, calendar predicates, nullable gap handling and database tests |
| E14 | SDK 0.2.0, declarations, schemas and local package smoke test |

### Synthetic benchmark observations

Node 24 on a shared development host. Snapshot validation took 3.80 seconds for 10,000 rectangular zones. Engine construction including snapshot revalidation took another 2.18 seconds. Both costs occur before the timed queries. The following measurements are from one run and are sensitive to host load.

| One segment, weather disabled | Queries | Median | p95 | Maximum |
| --- | ---: | ---: | ---: | ---: |
| 10,000 zones, one match | 500 | 0.49 ms | 8.46 ms | 156.63 ms |
| 1,000 records sharing one polygon, all matched | 20 | 15.09 ms | 25.53 ms | 26.44 ms |

The second workload tests geometry reuse and evidence generation. Distinct overlapping polygons require separate intersection operations. Rebuild contexts outside interactive request paths. This implementation holds all matched evidence in memory and does not enforce caller resource budgets.
