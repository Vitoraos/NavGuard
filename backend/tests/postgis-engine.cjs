// Optional differential test. Supply PGlite + PostGIS locally, never a production connection.
const { PGlite } = require("@electric-sql/pglite");
const { postgis } = require("@electric-sql/pglite-postgis");
const assert = require("node:assert/strict");
const { sdk, fixture, box } = require("./engine-fixture.cjs");
async function run() {
  const db = new PGlite({ extensions: { postgis } });
  try {
    await db.exec("CREATE EXTENSION postgis");
    const { input, zone, q } = fixture();
    zone.geometry.coordinates = [box(0, 0, 3, 3), box(1, 1).reverse()];
    const engine = sdk.createEngine(sdk.createSnapshot(input));
    const cases = [];
    for (let i = 0; i <= 40; i++)
      for (let j = 0; j <= 40; j++) cases.push([i / 10 - 0.5, j / 10 - 0.5]);
    const { rows } = await db.query(
      `SELECT ST_Intersects(ST_GeomFromGeoJSON($1::text),
 ST_SetSRID(ST_MakeLine(ST_MakePoint(-1::float8,x),ST_MakePoint(4::float8,y)),4326)) AS hits
 FROM unnest($2::float8[],$3::float8[]) WITH ORDINALITY p(x,y,n) ORDER BY n`,
      [JSON.stringify(zone.geometry), cases.map((c) => c[0]), cases.map((c) => c[1])],
    );
    assert.equal(rows.length, cases.length);
    for (const [i, [a, b]] of cases.entries()) {
      q.track[0].lat = a;
      q.track[1].lat = b;
      q.track[1].lon = 4;
      assert.equal(engine.analyze(q).status === "conflict", rows[i].hits, JSON.stringify([a, b]));
    }
    console.log("PostGIS spatial cases", rows.length);
    const ddl = require("node:fs").readFileSync("../README.md", "utf8");
    await db.exec(ddl.match(/CREATE TABLE weather_grid[^;]+;/)[0]);
    const pool = require("../dist/src/config/db").pool;
    pool.query = (sql, args) => db.query(sql, args);
    const { queryWeatherTimeline } = require("../dist/src/services/ruleService");
    const thresholds = { max_wind_mph: 12, max_gust_mph: 15, max_precip: 1, min_visibility: 500 };
    const p = { lat: 0, lon: 0 };
    const timeline = () =>
      queryWeatherTimeline(p, p, new Date("2026-12-31T11:00:00Z"), 61, 100, thresholds);
    const none = await timeline();
    assert.equal(none.timeline.length, 3);
    assert.equal(none.data_gaps, true);
    assert.equal(none.path_weather_safe, false);
    await db.exec(
      "INSERT INTO weather_grid VALUES(1,ST_SetSRID(ST_MakePoint(0,0),4326),0,'surface',10,12,0,800,'2026-12-31T11:00:00Z',now())",
    );
    assert.equal((await timeline()).path_weather_safe, true);
    await db.exec("UPDATE weather_grid SET gust_mph=NULL");
    assert.equal((await timeline()).data_gaps, true);
    await db.exec("UPDATE weather_grid SET gust_mph=20");
    assert.equal((await timeline()).timeline[0].restricted, true);
    console.log("PostGIS legacy timeline passed");
    await db.exec(ddl.match(/CREATE TABLE nfz_zones[^;]+;/)[0]);
    await db.exec(
      "CREATE TABLE flight_sessions(id text,safe_airspace geometry); INSERT INTO flight_sessions VALUES ('demo',ST_MakeEnvelope(-1,-1,1,1,4326)); UPDATE weather_grid SET forecast_time=date_trunc('hour',now()),gust_mph=12,cell_id=90000000001",
    );
    const { computeZones } = require("../dist/src/services/zoneEngine");
    const zones = () => computeZones({ minLat: -1, maxLat: 1, minLon: -1, maxLon: 1 }, thresholds);
    assert.equal((await zones()).weather_gap, false);
    await db.exec("UPDATE weather_grid SET gust_mph=40");
    assert.equal((await zones()).violated_points[0].id, 90000000001);
    await db.exec("UPDATE weather_grid SET gust_mph=null");
    assert.equal((await zones()).weather_gap, true);
    // Isolate database behavior from alert delivery and Redis.
    for (const [name, exports] of [
      ["config/redis", { redis: { del: async () => 0 } }],
      ["services/monitorService", { broadcast: async () => {} }],
    ]) {
      const path = require.resolve("../dist/src/" + name);
      require.cache[path] = { id: path, loaded: true, exports };
    }
    const { checkDronePosition } = require("../dist/src/services/flightService");
    const position = (policy=thresholds) => checkDronePosition("demo", null, p, { lat: 0.01, lon: 0.01 }, 100, {floor:0,ceiling:400},10,policy);
    assert.equal((await position()).safe, false);
    await db.exec("UPDATE weather_grid SET gust_mph=12");
    assert.equal((await position({...thresholds,min_visibility:1000})).safe,false);
    assert.equal((await position()).safe, true);
    await db.exec("UPDATE weather_grid SET forecast_time=now()+interval '1 day'");
    const missing = await position();
    assert.equal(missing.safe, false);
    assert.equal(missing.current_weather.restricted, null);
    assert.equal(missing.current_weather.wind_mph, null);
    console.log("Zone and position queries passed");
  } finally {
    await db.close();
  }
}
run().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
