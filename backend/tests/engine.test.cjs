const { test } = require("node:test");
const assert = require("node:assert/strict");
const { fixture, sdk, box, time, limit } = require("./engine-fixture.cjs");
const { legacyWeather, selectBand } = require("../dist/src/services/legacyAnalysis");
const policy = {
  level: "surface",
  sources: ["demo.weather"],
  radiusM: 0,
  toleranceMs: 0,
  maxWindMph: 8,
  maxGustMph: 15,
  maxPrecipitationMm: 0,
  minVisibilityM: 8000,
};
function weatherCase() {
  const f = fixture();
  f.q.track = [{ lat: 0.2, lon: 0.1, altitude: 200, time: time(0) }];
  f.q.weather = structuredClone(policy);
  f.obs = f.weather.datasets[0].records[0];
  f.obs.gustMph = 15;
  return f;
}
for (const [name, edit, status] of [
  ["crossing with endpoints outside", () => {}, "conflict"],
  ["exit at activation", ({ zone }) => (zone.start = time(40)), "conflict"],
  ["expiry at entry", ({ zone }) => (zone.end = time(20)), "no-match"],
  ["activation after exit", ({ zone }) => (zone.start = time(41)), "no-match"],
  [
    "expiry without start",
    ({ zone }) => {
      zone.start = null;
      zone.end = time(-10);
    },
    "no-match",
  ],
  ["unknown time", ({ zone }) => (zone.start = null), "unknown"],
  ["unknown vertical", ({ zone }) => (zone.lower = null), "unknown"],
  ["unknown kind", ({ q }) => (q.rules = []), "unknown"],
  ["advisory", ({ q }) => (q.rules[0].effect = "report"), "no-match"],
  ["unknown source", ({ q }) => (q.sources = ["other"]), "unknown"],
  ["no coverage", ({ dataset }) => (dataset.coverage = null), "conflict"],
  ["expired", ({ dataset, q }) => (dataset.validUntil = q.asOf), "unknown"],
  ["future", ({ dataset }) => (dataset.observedAt = time(0)), "unknown"],
  ["mismatched datum", ({ q }) => (q.vertical.reference = "MSL"), "unknown"],
  [
    "flight levels",
    ({ q, zone }) => {
      q.vertical = { reference: "STD", unit: "FL" };
      zone.lower = { ...q.vertical, value: 40 };
      zone.upper = { ...q.vertical, value: 50 };
    },
    "conflict",
  ],
  [
    "vertical outside crossing",
    ({ q }) => {
      q.track[0].altitude = 0;
      q.track[1].altitude = 600;
    },
    "no-match",
  ],
  [
    "descending",
    ({ q }) => {
      q.track[0].altitude = 200;
      q.track[1].altitude = -50;
    },
    "conflict",
  ],
  [
    "vertical and time disjoint",
    ({ q, zone }) => {
      q.track[0].altitude = 0;
      q.track[1].altitude = 180;
      zone.start = time(35);
    },
    "no-match",
  ],
  [
    "stationary climb",
    ({ q }) => {
      q.track.forEach((p) => (p.lon = 0.5));
      q.track[0].altitude = -100;
      q.track[1].altitude = 200;
    },
    "conflict",
  ],
  [
    "corner touch",
    ({ q }) => {
      q.track[0].lat = 1;
      q.track[1].lat = -2;
    },
    "conflict",
  ],
  ["edge", ({ q }) => q.track.forEach((v) => (v.lat = 0)), "conflict"],
  [
    "one point",
    ({ q }) => {
      q.track.length = 1;
      q.track[0].lon = 0;
    },
    "conflict",
  ],
  [
    "feet equality",
    ({ q, zone }) => {
      q.vertical.unit = "ft";
      q.track.forEach((v) => (v.altitude = 3));
      zone.lower = limit(0.9144);
      zone.upper = limit(0.9144);
    },
    "conflict",
  ],
  [
    "hole",
    ({ zone, q }) => {
      zone.geometry.coordinates.push(box(0.2, 0.2, 0.6, 0.6).reverse());
      zone.start = time(25);
      zone.end = time(35);
    },
    "no-match",
  ],
  [
    "multipart gap",
    ({ zone }) => {
      zone.geometry = {
        type: "MultiPolygon",
        coordinates: [[box(0, 0, 0.25)], [box(0.75, 0, 0.25)]],
      };
      zone.start = time(26);
      zone.end = time(33);
    },
    "no-match",
  ],
  [
    "empty source",
    ({ dataset }) => {
      dataset.count = 0;
      dataset.records = [];
    },
    "unknown",
  ],
])
  test(name, () => {
    const f = fixture();
    edit(f);
    assert.equal(f.run().status, status);
  });
for (const [name, edit] of Object.entries({
  "unsplit date line": (q) => {
    q.track[0].lon = -179;
    q.track[1].lon = 179;
  },
  duplicate: (q) => q.rules.push(q.rules[0]),
  empty: (q) => (q.track = []),
  backwards: (q) => q.track.reverse(),
  clock: (q) => (q.asOf = "2026-02-31T00:00:00Z"),
  malformed: (q) => (q.track[0].altitude = NaN),
  datum: (q) => (q.vertical.unit = "FL"),
  extra: (q) => (q.autoApprove = true),
  invalidPolicy: (q) => (q.weather = { ...policy, radiusM: -1 }),
}))
  test("invalid " + name, () => {
    let f = fixture();
    edit(f.q);
    assert.throws(f.run);
  });
test("immutable context and repeatable evidence", () => {
  const { q, input } = fixture(),
    a = sdk.createSnapshot(input),
    engine = sdk.createEngine(a);
  const result = engine.analyze(q),
    original = structuredClone(result);
  a.features[0].geometry.coordinates = [];
  a.manifest[0].source = "changed";
  result.findings[0].evidence.name = "changed";
  assert.deepEqual(engine.analyze(q), original);
  assert(Object.isFrozen(engine));
});
test("order independent simultaneous unknown and conflict", () => {
  const f = fixture();
  f.q.sources.push("absent");
  f.dataset.records.push({ ...f.zone, id: "second" });
  f.dataset.count++;
  const before = f.run();
  f.dataset.records.reverse();
  f.q.sources.reverse();
  assert.deepEqual(f.run(), before);
  assert.equal(before.status, "conflict");
  assert.equal(before.incomplete, true);
});
test("weather threshold equality", () => assert.equal(weatherCase().run().status, "no-match"));
for (const [key, value] of Object.entries({
  windMph: 9,
  gustMph: 16,
  visibilityM: 7999,
  precipitationMm: 0.01,
})) {
  test("weather " + key, () => {
    const f = weatherCase();
    f.obs[key] = value;
    assert.equal(f.run().status, "conflict");
    f.obs[key] = null;
    assert.equal(f.run().status, "unknown");
  });
}
test("opposing measurements retained", () => {
  const f = weatherCase(),
    d = f.weather.datasets[0];
  d.records.push({ ...f.obs, id: "second", windMph: 12 });
  d.count++;
  const result = f.run();
  assert.equal(result.status, "conflict");
  assert.equal(result.findings.length, 8);
});
test("time radius level and distance are explicit", () => {
  const f = weatherCase();
  f.obs.forecastAt = time(1);
  assert.equal(f.run().status, "unknown");
  f.q.weather.toleranceMs = 1000;
  assert.equal(f.run().status, "no-match");
  f.obs.geometry.coordinates[0] += 0.001;
  assert.equal(f.run().status, "unknown");
  f.q.weather.radiusM = 120;
  assert.equal(f.run().status, "no-match");
  f.q.weather.level = "different";
  assert.equal(f.run().status, "unknown");
});
test("legacy no data and level boundaries", () => {
  assert.deepEqual([2499, 2500, 4999, 5000].map(selectBand), [
    "surface",
    "925hPa",
    "925hPa",
    "850hPa",
  ]);
  const t = { max_wind_mph: 10, max_gust_mph: 11, max_precip: 0, min_visibility: 500 };
  assert.deepEqual(legacyWeather({}, t, "surface"), { restricted: null, gap: true });
  assert.deepEqual(legacyWeather({ wind_mph: 12 }, t, "surface"), { restricted: true, gap: true });
});
test("2000 seeded comparisons against independent integer time and altitude oracle", () => {
  const { input, q } = fixture();
  const engine = sdk.createEngine(sdk.createSnapshot(input));
  let seed = 719;
  const int = (n) => (seed = (seed * 16807) % 2147483647) % n;
  for (let i = 0; i < 2000; i++) {
    const start = int(1800) - 900,
      a = int(400) - 150,
      b = int(400) - 150;
    Object.assign(q.track[0], { time: time(start), altitude: a });
    Object.assign(q.track[1], { time: time(start + 60), altitude: b });
    // Rectangle occupies [20,40] seconds. Evaluate linear inequalities using integer products.
    const low = Math.max(20, -600 - start),
      high = Math.min(40, 600 - start);
    const x = 60 * a + (b - a) * low,
      y = 60 * a + (b - a) * high;
    const hit =
      low <= high &&
      low + start < 600 &&
      Math.max(x, y) >= 0 &&
      Math.min(x, y) <= 6000 &&
      !(high + start === 600 && ((y === 0 && x < 0) || (y === 6000 && x > 6000)));
    assert.equal(engine.analyze(q).status === "conflict", hit, JSON.stringify({ a, b, start }));
  }
});
test("analysis schema and replay without ambient clock", (t) => {
  const schema = require("../dist/portable/schemas/analysisResult.json");
  const validate = new (require("ajv"))().compile(schema);
  const f = weatherCase();
  t.mock.method(Date, "now", () => {
    throw Error("implicit clock");
  });
  assert(validate(f.run()));
});
