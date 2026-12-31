# Airspace overlays for planners and research

Import multiple area feeds and export one GeoJSON FeatureCollection. A planner can read the file directly or a server can deliver the same JSON over HTTP. There is no database, account or network requirement at runtime.

## Try two synthetic feeds

From the repository root with Node 24 and npm installed, run

```sh
cd backend
npm ci --ignore-scripts
npm run build
node --test airspace/test.cjs
node dist/scripts/exportAirspace.js airspace/sample.json airspace/aero.json > areas.geojson
```

Both test areas have local ID 1. The two features retain different source IDs. For continuing imports write to a temporary file and rename it only on success. A shell redirection truncates its destination before the CLI runs.

## Bring a feed

Copy [sample.json](sample.json) for a GeoJSON export. Set source to a stable dataset identifier you control. Use one envelope per dataset. Supply a FeatureCollection in data with a string id on each feature or in its properties. Set properties.name and properties.kind. Map any other fields using the definitions below. [aero.json](aero.json) shows the separate AeroAPI-shaped input.

For a custom API, database or regional export, write a reader and a mapper. This example uses synthetic fields. It assumes your reader has already decoded the source coordinates and resolved the meaning of its limits.

```ts
import { provider, snapshot } from "./scripts/airspace";

type Row = { code: string; title: string; category: string; area: unknown };
export function importAreas(rows: AsyncIterable<Row>) {
  const feed = provider<Row>({
    source: "example.regional-areas",
    read: () => rows,
    map: r => ({
      id: r.code, name: r.title, kind: r.category, geometry: r.area,
      reason: null, lower: null, upper: null, start: null, end: null
    })
  });
  return snapshot(feed);
}
```

Pass multiple providers to snapshot to combine them. Keep authentication, pagination, coordinate conversion and source semantics in each adapter. Throw if any page fails. No native FAA or EU format decoder ships here. Check the rights for each source before distributing its data. The repository license covers code.

## Read airspace/v1

```python
import json
with open("areas.geojson") as stream:
    areas = json.load(stream)
assert areas["navguard"] == "airspace/v1"
for area in areas["features"]:
    p = area["properties"]
    print(p["source"], p["name"], p["kind"], p["upper"])
```

In TypeScript use await snapshot(fromGeoJSON(parsed)) to revalidate a saved export. For an external GeoJSON collection use fromGeoJSON(parsed, source). The supplied source identifies the dataset. Extra properties are dropped.

| Field | Meaning |
| --- | --- |
| id | Opaque feature key encoded as a JSON pair of source and local ID |
| geometry | Polygon or MultiPolygon in WGS84 longitude, latitude order, closed 2D rings |
| properties.source, id | Dataset and local string identifier |
| name, kind, reason | Display name, source category and optional explanation |
| start, end | UTC timestamps ending in Z or null for unknown |
| lower, upper | Each is null or an object with value, unit and reference. Use m or ft with AGL, MSL or unknown. Use FL with STD. |

Missing limits and times mean unknown. Never infer unrestricted airspace. Keep overlapping records from separate sources distinct. Mixed reference frames require external resolution. A duplicate within one source rejects the snapshot. An empty successful collection says nothing about coverage.

## Limits and contributions

This is an in-memory overlay interchange for visualization and research. It cannot establish permission to fly. It checks structure, coordinate ranges and comparable limit ordering. It does not verify topology, data authority, freshness, coverage, recurring schedules or regulatory meaning. AeroAPI circles use the legacy approximate polygon conversion. Do not use the approximation for boundary decisions.

The old database sync still uses its own altitude defaults and Dallas–Fort Worth bounds. The portable path bypasses that projection. The existing service and weather pipeline do not ingest these snapshots.

For a new provider, include a synthetic fixture, a mapping test and a failure case. Document units, missing values, data rights and unsupported features. Keep credentials and restricted data out of fixtures.
