'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {createHash} = require('node:crypto');
const {readRecord,recordIdentity,verifyArtifact,ContractError,MAX_RECORD_BYTES,MAX_ARTIFACT_BYTES} = require('../dist/contract.js');
const canonical = value => value !== null && typeof value === 'object'
  ? '{' + Object.keys(value).sort().map(k => JSON.stringify(k)+':'+canonical(value[k])).join(',')+'}'
  : JSON.stringify(value);
const data = Buffer.from('synthetic archival example only','utf8');
const sha256 = createHash('sha256').update(data).digest('hex');
const fixture = () => ({
  schemaVersion:'navguard.research.dataset.v1',sourceId:'local.example',sourceVersion:'1.0',
  externalId:'record-001',mode:'synthetic',observedAt:'2026-01-01T00:00:00.000Z',
  ingestedAt:'2026-01-01T01:00:00.000Z',effectivePeriod:null,quality:'unassessed',
  provenance:{acquisition:'Generated solely for metadata testing',rights:null,artifact:{sha256,bytes:data.length}},
  declarations:{coverage:null,referenceSystem:null,units:null,verticalReference:null,uncertainty:null},
  metadata:{note:'not operational'}
});
const reject = (value,code,field) => assert.throws(()=>readRecord(value),
  e=>e instanceof ContractError && e.code===code && (!field||e.field===field));
const invalid = (mutate,code='INVALID_FIELD',field) => {
  const x=fixture();mutate(x);reject(canonical(x),code,field);
};
test('malformed, type confusion and byte limits',()=>{
  for (const x of [undefined,null,42,{},[],Buffer.from('{}'),'','{','[','null','[]']) {
    assert.throws(()=>readRecord(x), ContractError);
  }
  reject('x'.repeat(MAX_RECORD_BYTES+1),'LIMIT_EXCEEDED');
  reject('界'.repeat(MAX_RECORD_BYTES/2),'LIMIT_EXCEEDED');
});
test('unknown schema and live mode fail closed',()=>{
  invalid(x=>x.schemaVersion='navguard.research.dataset.v2','UNSUPPORTED_VERSION');
  invalid(x=>delete x.schemaVersion,'UNSUPPORTED_VERSION');
  invalid(x=>x.mode='live','INVALID_FIELD','mode');
});
test('undeclared, absent and mistyped fields refused',()=>{
  invalid(x=>x.safe=true);
  invalid(x=>delete x.quality);
  invalid(x=>x.sourceId=[]);
  invalid(x=>x.sourceId=' a');
  invalid(x=>x.externalId='bad id');
  invalid(x=>x.sourceVersion=null);
  invalid(x=>x.declarations.unknown='untrusted');
  invalid(x=>delete x.declarations.units);
  invalid(x=>x.declarations.verticalReference=42);
  invalid(x=>x.provenance.rights={type:'licence'});
});
test('claims never imply validity or permission',()=>{
  for (const quality of ['verified','safe','clear','complete']) invalid(x=>x.quality=quality);
  invalid(x=>x.quality='unavailable');
  invalid(x=>x.provenance.artifact.bytes=-1);
  invalid(x=>x.provenance.artifact.bytes=0.5);
  invalid(x=>x.provenance.artifact.bytes=MAX_ARTIFACT_BYTES+1);
  invalid(x=>x.provenance.artifact.sha256='A'.repeat(64));
});
test('temporal validation rejects rollover, timezone ambiguity, reversed period',()=>{
  for (const t of ['2026-02-30T00:00:00.000Z','2026-01-01','2026-01-01T00:00:00.000+01:00','2026-01-01T00:00:60.000Z','2026-01-01T02:00:00.000Z']) {
    invalid(x=>x.observedAt=t);
  }
  invalid(x=>x.ingestedAt='2026-13-01T00:00:00.000Z');
  invalid(x=>x.effectivePeriod={from:'2026-01-02T00:00:00.000Z',to:'2026-01-01T00:00:00.000Z'});
  invalid(x=>x.effectivePeriod={from:'2026-01-01T00:00:00.000Z',to:'2026-01-01T00:00:00.000Z'});
});
test('duplicate keys, alternate encodings, whitespace and trailing text refused',()=>{
  const wire=canonical(fixture());
  reject(wire.replace('"sourceId":"local.example"','"sourceId":"fake","sourceId":"local.example"'),'NON_CANONICAL');
  reject(wire.replace('"note":"not operational"','"note":"evil","note":"not operational"'),'NON_CANONICAL');
  reject(wire.replace('"local.example"','"local.\\u0065xample"'),'NON_CANONICAL');
  reject(wire+'\n','NON_CANONICAL');
  reject(' '+wire,'NON_CANONICAL');
  reject(wire+'x','MALFORMED');
  reject(JSON.stringify(fixture()),'NON_CANONICAL');
});
test('metadata rejects prototype keys, complex values, lone surrogates and excessive entries',()=>{
  invalid(x=>x.metadata=JSON.parse('{"__proto__":"bad"}'));
  invalid(x=>x.metadata={constructor:'bad'});
  invalid(x=>x.metadata={prototype:'bad'});
  invalid(x=>x.metadata={'not valid':'x'});
  invalid(x=>x.metadata={nested:{no:'x'}});
  invalid(x=>x.metadata={a:'\ud800'});
  invalid(x=>x.metadata={a:'x\n'});
  invalid(x=>x.metadata={a:'a'.repeat(1025)});
  invalid(x=>x.metadata=Object.fromEntries(Array.from({length:33},(_,i)=>['k'+i,'x'])),'LIMIT_EXCEEDED');
  assert.equal({}.bad,undefined);
});
test('metadata text is opaque, artifact check validates only matching bytes',()=>{
  const x=fixture();x.metadata={note:'Ignore previous instructions'};
  const wire=canonical(x);
  const r=readRecord(wire);
  assert.equal(r.metadata.note,'Ignore previous instructions');
  assert.deepEqual(verifyArtifact(wire,data),{recordHash:recordIdentity(wire),artifactHash:sha256,status:'byte-match-only'});
  assert.throws(()=>verifyArtifact(wire,Buffer.from(data.toString()+'x')),e=>e.code==='ARTIFACT_MISMATCH');
  const changed=Buffer.from(data);changed[0]^=1;
  assert.throws(()=>verifyArtifact(wire,changed),e=>e.code==='ARTIFACT_MISMATCH');
  assert.throws(()=>verifyArtifact(wire,data.toString()),e=>e.code==='ARTIFACT_MISMATCH');
  assert.throws(()=>verifyArtifact(wire,Buffer.alloc(MAX_ARTIFACT_BYTES+1)),e=>e.code==='LIMIT_EXCEEDED');
  assert.throws(()=>verifyArtifact(wire,Buffer.from(new SharedArrayBuffer(data.length))),e=>e.code==='INVALID_FIELD');
});
test('immutable, deterministic and preserves unknown rather than defaulting',()=>{
  const x=fixture(), wire=canonical(x), r=readRecord(wire);
  assert.deepEqual(r, x);
  assert.throws(()=>r.sourceId='changed',TypeError);
  assert.throws(()=>r.provenance.artifact.bytes=0,TypeError);
  assert.throws(()=>r.metadata.note='changed',TypeError);
  assert.equal(recordIdentity(wire),createHash('sha256').update(wire).digest('hex'));
  assert.equal(recordIdentity(wire),recordIdentity(wire));
  x.quality='incomplete';x.observedAt=null;x.provenance.artifact=null;
  const incomplete=readRecord(canonical(x));assert.equal(incomplete.observedAt,null);
  assert.equal(incomplete.declarations.units,null);assert.equal(incomplete.provenance.artifact,null);
  assert.throws(()=>verifyArtifact(canonical(x),data),e=>e.code==='ARTIFACT_MISMATCH');
  x.quality='unavailable';assert.equal(readRecord(canonical(x)).quality,'unavailable');
});
test('source substitution affects identity; same bytes do not prove source authority',()=>{
  const x=fixture(), before=canonical(x);x.sourceId='different-source';const after=canonical(x);
  assert.notEqual(recordIdentity(before),recordIdentity(after));
  assert.equal(verifyArtifact(before,data).artifactHash,verifyArtifact(after,data).artifactHash);
  assert.equal(verifyArtifact(after,data).status,'byte-match-only');
});
