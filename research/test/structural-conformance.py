"""Independent structural JSON Schema check (Python jsonschema). No provider/network."""
import copy
import json
import subprocess
from pathlib import Path
from jsonschema import Draft202012Validator
from datetime import datetime

root = Path(__file__).resolve().parents[1]
schema = json.loads((root / 'schema/dataset-record.v1.schema.json').read_text())
Draft202012Validator.check_schema(schema)
validator = Draft202012Validator(schema)
# JSON Schema format is annotation in this test; independently confirm calendar validity.
try:
    datetime.fromisoformat('2026-02-30T00:00:00.000Z')
except ValueError:
    pass
else:
    raise AssertionError('Independent calendar check accepted invalid date')
base = {
    'schemaVersion':'navguard.research.dataset.v1', 'sourceId':'research.local',
    'sourceVersion':'v1', 'externalId':'sample', 'mode':'historical',
    'observedAt':None, 'ingestedAt':'2026-01-01T00:00:00.000Z',
    'effectivePeriod':None, 'quality':'incomplete',
    'provenance':{'acquisition':'Synthetic test description only','rights':None,'artifact':None},
    'declarations': {'coverage': None, 'referenceSystem':None,'units':None,
                     'verticalReference':None,'uncertainty':None},
    'metadata':{}
}
cases = []
def case(label, patch, expected):
    value = copy.deepcopy(base)
    patch(value)
    cases.append((label, value, expected))
case('valid incomplete', lambda v: None, True)
case('valid synthetic', lambda v: v.update(mode='synthetic'), True)
case('valid conflicting', lambda v: v.update(quality='conflicting'), True)
case('valid unavailable', lambda v: v.update(quality='unavailable'), True)
case('valid Unicode', lambda v: v.update(metadata={'title':'数据🌍'}), True)
case('missing source', lambda v: v.pop('sourceId'), False)
case('unknown version', lambda v: v.update(schemaVersion='v2'), False)
case('live mode', lambda v: v.update(mode='live'), False)
case('extra claim', lambda v: v.update(safe=True), False)
case('unsafe quality', lambda v: v.update(quality='verified'), False)
case('mis-typed reference', lambda v: v['declarations'].update(units=10), False)
case('invalid calendar', lambda v: v.update(observedAt='2026-02-30T00:00:00.000Z'), True)
case('ambiguous time', lambda v: v.update(observedAt='2026-01-01T00:00:00+00:00'), False)
case('metadata prototype', lambda v: v.update(metadata={'constructor':'x'}), False)
case('nested metadata', lambda v: v.update(metadata={'x':{'nested':'y'}}), False)
case('metadata too long', lambda v: v.update(metadata={'x':'a'*1025}), False)
case('metadata control', lambda v: v.update(metadata={'x':'bad\nvalue'}), False)
case('metadata edge whitespace', lambda v: v.update(metadata={'x':'bad '}), False)
case('artifact size', lambda v: v['provenance'].update(artifact={'bytes':4194305,'sha256':'a'*64}), False)
case('unavailable with artifact', lambda v: (v.update(quality='unavailable'),v['provenance'].update(artifact={'bytes':0,'sha256':'a'*64})), False)
# JSON Schema has no cross-field ordering assertion; these separately require
# stricter runtime semantic rejection.
case('observed after ingest', lambda v: v.update(observedAt='2026-01-01T01:00:00.000Z'), True)
case('reversed period', lambda v: v.update(effectivePeriod={'from':'2026-01-02T00:00:00.000Z','to':'2026-01-01T00:00:00.000Z'}), True)
wires = [json.dumps(v, ensure_ascii=False,sort_keys=True,separators=(',',':')) for _,v,_ in cases]
script = """
const {readRecord}=require('./dist/index.js');
const fs=require('node:fs');
const wires=JSON.parse(fs.readFileSync(0,'utf8'));
process.stdout.write(JSON.stringify(wires.map(w=>{try{readRecord(w);return true}catch(e){if(e.name!=='ContractError')throw e;return false}})));
"""
result = subprocess.run(['node','-e',script], cwd=root, input=json.dumps(wires),text=True,
                        capture_output=True,check=True,timeout=10)
runtime = json.loads(result.stdout)
assert len(runtime)==len(cases)
for i,(label,value,expected) in enumerate(cases):
    structural=validator.is_valid(value)
    assert structural == expected,(label,structural, expected)
    expected_runtime=expected and label not in ('invalid calendar','observed after ingest','reversed period')
    assert runtime[i] == expected_runtime,(label,runtime[i],expected_runtime)
print(f'{len(cases)}/{len(cases)} independent schema/runtime cases passed (including 3 documented semantic-only checks)')
