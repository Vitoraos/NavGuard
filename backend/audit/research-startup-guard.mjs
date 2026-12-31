import {spawnSync} from 'node:child_process';
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
const cwd=fileURLToPath(new URL('../',import.meta.url));
const base={PATH:process.env.PATH??'',NODE_ENV:'production'};
function invalid(label,env,args){
  const r=spawnSync(process.execPath,args,{cwd,env:{...base,...env},encoding:'utf8',timeout:4000});
  assert.equal(r.error,undefined,label);assert.notEqual(r.status,0,label);
  assert.ok(!r.stderr.includes('placeholder-secret'),label+' leaked sensitive URL');
  console.log('PASS',label);
}
invalid('missing production DB URL',{},['-e',"require('./dist/src/config/db')"]);
invalid('insecure TLS override denied',{DATABASE_URL:'postgresql://x:placeholder-secret@127.0.0.1/db?sslmode=disable'},['-e',"require('./dist/src/config/db')"]);
invalid('malformed DB URL denied',{DATABASE_URL:'placeholder-secret'},['-e',"require('./dist/src/config/db')"]);
invalid('invalid port denied',{NODE_ENV:'test',PORT:'abc'},['dist/src/index.js']);
const r=spawnSync(process.execPath,['-e',
  "const assert=require('node:assert/strict');const {pool}=require('./dist/src/config/db');assert.equal(pool.options.ssl.rejectUnauthorized,true);pool.end();"
],{cwd,env:{...base,DATABASE_URL:'postgresql://x@127.0.0.1/db'},encoding:'utf8',timeout:4000});
assert.equal(r.error,undefined);assert.equal(r.status,0);
console.log('PASS production TLS verify configuration (no actual TLS connection)');
console.log('5/5 startup configuration checks passed.');
