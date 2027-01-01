// Example adapter API. Only the returned plain data crosses the SDK boundary.
import { createSnapshot, AirInput, Zone, Metadata, readSnapshot } from "../../sdk";
export { freshness, Limit, Metadata } from "../../sdk";
import { check, label } from "../../validation/domain";

type Dataset = AirInput["datasets"][number];
type Feed = () => Promise<Dataset[]>;
const unknown = { coverage: null, observedAt: null, validUntil: null };
export interface Provider<T> {
  source: string;
  metadata?: Metadata;
  read(): AsyncIterable<T> | Iterable<T> | Promise<Iterable<T> | AsyncIterable<T>>;
  map(record: T): Omit<Zone, "geometry"> & { geometry: unknown };
}
export function provider<T>(adapter: Provider<T>): Feed {
  const source = label(adapter.source, "source");
  return async () => {
    const records: Zone[] = [];
    for await (const record of await adapter.read()) {
      try {
        records.push(structuredClone(adapter.map(record)) as Zone);
      } catch (error) {
        throw new Error(source + " record " + records.length + ": " + String(error), {
          cause: error,
        });
      }
    }
    const { observedAt, validUntil, coverage } = adapter.metadata ?? unknown;
    return [{ source, observedAt, validUntil, coverage, count: records.length, records }];
  };
}
export async function toInput(...feeds: Feed[]): Promise<AirInput> {
  const datasets: Dataset[] = [];
  for (const feed of feeds) datasets.push(...(await feed()));
  return { navguard: "navguard/input-v1", layer: "airspace", datasets };
}
export async function snapshot(...feeds: Feed[]) {
  return createSnapshot(await toInput(...feeds));
}
export function fromGeoJSON(data: any, source?: string, metadata?: Metadata): Feed {
  check(
    data?.type === "FeatureCollection" && Array.isArray(data.features) && !("crs" in data),
    "collection",
  );
  if (source === undefined) {
    check(metadata === undefined, "metadata override");
    return async () => {
      let saved = data;
      if (data.navguard === "airspace/v1") {
        check(!("manifest" in data), "legacy manifest");
        const counts = new Map<string, number>();
        for (const f of data.features) {
          const name = label(f?.properties?.source, "source");
          counts.set(name, (counts.get(name) ?? 0) + 1);
        }
        saved = {
          ...data,
          navguard: "airspace/v2",
          manifest: Array.from(counts, ([source, count]) => ({ source, count, ...unknown })),
        };
      }
      const result = readSnapshot(saved);
      check(result.navguard === "airspace/v2", "airspace snapshot");
      const datasets: Dataset[] = result.manifest.map((m) => ({ ...m, records: [] }));
      const byName = new Map(datasets.map((d) => [d.source, d]));
      for (const f of result.features) {
        const { source, ...properties } = f.properties;
        byName.get(source)!.records.push({ ...properties, geometry: f.geometry });
      }
      return datasets;
    };
  }
  check(!("navguard" in data) && !("manifest" in data), "snapshot relabel");
  return provider<any>({
    source,
    metadata,
    read: () => data.features,
    map(f) {
      check(f?.type === "Feature" && f.properties && !("crs" in f), "feature");
      const p = f.properties;
      check(!Object.hasOwn(p, "source") || p.source === source, "source mismatch");
      check(!Object.hasOwn(p, "id") || !Object.hasOwn(f, "id") || p.id === f.id, "conflicting ids");
      return {
        id: p.id ?? f.id,
        name: p.name,
        kind: p.kind,
        reason: p.reason ?? null,
        lower: p.lower ?? null,
        upper: p.upper ?? null,
        start: p.start ?? null,
        end: p.end ?? null,
        geometry: f.geometry,
      };
    },
  });
}
