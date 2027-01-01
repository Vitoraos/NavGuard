const sdk = require("../dist/portable");
const query = () => structuredClone(require("../examples/analysis.json"));
const time = (seconds) =>
  new Date(Date.parse("2026-12-31T11:00:00Z") + seconds * 1000).toISOString();
const box = (x, y, w = 1, h = 1) => [
  [x, y],
  [x + w, y],
  [x + w, y + h],
  [x, y + h],
  [x, y],
];
const limit = (value) => ({ value, reference: "AGL", unit: "m" });
function fixture() {
  const input = structuredClone(require("../examples/airspace.json")),
    dataset = input.datasets[0],
    zone = dataset.records[0];
  dataset.validUntil = time(7200);
  Object.assign(zone, {
    start: time(-600),
    end: time(600),
    lower: limit(0),
    upper: limit(100),
    geometry: { type: "Polygon", coordinates: [box(0, 0)] },
  });
  const q = query();
  q.rules[0].effect = "exclude";
  const weather = structuredClone(require("../examples/weather.json"));
  weather.datasets[0].coverage = "test";
  const run = () =>
    sdk.createEngine(sdk.createSnapshot(input), sdk.createSnapshot(weather)).analyze(q);
  return { input, dataset, zone, q, weather, run };
}
module.exports = { sdk, fixture, time, box, limit };
