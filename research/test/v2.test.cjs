'use strict';
const test=require('node:test'), assert=require('node:assert/strict');
const {readRecordV2,recordIdentityV2,readRecord}=require('../dist');
const canonical=v=>v!==null&&typeof v==='object'
  ? '{'+Object.keys(v).sort().map(k=>JSON.stringify(k)+':'+canonical(v[k])).join(',')+'}'
  : JSON.stringify(v);
const t='2026-01-01T00:00:00.000Z';
const fixture=()=>({
  schemaVersion:'navguard.research.dataset.v2',sourceId:'source.a',sourceVersion:'1',externalId:'sample',
  mode:'synthetic',observedAt:null,ingestedAt:'2026-01-01T01:00:00.000Z',effectivePeriod:null,
  quality:'unassessed',provenance:{acquisition:'inert fixture',rights:null,artifact:null},
  declarations:{coverage:null,referenceSystem:null,units:null,verticalReference:null,uncertainty:null},metadata:{},
  timestampOrigin:{kind:'unknown',reportedAt:null}
});
const expectInvalid=fn=>{const x=fixture();fn(x);assert.throws(()=>readRecordV2(canonical(x)),e=>e.code==='INVALID_FIELD')};
test('same reported timestamp preserves observed vs assigned vs unknown meaning',()=>{
 const a=fixture(), b=fixture(), c=fixture();
 a.timestampOrigin={kind:'source-observed',reportedAt:t};a.observedAt=t;
 b.timestampOrigin={kind:'provider-assigned',reportedAt:t};
 const records=[a,b,c].map(x=>readRecordV2(canonical(x)));
 assert.equal(records[0].observedAt,t);assert.equal(records[1].observedAt,null);
 assert.equal(records[1].timestampOrigin.reportedAt,t);assert.equal(records[2].timestampOrigin.reportedAt,null);
 assert.equal(new Set([a,b,c].map(x=>recordIdentityV2(canonical(x)))).size,3);
 assert.throws(()=>records[1].timestampOrigin.kind='source-observed',TypeError);
});
test('no silent substitution or inconsistent time-origin declarations',()=>{
 expectInvalid(x=>delete x.timestampOrigin);
 expectInvalid(x=>x.timestampOrigin.kind='guessed');
 expectInvalid(x=>x.observedAt=t);
 expectInvalid(x=>x.timestampOrigin.reportedAt=t);
 expectInvalid(x=>{x.timestampOrigin={kind:'provider-assigned',reportedAt:t};x.observedAt=t});
 expectInvalid(x=>x.timestampOrigin={kind:'source-observed',reportedAt:t});
 expectInvalid(x=>{x.observedAt=t;x.timestampOrigin={kind:'source-observed',reportedAt:'2026-01-01T00:01:00.000Z'}});
 expectInvalid(x=>x.timestampOrigin={kind:'provider-assigned',reportedAt:'2026-01-01T02:00:00.000Z'});
 expectInvalid(x=>x.timestampOrigin={kind:'provider-assigned',reportedAt:'2026-02-30T00:00:00.000Z'});
 expectInvalid(x=>x.timestampOrigin={kind:'unknown',reportedAt:null,authoritative:true});
});
test('v1 remains explicit and cannot be reinterpreted as v2',()=>{
 const old=fixture();delete old.timestampOrigin;old.schemaVersion='navguard.research.dataset.v1';
 assert.equal(readRecord(canonical(old)).observedAt,null);
 assert.throws(()=>readRecordV2(canonical(old)),e=>e.code==='UNSUPPORTED_VERSION');
 assert.throws(()=>readRecord(canonical(fixture())),e=>e.code==='UNSUPPORTED_VERSION');
 const raw=canonical(fixture()).replace('"kind":"unknown"','"kind":"source-observed","kind":"unknown"');
 assert.throws(()=>readRecordV2(raw),e=>e.code==='NON_CANONICAL');
});
module.exports={fixture,canonical};
test('v2 artifact matching is explicitly byte-only and rejects fake or reused metadata',()=>{
 const {verifyArtifactV2}=require('../dist'),{createHash}=require('node:crypto');
 const x=fixture(),data=Buffer.from('generic opaque historical record');
 x.provenance.artifact={sha256:createHash('sha256').update(data).digest('hex'),bytes:data.length};
 const raw=canonical(x),r=verifyArtifactV2(raw,data);
 assert.equal(r.status,'byte-match-only');
 assert.equal(r.recordHash,recordIdentityV2(raw));
 assert.throws(()=>verifyArtifactV2(raw,Object.create(Buffer.prototype)),e=>e.code==='ARTIFACT_MISMATCH');
 assert.throws(()=>verifyArtifactV2(raw,new Proxy(data,{})),e=>e.code==='ARTIFACT_MISMATCH');
 assert.throws(()=>verifyArtifactV2(raw,Buffer.from('different')),e=>e.code==='ARTIFACT_MISMATCH');
});
