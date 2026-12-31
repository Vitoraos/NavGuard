'use strict';
// This example requires only the installed private research contract package.
// Explicit fixture mappings, not a general parser, provider trust, or analysis.
const assert=require('node:assert/strict');
const {ResearchProviderRegistry,buildResearchSnapshot,SCHEMA_VERSION_V2}=require('navguard-research-contract');
const canonical=value=>value!==null&&typeof value==='object'
  ? '{'+Object.keys(value).sort().map(k=>JSON.stringify(k)+':'+canonical(value[k])).join(',')+'}'
  : JSON.stringify(value);
const register=(registry,id)=>registry.register(JSON.stringify({capability:'archival-metadata',
  modes:['synthetic'],schemaVersion:'navguard.research.provider.v1',sourceId:id,sourceVersion:'1'}));
const common=(id,externalId)=>({
  schemaVersion:SCHEMA_VERSION_V2,sourceId:id,sourceVersion:'1',externalId,mode:'synthetic',
  observedAt:null,ingestedAt:'2026-01-01T02:00:00.000Z',effectivePeriod:null,
  quality:'unassessed',provenance:{acquisition:'Synthetic metadata tutorial only',rights:null,artifact:null},
  declarations:{coverage:null,referenceSystem:null,units:null,verticalReference:null,uncertainty:null},
  metadata:{}
});
function produceA(){
  // Fixed JSON-shaped fixture, timestamp claimed by source.
  const input={id:'archive-x',captureTime:'2026-01-01T00:00:00.000Z',label:'catalog A'};
  return canonical({...common('fixture.a',input.id),observedAt:input.captureTime,
    timestampOrigin:{kind:'source-observed',reportedAt:input.captureTime},metadata:{label:input.label}});
}
function produceB(){
  // Fixed tuple fixture: supplied time denotes the upstream catalog's assignment,
  // not an original observation. No inference from the displayed timestamp.
  const input=['archive-y','2026-01-01T00:00:00.000Z','catalog B'];
  return canonical({...common('fixture.b',input[0]),timestampOrigin:{kind:'provider-assigned',reportedAt:input[1]},
    metadata:{label:input[2]}});
}
const registry=new ResearchProviderRegistry();
const a=register(registry,'fixture.a'),b=register(registry,'fixture.b');
const p=registry.submit(a,'synthetic',[produceA()]),q=registry.submit(b,'synthetic',[produceB()]);
const result=buildResearchSnapshot('synthetic',[...p.entries.map(x=>x.wire),...q.entries.map(x=>x.wire)]);
assert.equal(result.counts.records,2);
assert.equal(result.counts.sourceObservedClaim,1);
assert.equal(result.counts.providerAssigned,1);
assert.equal(result.entries.find(x=>x.record.sourceId==='fixture.b').record.observedAt,null);
assert.throws(()=>registry.submit(a,'synthetic',[produceB()]),e=>e.code==='SOURCE_MISMATCH');
registry.unregister(b);
assert.throws(()=>registry.submit(b,'synthetic',[produceB()]),e=>e.code==='NOT_REGISTERED');
console.log('Two independent explicit fixture mappings preserved distinct timestamp origin and failed closed on source substitution/revocation.');
console.log(JSON.stringify({snapshotHash:result.hash,counts:result.counts},null,2));
