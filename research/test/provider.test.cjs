'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {ResearchProviderRegistry,ProviderError,buildResearchSnapshot}=require('../dist');
const {fixture,canonical}=require('./fixture.cjs');
const manifest=(id='source.a',version='1',modes=['synthetic'])=>JSON.stringify({
  capability:'archival-metadata',modes,schemaVersion:'navguard.research.provider.v1',sourceId:id,sourceVersion:version
});
const err=(fn,code)=>assert.throws(fn,e=>e instanceof ProviderError&&e.code===code);
test('malformed registration, duplicate manifests, invalid identifiers, version and mode refusal',()=>{
 const r=new ResearchProviderRegistry();
 for(const bad of [null,{},'','{}','[]',manifest().replace('"sourceId":"source.a"','"sourceId":"fake","sourceId":"source.a"'),
   manifest().replace('source.a','bad id'),manifest('source.a\n'),manifest()+' ',manifest().replace('"sourceId"','"credential"')])
   err(()=>r.register(bad),'BAD_MANIFEST');
 err(()=>r.register(manifest().replace('archival-metadata','live-control')),'UNSUPPORTED');
 err(()=>r.register(manifest().replace('provider.v1','provider.v2')),'UNSUPPORTED');
 err(()=>r.register(manifest('a','1',['live'])),'UNSUPPORTED');
 err(()=>r.register(manifest('a','1',['synthetic','synthetic'])),'UNSUPPORTED');
 err(()=>r.register(manifest('a','1',['synthetic','historical'])),'BAD_MANIFEST');
 r.register(manifest());
 err(()=>r.register(manifest('source.a','2')),'ALREADY_REGISTERED');
 assert.equal(r.list().length,1);
});
test('forged, revoked, cross-registry and source-substituted records refused',()=>{
 const r=new ResearchProviderRegistry(),other=new ResearchProviderRegistry();
 const h=r.register(manifest());const o=other.register(manifest());
 err(()=>r.submit(o,'synthetic',[canonical(fixture())]),'NOT_REGISTERED');
 err(()=>r.submit({...h},'synthetic',[canonical(fixture())]),'NOT_REGISTERED');
 const proxy=new Proxy({}, {get(){throw new Error('must not read property')}});
 err(()=>r.submit(proxy,'synthetic',[canonical(fixture())]),'NOT_REGISTERED');
 err(()=>r.submit(h,'historical',[canonical(fixture())]),'UNSUPPORTED');
 err(()=>r.submit(h,'synthetic',[canonical(fixture('different'))]),'SOURCE_MISMATCH');
 const wrong=fixture();wrong.sourceVersion='2';
 err(()=>r.submit(h,'synthetic',[canonical(wrong)]),'SOURCE_MISMATCH');
 r.unregister(h);err(()=>r.submit(h,'synthetic',[canonical(fixture())]),'NOT_REGISTERED');
 const replacement=r.register(manifest('source.a','2'));
 err(()=>r.submit(h,'synthetic',[canonical(wrong)]),'NOT_REGISTERED');
 assert.equal(r.submit(replacement,'synthetic',[canonical(wrong)]).counts.records,1);
});
test('two distinct local metadata producers independently registered; no source fusion',()=>{
 const r=new ResearchProviderRegistry();
 const a=r.register(manifest('a')),b=r.register(manifest('b','1',['historical','synthetic']));
 const first=fixture('a','generic-1'), second=fixture('b','generic-1');
 first.metadata={title:'record from fixture A'};
 second.metadata={title:'record from fixture B'};
 const sa=r.submit(a,'synthetic',[canonical(first)]),sb=r.submit(b,'synthetic',[canonical(second)]);
 assert.notEqual(sa.hash,sb.hash);
 const combined=buildResearchSnapshot('synthetic',[...sa.entries.map(e=>e.wire),...sb.entries.map(e=>e.wire)]);
 assert.equal(combined.counts.records,2);
 assert.deepEqual(r.list().map(m=>m.sourceId),['a','b']);
 assert.throws(()=>r.list()[0].modes.push('historical'),TypeError);
 assert.throws(()=>a.manifest.sourceId='b',TypeError);
});
test('registration ceiling and failed submission leave registry unchanged',()=>{
 const r=new ResearchProviderRegistry();
 for(let i=0;i<32;i++)r.register(manifest('source'+i));
 err(()=>r.register(manifest('overflow')),'LIMIT_EXCEEDED');
 assert.equal(r.list().length,32);
 const s=new ResearchProviderRegistry(),h=s.register(manifest());
 assert.throws(()=>s.submit(h,'synthetic',['{}']));
 assert.equal(s.list().length,1);
 assert.equal(s.submit(h,'synthetic',[canonical(fixture())]).counts.records,1);
});
