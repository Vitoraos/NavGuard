#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
npm run build
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
npm pack --ignore-scripts --offline --cache "$tmp/cache" --pack-destination "$tmp" --json
mkdir -p "$tmp/node_modules/navguard-research-contract"
tar -xzf "$tmp/navguard-research-contract-0.2.0.tgz" --strip-components=1 -C "$tmp/node_modules/navguard-research-contract"
cp examples/independent-producers.cjs "$tmp/independent-producers.cjs"
cd "$tmp"
node - <<'JS'
const assert=require('node:assert/strict');
const {readRecord,recordIdentity,SCHEMA_VERSION}=require('navguard-research-contract');
const schema=require('navguard-research-contract/schema/dataset-record.v1.schema.json');
assert.equal(schema.properties.schemaVersion.const,SCHEMA_VERSION);
const raw='{"declarations":{"coverage":null,"referenceSystem":null,"uncertainty":null,"units":null,"verticalReference":null},"effectivePeriod":null,"externalId":"artifact-1","ingestedAt":"2026-01-01T00:00:00.000Z","metadata":{},"mode":"synthetic","observedAt":null,"provenance":{"acquisition":"offline test","artifact":null,"rights":null},"quality":"incomplete","schemaVersion":"navguard.research.dataset.v1","sourceId":"local-source","sourceVersion":"1"}';
assert.equal(readRecord(raw).quality,'incomplete');
assert.match(recordIdentity(raw),/^[0-9a-f]{64}$/);
assert.throws(()=>readRecord(raw.replace('synthetic','live')));
assert.throws(()=>readRecord(raw.replace('"quality":"incomplete"','"quality":"verified"')));
const {readRecordV2,SCHEMA_VERSION_V2,ResearchProviderRegistry,buildResearchSnapshot}=require('navguard-research-contract');
assert.equal(require('navguard-research-contract/schema/dataset-record.v2.schema.json').properties.schemaVersion.const,SCHEMA_VERSION_V2);
assert.equal(require('navguard-research-contract/schema/provider.v1.schema.json').properties.capability.const,'archival-metadata');
// Separate external producers using only the installed public SDK.
const app=new ResearchProviderRegistry();
const offer=id=>JSON.stringify({capability:'archival-metadata',modes:['synthetic'],schemaVersion:'navguard.research.provider.v1',sourceId:id,sourceVersion:'1'});
const first=app.register(offer('source.a')),second=app.register(offer('source.b'));
const a=raw.replace('local-source','source.a').replace('dataset.v1','dataset.v2').replace(/}$/,',"timestampOrigin":{"kind":"unknown","reportedAt":null}}');
const b=a.replace('source.a','source.b');
assert.equal(readRecordV2(a).observedAt,null);
const p=app.submit(first,'synthetic',[a]),q=app.submit(second,'synthetic',[b]);
assert.equal(buildResearchSnapshot('synthetic',[...p.entries.map(e=>e.wire),...q.entries.map(e=>e.wire)]).counts.records,2);
assert.throws(()=>app.submit(first,'synthetic',[b]),e=>e.code==='SOURCE_MISMATCH');
app.unregister(first);assert.throws(()=>app.submit(first,'synthetic',[a]),e=>e.code==='NOT_REGISTERED');
console.log('Independent installed package: v1/v2 schemas, two registered offline metadata producers, source substitution/revocation refusal passed');
JS

node independent-producers.cjs
