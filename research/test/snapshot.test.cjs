'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {buildResearchSnapshot,SnapshotError,MAX_SNAPSHOT_RECORDS}=require('../dist');
const {fixture,canonical}=require('./fixture.cjs');
const raw=x=>canonical(x);
const err=(fn,code)=>assert.throws(fn,e=>e instanceof SnapshotError&&e.code===code);
test('reject missing, empty, oversized, mixed mode and malformed snapshots',()=>{
 err(()=>buildResearchSnapshot('live',[]),'INVALID_INPUT');
 err(()=>buildResearchSnapshot('synthetic',null),'INVALID_INPUT');
 err(()=>buildResearchSnapshot('synthetic',[]),'EMPTY');
 err(()=>buildResearchSnapshot('synthetic',[1]),'INVALID_INPUT');
 err(()=>buildResearchSnapshot('synthetic',Array(MAX_SNAPSHOT_RECORDS+1).fill('x')),'LIMIT_EXCEEDED');
 err(()=>buildResearchSnapshot('synthetic',[raw(fixture('a','x','historical'))]),'MIXED_MODE');
 assert.throws(()=>buildResearchSnapshot('synthetic',['{}']),e=>e.code==='UNSUPPORTED_VERSION');
 const x=fixture();x.metadata=Object.fromEntries(Array.from({length:25},(_,i)=>['k'+i,'a'.repeat(1000)]));
 err(()=>buildResearchSnapshot('synthetic',Array(100).fill(raw(x))),'LIMIT_EXCEEDED');
});
test('conflicting same-source identity rejected; exact duplicates only deduplicated',()=>{
 const a=fixture(),b=fixture();b.quality='conflicting';
 err(()=>buildResearchSnapshot('synthetic',[raw(a),raw(b)]),'CONFLICT');
 const v=buildResearchSnapshot('synthetic',[raw(a),raw(a)]);
 assert.equal(v.counts.records,1);
 assert.equal(v.hash,buildResearchSnapshot('synthetic',[raw(a)]).hash);
});
test('deterministic input permutation, separate sources, immutable evidence',()=>{
 const a=fixture('a'),b=fixture('b');b.quality='incomplete';
 b.timestampOrigin={kind:'provider-assigned',reportedAt:'2026-01-01T00:00:00.000Z'};
 const result=buildResearchSnapshot('synthetic',[raw(a),raw(b)]);
 assert.deepEqual(result,buildResearchSnapshot('synthetic',[raw(b),raw(a)]));
 assert.equal(result.counts.records,2);
 assert.deepEqual(result.counts.byQuality,{unassessed:1,incomplete:1,conflicting:0,unavailable:0});
 assert.equal(result.counts.providerAssigned,1);assert.equal(result.counts.unknownObservation,1);
 assert.equal(result.counts.sourceObservedClaim,0);
 assert.throws(()=>result.entries.push({}),TypeError);
 assert.throws(()=>result.counts.byQuality.unassessed=3,TypeError);
 assert.throws(()=>result.entries[0].record.sourceId='third',TypeError);
});
test('replay preserves versioned identity and rejects v1 rather than inventing provenance',()=>{
 const a=fixture(),b=fixture();b.sourceVersion='2';
 const result=buildResearchSnapshot('synthetic',[raw(a),raw(b)]);
 assert.equal(result.counts.records,2);
 assert.equal(buildResearchSnapshot(result.mode,result.entries.map(e=>e.wire)).hash,result.hash);
 a.schemaVersion='navguard.research.dataset.v1';delete a.timestampOrigin;
 assert.throws(()=>buildResearchSnapshot('synthetic',[raw(a)]),e=>e.code==='UNSUPPORTED_VERSION');
});
