const test = require("node:test");
const assert = require("node:assert/strict");
const {spawnSync} = require("node:child_process");
const {provider, snapshot, fromGeoJSON} = require("../dist/scripts/airspace");
const {aero,fetchTFRs} = require("../dist/scripts/aero");
const sample = require("./sample.json").data;
const rows = require("./aero.json").data.tfrs;
const local = () => fromGeoJSON(sample,"demo.local");

test("different sources with the same id survive the wire round trip", async () => {
  const result = await snapshot(local(),aero(()=>rows));
  const [a,b] = result.features;
  assert.notEqual(a.id,b.id);
  assert.equal(a.properties.lower,null);
  assert.equal(a.properties.upper.reference,"AGL");
  assert.equal(b.properties.upper.reference,"STD");
  assert.deepEqual(await snapshot(fromGeoJSON(JSON.parse(JSON.stringify(result)))),result);
  b.properties.source = "other";
  await assert.rejects(snapshot(fromGeoJSON(result)),/identity/);
});
test("duplicate key aborts batch",async () => {
  await assert.rejects(snapshot(local(),local()),/duplicate/);
});
test("third-party async adapter supports multipolygons",async () => {
  const feed = provider({
    source:"example",
    async *read(){yield {code:"a", areas:[sample.features[0].geometry.coordinates]}},
    map:r=>({id:r.code,name:"A",kind:"custom",lower:null,upper:null,start:null,end:null,
      reason:null,geometry:{type:"MultiPolygon",coordinates:r.areas}})
  });
  assert.equal((await snapshot(feed)).features[0].geometry.type,"MultiPolygon");
});
test("provider failure cannot return a partial snapshot",async () => {
  async function* broken(){yield rows[0]; throw Error("offline")}
  await assert.rejects(snapshot(local(),aero(broken)),/offline/);
});
for (const [name,mutate] of Object.entries({
  "longitude": f=>f.geometry.coordinates[0][1][0]=181,
  "unclosed ring": f=>f.geometry.coordinates[0].pop(),
  "point": f=>f.geometry.type="Point",
  "calendar": f=>f.properties.start="2026-02-30T00:00:00Z",
  "reversed time": f=>Object.assign(f.properties,{start:"2026-02-02T00:00:00Z",end:"2026-01-01T00:00:00Z"}),
  "mixed units reversed": f=>f.properties.lower={value:400,unit:"ft",reference:"AGL"},
  "datum": f=>f.properties.upper.reference="bogus",
  "missing id": f=>delete f.id,
  "unsupported units": f=>f.properties.upper.unit="yards"
})) test("reject "+name,async () => {
  const data = structuredClone(sample);
  mutate(data.features[0]);
  await assert.rejects(snapshot(fromGeoJSON(data,"test")),/Invalid/);
});
test("fetcher uses caller bounds and rejects missing arrays",async t=>{
  t.mock.method(global,"fetch",async url=>{
    assert.equal(new URL(url).searchParams.get("min_latitude"),"5");
    return {ok:true,json:async()=>({})};
  });
  await assert.rejects(fetchTFRs("synthetic",{minLat:5,maxLat:7,minLon:1,maxLon:3}),/array/);
});
test("CLI writes only complete collections",()=>{
  const run = path => spawnSync(process.execPath,["dist/scripts/exportAirspace.js","airspace/sample.json",path],{encoding:"utf8"});
  assert.equal(JSON.parse(run("airspace/aero.json").stdout).features.length,2);
  const failure=run("airspace/sample.json");
  assert.equal(failure.status,1);
  assert.equal(failure.stdout,"");
});
