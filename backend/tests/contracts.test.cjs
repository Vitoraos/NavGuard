const { test } = require("node:test");
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const Ajv = require("ajv");
const { createSnapshot, readSnapshot, parseInput } = require("../dist/portable");
const {
  transformToReadings,
  weatherInputFromRows,
  applyWeatherBatch,
} = require("../dist/examples/adapters/openMeteo");
const air = require("../examples/airspace.json");
const weather = require("../examples/weather.json");

for (const [key, fixture] of [
  ["air", air],
  ["weather", weather],
]) {
  test(key + " wire schemas, round trip and detached output", () => {
    const input = structuredClone(fixture);
    const result = createSnapshot(input);
    const validator = new Ajv();
    for (const [suffix, value] of [
      ["Input", input],
      ["Output", result],
    ]) {
      const schema = require("../dist/portable/schemas/" + key + suffix + ".json");
      assert.equal(validator.validate(schema, value), true);
      assert.equal(validator.validate(schema, { ...value, unexpected: true }), false);
    }
    const replay = readSnapshot(JSON.parse(JSON.stringify(result)));
    input.datasets[0].records[0].geometry.coordinates.length = 0;
    assert.deepEqual(result, replay);
    assert.deepEqual(parseInput(JSON.stringify(fixture)), result);
  });
  for (const [name, mutate] of Object.entries({
    "extra adapter fields": (r) => (r.raw = {}),
    "wrong layer": (_, d, x) => (x.layer = key === "air" ? "weather" : "airspace"),
    "unknown version": (_, d, x) => (x.navguard = "navguard/input-v2"),
    "wrong count": (_, d) => d.count++,
    "duplicate source": (_, d, x) => x.datasets.push(d),
    "duplicate id": (r, d) => {
      d.records.push(r);
      d.count++;
    },
    "invalid clock": (_, d) => (d.observedAt = "2026-02-29T00:00:00Z"),
    "missing metadata": (_, d) => delete d.coverage,
    "missing required null": (r) => delete r[key === "air" ? "lower" : "gustMph"],
    "whitespace id": (r) => (r.id = " "),
    "sparse array": (_, d) => delete d.records[0],
    "unknown authority field": (_, d) => (d.authorized = true),
  }))
    test(key + " rejects " + name, () => {
      const x = structuredClone(fixture),
        d = x.datasets[0];
      mutate(d.records[0], d, x);
      assert.throws(() => createSnapshot(x));
    });
  test(key + " forged snapshot metadata and identity", () => {
    for (const change of [
      (x) => x.manifest[0].count++,
      (x) => (x.features[0].id = "other"),
      (x) => (x.features[0].properties.source = "different"),
      (x) => (x.manifest = []),
    ]) {
      const result = createSnapshot(fixture);
      change(result);
      assert.throws(() => readSnapshot(result));
    }
  });
}
test("CLI emits nothing for a malformed last dataset or repeated name", () => {
  const input = structuredClone(air);
  input.datasets.push({ ...input.datasets[0], source: "second", count: 0 });
  for (const text of [
    JSON.stringify(input),
    JSON.stringify(air).replace('"count":1', '"count":2,"count":1'),
    JSON.stringify(require("../airspace/aero.json")),
  ]) {
    const r = spawnSync(process.execPath, ["dist/portable/sdk/cli.js", "-"], {
      input: text,
      encoding: "utf8",
    });
    assert.equal(r.status, 1);
    assert.equal(r.stdout, "");
    assert.match(r.stderr, /Invalid|Duplicate/);
  }
});
test("weather preserves null and rejects invalid measurements", () => {
  assert.equal(createSnapshot(weather).features[0].properties.gustMph, null);
  for (const patch of [
    { visibilityM: -1 },
    { windMph: Infinity },
    { precipitationMm: NaN },
    { forecastAt: "2026-02-30T00:00:00Z" },
    { geometry: { type: "Point", coordinates: [181, 1] } },
  ]) {
    const x = structuredClone(weather);
    Object.assign(x.datasets[0].records[0], patch);
    assert.throws(() => createSnapshot(x));
  }
});
function rows(edit = () => {}) {
  const now = new Date("2026-12-31T22:08:00Z");
  const time = Array.from({ length: 12 }, (_, i) =>
    new Date(Date.parse("2026-12-31T22:00:00Z") + i * 3600000).toISOString().slice(0, 16),
  );
  const hourly = { time };
  for (const key of [
    "wind_speed_10m",
    "wind_gusts_10m",
    "wind_speed_925hPa",
    "wind_speed_850hPa",
    "precipitation",
    "visibility",
  ])
    hourly[key] = Array(12).fill(3);
  edit(hourly);
  return transformToReadings(
    [{ cell_id: 1, lat: 2, lon: 3 }],
    [{ hourly, latitude: 2, longitude: 3, elevation: 30 }],
    now,
  );
}
test("weather adapter validates all bands across midnight", () => {
  const result = createSnapshot(weatherInputFromRows(rows()));
  assert.equal(result.features.length, 36);
  assert.throws(() => rows((h) => delete h.wind_speed_925hPa));
  assert.throws(() => rows((h) => (h.time[2] = h.time[1])));
});
test("missing observations cannot turn into zero in the legacy writer", async () => {
  const records = rows((h) => (h.wind_speed_10m[1] = null));
  assert.equal(records[1].wind_mph, null);
  await assert.rejects(applyWeatherBatch({}, records), /Missing legacy/);
});
test("weather cleanup failure rolls back the batch", async () => {
  const trace = [];
  const client = {
    query: async (sql) => {
      let op = sql.trim().split(/\s+/)[0];
      trace.push(op);
      if (op === "DELETE") throw Error("cleanup");
      return { rowCount: 36 };
    },
    release() {
      trace.push("release");
    },
  };
  await assert.rejects(applyWeatherBatch({ connect: async () => client }, rows()), /cleanup/);
  assert.deepEqual(trace, ["BEGIN", "INSERT", "DELETE", "ROLLBACK", "release"]);
});

test("unrelated prototype fields cannot hide an area from its manifest", () => {
  const x = structuredClone(air);
  Object.setPrototypeOf(x.datasets[0].records[0], { forecastAt: "2026-12-31T10:00:00Z" });
  const result = createSnapshot(x);
  assert.equal(result.features.length, result.manifest[0].count);
});
test("portable SDK loads without service dependencies or adapters", () => {
  const run = spawnSync(
    process.execPath,
    [
      "-e",
      `
    const sdk=require("./dist/portable");
    sdk.createSnapshot(require("./examples/airspace.json"));
    sdk.createSnapshot(require("./examples/weather.json"));
    for (const path of Object.keys(require.cache)) {
      if (/examples[/]adapters|node_modules[/](pg|express|ioredis|dotenv|polygon-clipping)[/]/.test(path)) throw Error(path);
    }
  `,
    ],
    { encoding: "utf8" },
  );
  assert.equal(run.status, 0, run.stderr);
});
