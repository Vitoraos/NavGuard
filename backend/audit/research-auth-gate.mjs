/** Disposable generic auth/release-gate test. Does not exercise any domain
 * handler, call a provider, or enable aircraft/flight operations. */
import {readFile} from 'node:fs/promises';
import {createHash,randomBytes} from 'node:crypto';
import {spawn} from 'node:child_process';
import {createServer} from 'node:net';
import {request as httpRequest} from 'node:http';
import assert from 'node:assert/strict';
import {setTimeout as sleep} from 'node:timers/promises';
import {fileURLToPath} from 'node:url';
import pg from 'pg';
const backend=fileURLToPath(new URL('../',import.meta.url));
const adminUrl=process.env.RESEARCH_AUTH_DATABASE_URL;
if(process.env.RESEARCH_AUTH_DISPOSABLE!=='1'||!adminUrl)throw new Error('Explicit disposable database opt-in required');
const url=new URL(adminUrl);
if(!['postgres:','postgresql:'].includes(url.protocol)||url.hostname!=='127.0.0.1'||
   !/^\/navguard_auth_[a-z0-9_]+$/.test(url.pathname)||url.search||url.hash){
  throw new Error('Use an empty loopback navguard_auth_* test database with no URL overrides');
}
const admin=new pg.Client({connectionString:adminUrl,connectionTimeoutMillis:3000,statement_timeout:5000});
const role='navguard_auth_'+randomBytes(6).toString('hex');
const secret=()=>randomBytes(32).toString('hex');
const hash=key=>createHash('sha256').update(key).digest('hex');
const a=secret(),b=secret(),revoked=secret(),unknown=secret();
const routes=[['POST','/api/scan'],['POST','/api/zones'],['GET','/api/zones/stream/fixture'],
['POST','/api/flight/start'],['POST','/api/flight/fixture/position'],
['POST','/api/flight/fixture/contingency'],['DELETE','/api/flight/fixture']];
let child, childExit, runtime, port, checks=0, roleCreated=false;
const check=(condition,label)=>{assert.ok(condition,label);checks++;console.log('PASS',label)};
async function launch(database){
  const probe=createServer();
  await new Promise((resolve,reject)=>{probe.once('error',reject);probe.listen(0,'127.0.0.1',resolve)});
  port=probe.address().port;
  await new Promise(resolve=>probe.close(resolve));
  child=spawn(process.execPath,['dist/src/index.js'],
    {cwd:backend,env:{PATH:process.env.PATH??'',NODE_ENV:'test',DATABASE_URL:database,PORT:String(port)},stdio:'ignore'});
  childExit=new Promise(resolve=>child.once('exit',resolve));
  for(let i=0;i<100;i++){
    if(child.exitCode!==null)throw new Error('Child exited during startup');
    try{const r=await call('GET','/health');if(r.status===200&&r.body.mode==='legacy-disabled')return}catch{}
    await sleep(25);
  }
  throw new Error('Readiness not observed');
}
async function stop(){
  if(child&&child.exitCode===null){child.kill();await Promise.race([childExit,sleep(1000)]);if(child.exitCode===null){child.kill('SIGKILL');await childExit}}
  child=undefined;
}
async function call(method,path,key=undefined,body=undefined){
  const headers={'Content-Type':'application/json'};
  if(key!==undefined)headers['x-api-key']=key;
  const r=await fetch('http://127.0.0.1:'+port+path,{method,headers,
    ...(method==='POST'?{body:body??'{}'}:{}),signal:AbortSignal.timeout(9000)});
  return {status:r.status,body:await r.json()};
}
async function duplicate(){
  return new Promise((resolve,reject)=>{
    const req=httpRequest({host:'127.0.0.1',port,method:'POST',path:'/api/scan',
      headers:['Host','127.0.0.1:'+port,'x-api-key',a,'X-API-Key',b,'Content-Type','application/json','Content-Length','2']},
      res=>{res.resume();res.on('end',()=>resolve(res.statusCode));});
    req.setTimeout(9000,()=>req.destroy(new Error('request timeout')));
    req.on('error',reject);req.end('{}');
  });
}
try{
  await admin.connect();
  const tables=await admin.query("SELECT count(*)::int AS count FROM information_schema.tables WHERE table_schema='public'");
  assert.equal(tables.rows[0].count,0,'Database not empty');
  const sql=await readFile(new URL('../migrations/001_research_release_gate_api_keys.sql',import.meta.url),'utf8');
  await admin.query(sql);
  await admin.query(`CREATE ROLE "${role}" LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS`);
  roleCreated=true;
  await admin.query(`GRANT USAGE ON SCHEMA public TO "${role}"`);
  await admin.query(`GRANT SELECT ON api_keys TO "${role}"`);
  await admin.query("INSERT INTO api_keys (id,key_digest,active) VALUES ($1,$2,true),($3,$4,true),($5,$6,false)",
    ['owner-a',hash(a),'owner-b',hash(b),'revoked',hash(revoked)]);
  check((await admin.query('SELECT count(*)::int AS n FROM api_keys')).rows[0].n===3,'migration and hashed credentials');
  await assert.rejects(()=>admin.query(sql)); await admin.query('ROLLBACK');
  check((await admin.query('SELECT count(*)::int AS n FROM api_keys')).rows[0].n===3,'migration replay refused without losing rows');
  const flags=(await admin.query("SELECT rolsuper,rolcreaterole,rolcreatedb,rolbypassrls FROM pg_roles WHERE rolname=$1",[role])).rows[0];
  check(Object.values(flags).every(v=>v===false),'runtime role cannot bypass RLS or administer');
  const authority=(await admin.query("SELECT has_table_privilege($1,'api_keys','SELECT') AS read, has_table_privilege($1,'api_keys','INSERT') AS insert, has_table_privilege($1,'api_keys','UPDATE') AS update, has_table_privilege($1,'api_keys','DELETE') AS delete, (SELECT pg_get_userbyid(relowner) FROM pg_class WHERE oid='api_keys'::regclass)=$1 AS owner",[role])).rows[0];
  check(authority.read&&!authority.insert&&!authority.update&&!authority.delete&&!authority.owner,'runtime role is read-only and not table owner');
  const runtimeUrl=new URL(adminUrl);runtimeUrl.username=role;runtimeUrl.password='';
  runtime=new pg.Client({connectionString:runtimeUrl.href,connectionTimeoutMillis:3000});
  await runtime.connect();
  await assert.rejects(()=>runtime.query("UPDATE api_keys SET active=true"),e=>e.code==='42501');
  check(true,'direct runtime credential mutation denied');
  await launch(runtimeUrl.href);
  check((await call('GET','/health')).body.mode==='legacy-disabled','health explicitly describes unavailable operational service');
  for(const [method,path] of routes){
    check((await call(method,path)).status===401,'missing credential '+path);
    const good=await call(method,path,a);
    check(good.status===503&&good.body.code==='LEGACY_UNVERIFIED','valid credential still denied execution '+path);
    const other=await call(method,path,b);
    check(other.status===503&&other.body.code==='LEGACY_UNVERIFIED','second owner still denied execution '+path);
  }
  check((await call('POST','/api/scan','short')).status===401,'malformed credential refused');
  const duplicateStatus=await duplicate();
  assert.equal(duplicateStatus,401,'duplicate credential header must reach the authorization boundary');
  check(true,'duplicate credential header refused');
  check((await call('POST','/api/scan',unknown)).status===403,'unknown credential denied');
  check((await call('POST','/api/scan',revoked)).status===403,'revoked credential denied');
  check((await call('POST','/api/scan',a,'{')).status===400,'malformed JSON gets structured error');
  check((await call('POST','/api/scan',a,JSON.stringify({value:'x'.repeat(32769)}))).status===413,'oversized body refused');
  await admin.query("UPDATE api_keys SET active=false WHERE id='owner-a'");
  check((await call('POST','/api/scan',a)).status===403,'revocation takes effect on next request');
  await admin.query(`REVOKE SELECT ON api_keys FROM "${role}"`);
  const unavailable=await call('POST','/api/scan',b);
  check(unavailable.status===503&&unavailable.body.error==='Authentication unavailable','permission failure explicit; no bypass');
  check((await call('GET','/health')).status===200,'process survives authorization store failure');
  await admin.query(`GRANT SELECT ON api_keys TO "${role}"`);
  await admin.query('ALTER TABLE api_keys RENAME TO api_keys_temporarily_unavailable');
  try {
    const missing=await call('POST','/api/scan',b);
    check(missing.status===503&&missing.body.error==='Authentication unavailable','missing table explicit; no crash');
    check((await call('GET','/health')).status===200,'process survives missing schema');
  } finally { await admin.query('ALTER TABLE api_keys_temporarily_unavailable RENAME TO api_keys'); }
  check((await call('POST','/api/scan',b)).body.code==='LEGACY_UNVERIFIED','restored authority store still cannot enable operational API');
  await admin.query('BEGIN');
  try{
    await admin.query('LOCK TABLE api_keys IN ACCESS EXCLUSIVE MODE');
    const start=Date.now();
    const delayed=await call('POST','/api/scan',b);
    check(delayed.status===503&&delayed.body.error==='Authentication unavailable'&&Date.now()-start<8500,'authorization query timeout bounded and denied');
    check((await call('GET','/health')).status===200,'process survives blocked query');
  }finally{await admin.query('ROLLBACK');}
  check((await call('POST','/api/scan',b)).body.code==='LEGACY_UNVERIFIED','authority recovers after lock release without enabling execution');
  await stop();
  // A separate non-listening loopback port gives connection failure without
  // terminating the user's database or touching any external endpoint.
  const p=createServer();await new Promise(resolve=>p.listen(0,'127.0.0.1',resolve));
  const closedPort=p.address().port;await new Promise(resolve=>p.close(resolve));
  const broken=new URL(runtimeUrl.href);broken.port=String(closedPort);
  await launch(broken.href);
  const failure=await call('POST','/api/scan',b);
  check(failure.status===503&&failure.body.error==='Authentication unavailable','connection refusal explicit');
  check((await call('GET','/health')).status===200,'process survives connection refusal');
  console.log(`Verified ${checks} generic checks. No domain execution or authorization claim.`);
}finally{
  await stop();
  if(runtime)await runtime.end();
  if(roleCreated){
    await admin.query(`REVOKE ALL ON api_keys FROM "${role}"`).catch(e=>{console.error('cleanup grant failure');throw e});
    await admin.query(`REVOKE USAGE ON SCHEMA public FROM "${role}"`);
    await admin.query(`DROP ROLE "${role}"`);
  }
  await admin.end();
}
