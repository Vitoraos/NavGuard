const { fixture, sdk } = require("./engine-fixture.cjs");
const { performance } = require("node:perf_hooks");
const { input, zone, dataset, q } = fixture();
dataset.records = Array.from({ length: 1000 }, (_, i) => ({ ...zone, id: String(i) }));
dataset.count = dataset.records.length;
const engine = sdk.createEngine(sdk.createSnapshot(input));
const times = [];
for (let i = 0; i < 23; i++) {
  const start = performance.now();
  const result = engine.analyze(q);
  if (result.findings.length !== 1000 || result.status !== "conflict")
    throw Error("missing overlap");
  if (i >= 3) times.push(performance.now() - start);
}
times.sort((a, b) => a - b);
console.log({ dense: 1000, p50Ms: times[9], p95Ms: times[18], maxMs: times[19] });
