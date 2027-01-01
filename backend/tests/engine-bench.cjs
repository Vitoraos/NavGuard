const { sdk, box, fixture } = require("./engine-fixture.cjs");
const { input, q, dataset, zone } = fixture();
const { performance } = require("node:perf_hooks");
for (let i = 1; i < 10000; i++) {
  dataset.records.push({
    ...zone,
    id: "x" + i,
    geometry: {
      type: "Polygon",
      coordinates: [box(5 + (i % 100), 5 + Math.floor(i / 100) * 0.5, 0.1, 0.1)],
    },
  });
}
dataset.count = dataset.records.length;
const start = performance.now(),
  snapshot = sdk.createSnapshot(input),
  validated = performance.now();
const engine = sdk.createEngine(snapshot),
  built = performance.now(),
  times = [];
for (let i = 0; i < 550; i++) {
  const t = performance.now();
  const result = engine.analyze(q);
  if (result.status !== "conflict" || result.findings.length !== 1)
    throw Error("incorrect indexed result");
  if (i >= 50) times.push(performance.now() - t);
}
times.sort((a, b) => a - b);
console.log({
  zones: dataset.count,
  validationMs: validated - start,
  buildMs: built - validated,
  p50Ms: times[249],
  p95Ms: times[474],
  maxMs: times.at(-1),
});
