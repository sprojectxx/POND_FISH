'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const {resolve}=require('node:path');
const {createRequire}=require('node:module');
const vm=require('node:vm');
const realAuth=require('../../lib/auth/admin-auth');
const rules=require('../../lib/engines/sales-controls');

// Compile the real route without loading Next server, dotenv, Babel config, or an operational connection.
const path=resolve(__dirname,'../../app/api/v1/admin/sales-controls/route.js');
const compiled=require('next/dist/compiled/babel/core').transformSync(readFileSync(path,'utf8'),{configFile:false,babelrc:false,
 presets:[[require('next/dist/compiled/babel/preset-env'),{targets:{node:'current'},modules:'commonjs'}]]}).code;
function route(auth=realAuth) {
  const calls=[];
  const runner={query:async()=>({rows:[{id:'fixture',name:'Test fish'}]})};
  const hooks={'admin-auth':auth,pool:{getPool:()=>{calls.push('pool');return runner;},withTransaction:async fn=>{calls.push('tx');return fn(runner);}},
    'store-context':{resolveAuthoritativeBookingStore:async(db,...rest)=>{assert.equal(db,runner);assert.deepEqual(rest,[]);return 'configured-store';}},
    'sales-controls':{...rules,readAdminSalesControls:async(db)=>{assert.equal(db,runner);return {storeId:'configured-store',controls:rules.defaults(),
      scheduling:{supported:true,configured:false,enabled:false,eligibleFishIds:[],hours:null},fish:(await db.query()).rows};},
      saveControls:async(db,id,controls,actor)=>{assert.equal(db,runner);calls.push({id,controls,actor});return {controls:{...controls,version:1},scheduling:{supported:true,configured:Boolean(actor.scheduling),enabled:actor.scheduling?.enabled??false,eligibleFishIds:actor.scheduling?.eligibleFishIds??[],hours:null}};}}};
  const exp={};
  const invoke=new vm.Script('(function(exports,require){'+compiled+'\n})',{filename:path}).runInThisContext();
  const requireLocal=createRequire(path);
  invoke(exp,name=>hooks[name.split('/').at(-1)] || requireLocal(name));
  return {...exp,calls};
}
const url='http://localhost/api/v1/admin/sales-controls';
const asAdmin={authenticateAdminAsync:async()=>({id:'test-admin'})};
const make=(body,headers={})=>new Request(url,{method:'PUT',headers:{'Content-Type':'application/json',...headers},body:JSON.stringify(body)});
test('anonymous GET and PUT fail in actual auth guard before reading or opening sales database',async()=>{
  const api=route();const read=await api.GET(new Request(url));assert.equal(read.status,401);
  assert.equal((await api.PUT(make({controls:rules.defaults(),reason:'fixture'}))).status,401);
  assert.deepEqual(api.calls,[]);
});
test('non-admin session error is propagated without any DB call',async()=>{
  const api=route({authenticateAdminAsync:async()=>{throw Object.assign(new Error('Administrative privileges required.'),{status:403,code:'FORBIDDEN'});}});
  assert.equal((await api.GET(new Request(url))).status,403);assert.equal((await api.PUT(make({}))).status,403);assert.deepEqual(api.calls,[]);
});
test('authorized controls are private, non-cacheable, scoped to server-resolved store',async()=>{
  const api=route(asAdmin);const res=await api.GET(new Request(url+'?storeId=other'));
  assert.match(res.headers.get('Cache-Control'),/private, no-store/);const {data}=await res.json();assert.equal(data.storeId,'configured-store');
  assert.equal(data.controls.recommendationPct,10);assert.deepEqual(data.fish,[{id:'fixture',name:'Test fish'}]);
});
test('cross-origin, non-JSON, malformed or client-scoped writes do not start a transaction',async()=>{
  const api=route(asAdmin),payload={controls:rules.defaults(),reason:'fixture'};
  assert.equal((await api.PUT(make(payload,{origin:'https://other.invalid'}))).status,403);
  assert.equal((await api.PUT(make(payload,{'Content-Type':'text/plain'}))).status,415);
  assert.equal((await api.PUT(make({...payload,storeId:'other'}))).status,400);
  assert.deepEqual(api.calls,[]);
});
test('valid save runs with server-provided actor and the authoritative store inside the transaction',async()=>{
  const api=route(asAdmin),controls=rules.defaults();const res=await api.PUT(make({controls,reason:'Fixture update'},{origin:'http://localhost'}));
  assert.equal(res.status,200);assert.deepEqual(api.calls,['tx',{id:'configured-store',controls,actor:{adminId:'test-admin',reason:'Fixture update',scheduling:undefined,preserveLegacySlots:true,returnPolicy:true}}]);
  assert.equal((await res.json()).data.controls.version,1);
});

test('schedule update is optional, authenticated, and uses the same store transaction and reason',async()=>{
  const api=route(asAdmin),controls=rules.defaults(),scheduling={enabled:false,eligibleFishIds:[]};
  const res=await api.PUT(make({controls,reason:'Explicit scheduling change',scheduling}));
  assert.equal(res.status,200);
  assert.deepEqual(api.calls,['tx',{id:'configured-store',controls,actor:{adminId:'test-admin',reason:'Explicit scheduling change',scheduling,preserveLegacySlots:true,returnPolicy:true}}]);
  assert.equal((await res.json()).data.scheduling.configured,true);
});
