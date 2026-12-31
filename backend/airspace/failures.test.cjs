const test = require("node:test");
const assert = require("node:assert/strict");
const { snapshot, fromGeoJSON, freshness } = require("../dist/scripts/airspace");
const { aero, archive, fetchTFRs } = require("../dist/scripts/aero");
const { parseFeed } = require("../dist/scripts/strictJson");
const { applyBatch } = require("../dist/scripts/syncTFRs");
const sample = require("./sample.json").data;
const [row] = require("./aero.json").data.tfrs;
function geo(edit = () => {}) {
  const data = structuredClone(sample);
  edit(data.features[0]);
  return snapshot(fromGeoJSON(data, "local"));
}
test("duplicate JSON names including escaped aliases", () => {
  assert.throws(() => parseFeed('{"a":[{"id":1,"\\u0069d":2}]}'), /Duplicate/);
  assert.deepEqual(parseFeed('[{"id":1},{"id":2}]'), [{ id: 1 }, { id: 2 }]);
});
for (const key of ["upper", "lower", "reason", "start", "end"]) {
  test("missing snapshot field " + key, async () => {
    const result = await geo();
    delete result.features[0].properties[key];
    await assert.rejects(snapshot(fromGeoJSON(result)), /missing/);
  });
}
test("cannot override source, count or identity", async () => {
  const result = await geo();
  assert.throws(() => fromGeoJSON(result, "new"), /relabel/);
  await assert.rejects(
    geo((f) => (f.properties.id = "different")),
    /conflicting/,
  );
  await assert.rejects(
    geo((f) => (f.properties.source = "old")),
    /source/,
  );
  result.features = [];
  await assert.rejects(snapshot(fromGeoJSON(result)), /count/);
});
for (const [name, edit] of Object.entries({
  collinear: (g) =>
    (g.coordinates = [
      [
        [0, 0],
        [1, 1],
        [2, 2],
        [0, 0],
      ],
    ]),
  crossing: (g) =>
    (g.coordinates = [
      [
        [0, 0],
        [1, 1],
        [0, 1],
        [1, 0],
        [0, 0],
      ],
    ]),
  sparse: (g) => delete g.coordinates[0][1],
  outsideHole: (g) =>
    g.coordinates.push([
      [3, 3],
      [4, 3],
      [4, 4],
      [3, 3],
    ]),
  overlap: (g) => {
    g.type = "MultiPolygon";
    g.coordinates = [g.coordinates, g.coordinates];
  },
}))
  test("reject " + name, async () => assert.rejects(geo((f) => edit(f.geometry))));
test("malformed geometry cannot fall back to circle", async () => {
  await assert.rejects(snapshot(aero(() => [{ ...row, geometry: false }])));
});
test("split circles on both sides of date line", async () => {
  for (const longitude of [179.999, -179.999]) {
    const result = await snapshot(aero(() => [{ ...row, center: { latitude: 1, longitude } }]));
    const g = result.features[0].geometry;
    assert.equal(g.type, "MultiPolygon");
    assert.equal(g.coordinates.length, 2);
    assert.deepEqual(await snapshot(fromGeoJSON(result)), result);
  }
});
test("exact mixed-unit comparisons and small reversals", async () => {
  const limits = (feet, m) =>
    geo((f) =>
      Object.assign(f.properties, {
        lower: { unit: "ft", reference: "AGL", value: feet },
        upper: { unit: "m", reference: "AGL", value: m },
      }),
    );
  for (let i = 1; i <= 1000; i++) await limits(i, (i * 3048) / 10000);
  await assert.rejects(limits(3, 0.91439999999999), /order/);
});
test("empty source stays visible and expiry is evaluated at read time", async () => {
  const meta = {
    coverage: "demo",
    observedAt: "2026-01-01T00:00:00Z",
    validUntil: "2026-01-02T00:00:00Z",
  };
  const result = await snapshot(fromGeoJSON({ ...sample, features: [] }, "test", meta));
  assert.equal(result.manifest[0].count, 0);
  assert.deepEqual(await snapshot(fromGeoJSON(result)), result);
  assert.equal(freshness(meta, Date.parse(meta.observedAt)), "current");
  assert.equal(freshness(meta, Date.parse(meta.validUntil)), "expired");
  assert.equal(freshness(meta, 0), "future");
  assert.equal(freshness((await geo()).manifest[0]), "unknown");
});
const response = (data) => ({ ok: true, text: async () => JSON.stringify(data) });
const first = { tfrs: [row], links: { next: "?cursor=2" }, total_count: 2 };
test("all pages collected, archive with continuation rejected", async (t) => {
  assert.throws(() => archive(first), /Incomplete/);
  const pages = [first, { tfrs: [{ ...row, tfr_id: "2" }] }];
  t.mock.method(global, "fetch", async () => response(pages.shift()));
  assert.equal((await fetchTFRs("mock")).length, 2);
});
for (const [name, second] of Object.entries({
  cycle: { tfrs: [], links: { next: "?cursor=2" } },
  duplicate: { tfrs: [row] },
  incomplete: { tfrs: [] },
  foreign: { tfrs: [], links: { next: "https://example.org/other" } },
  outage: null,
}))
  test("abort paginated read on " + name, async (t) => {
    const pages = [first, second];
    const mock = t.mock.method(global, "fetch", async () => {
      const data = pages.shift();
      return data ? response(data) : { ok: false, status: 503 };
    });
    await assert.rejects(fetchTFRs("mock"));
    assert.equal(mock.mock.callCount(), 2);
  });
for (const failure of ["second", "cleanup", "rollback", "none"])
  test("transaction " + failure, async () => {
    const trace = [];
    let writes = 0;
    const client = {
      async query(sql) {
        const op = sql.trim().split(/\s+/)[0];
        trace.push(op);
        if (op === "INSERT" && ++writes === 2 && ["second", "rollback"].includes(failure))
          throw Error("write");
        if (op === "DELETE" && failure === "cleanup") throw Error("cleanup");
        if (op === "ROLLBACK" && failure === "rollback") throw Error("rollback");
        return { rowCount: 1 };
      },
      release(drop) {
        trace.push(drop ? "discard" : "release");
      },
    };
    const action = applyBatch({ connect: async () => client }, [row, { ...row, tfr_id: "2" }]);
    if (failure === "none") await action;
    else await assert.rejects(action);
    assert.deepEqual(trace, [
      "BEGIN",
      "INSERT",
      "INSERT",
      ...(["cleanup", "none"].includes(failure) ? ["DELETE"] : []),
      failure === "none" ? "COMMIT" : "ROLLBACK",
      failure === "rollback" ? "discard" : "release",
    ]);
  });
