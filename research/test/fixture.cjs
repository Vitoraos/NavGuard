'use strict';
const canonical=v=>v!==null&&typeof v==='object'
  ? '{'+Object.keys(v).sort().map(k=>JSON.stringify(k)+':'+canonical(v[k])).join(',')+'}'
  : JSON.stringify(v);
const fixture=(sourceId='source.a',externalId='sample',mode='synthetic')=>({
  schemaVersion:'navguard.research.dataset.v2',sourceId,sourceVersion:'1',externalId,mode,
  observedAt:null,ingestedAt:'2026-01-01T01:00:00.000Z',effectivePeriod:null,
  quality:'unassessed',provenance:{acquisition:'inert fixture',rights:null,artifact:null},
  declarations:{coverage:null,referenceSystem:null,units:null,verticalReference:null,uncertainty:null},metadata:{},
  timestampOrigin:{kind:'unknown',reportedAt:null}
});
module.exports={fixture,canonical};
