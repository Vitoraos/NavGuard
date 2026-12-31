"""Independent v2 schema + runtime distinction checks."""
import copy, json, subprocess
from pathlib import Path
from jsonschema import Draft202012Validator
root=Path(__file__).resolve().parents[1]
schema=json.loads((root/'schema/dataset-record.v2.schema.json').read_text())
Draft202012Validator.check_schema(schema)
validator=Draft202012Validator(schema)
t='2026-01-01T00:00:00.000Z'
base={'schemaVersion':'navguard.research.dataset.v2','sourceId':'local','sourceVersion':'1','externalId':'example',
'mode':'synthetic','observedAt':None,'ingestedAt':'2026-01-01T01:00:00.000Z','effectivePeriod':None,
'quality':'unassessed','provenance':{'acquisition':'synthetic example','rights':None,'artifact':None},
'declarations':dict.fromkeys(['coverage','referenceSystem','units','verticalReference','uncertainty']),
'metadata':{},'timestampOrigin':{'kind':'unknown','reportedAt':None}}
cases=[]
def case(patch, structural, runtime):
    x=copy.deepcopy(base);patch(x);cases.append((x,structural,runtime))
case(lambda x:None,True,True)
case(lambda x:x.update(timestampOrigin={'kind':'provider-assigned','reportedAt':t}),True,True)
case(lambda x:x.update(observedAt=t,timestampOrigin={'kind':'source-observed','reportedAt':t}),True,True)
case(lambda x:x.pop('timestampOrigin'),False,False)
case(lambda x:x.update(observedAt=t),False,False)
case(lambda x:x.update(timestampOrigin={'kind':'provider-assigned','reportedAt':None}),False,False)
case(lambda x:x.update(timestampOrigin={'kind':'unknown','reportedAt':t}),False,False)
case(lambda x:x.update(observedAt=t,timestampOrigin={'kind':'provider-assigned','reportedAt':t}),False,False)
case(lambda x:x.update(timestampOrigin={'kind':'source-observed','reportedAt':t}),False,False)
case(lambda x:x.update(observedAt=t,timestampOrigin={'kind':'source-observed','reportedAt':'2026-01-01T00:01:00.000Z'}),True,False)
case(lambda x:x.update(timestampOrigin={'kind':'provider-assigned','reportedAt':'2026-01-01T02:00:00.000Z'}),True,False)
case(lambda x:x.update(schemaVersion='navguard.research.dataset.v1'),False,False)
wires=[json.dumps(x,ensure_ascii=False,sort_keys=True,separators=(',',':')) for x,_,_ in cases]
js="""const {readRecordV2}=require('./dist');
const input=JSON.parse(require('node:fs').readFileSync(0,'utf8'));
console.log(JSON.stringify(input.map(w=>{try{readRecordV2(w);return true}catch(e){if(e.name!=='ContractError')throw e;return false}})))"""
r=subprocess.run(['node','-e',js],cwd=root,input=json.dumps(wires),capture_output=True,text=True,check=True,timeout=10)
observed=json.loads(r.stdout)
assert len(observed)==len(cases)
for i,(x,s,r) in enumerate(cases):
    assert validator.is_valid(x)==s,(i,'schema')
    assert observed[i]==r,(i,'runtime')
print(f'{len(cases)}/{len(cases)} independent v2 structural/runtime cases passed')
