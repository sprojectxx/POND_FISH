'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {isSameAdminWriteOrigin}=require('../../lib/auth/request-origin');

const env={PONDFISH_INTERNAL_UNIFIED_SERVER_PORT:'3351'};
const host='localhost:3351';
const alias='127.0.0.1:3351';
const base='http://'+host;
const path='/api/v1/admin/sales-controls';
function req(headers={},url=base+path) {
  return new Request(url,{method:'PUT',headers:{host,origin:base,...headers}});
}
test('unified server accepts only exact chosen localhost/127 alias on configured port',()=>{
  assert.equal(isSameAdminWriteOrigin(req(),env),true);
  assert.equal(isSameAdminWriteOrigin(req({host:alias,origin:'http://'+alias,
    'x-forwarded-host':alias,'x-forwarded-proto':'http','x-forwarded-port':'3351'}),env),true);
  // Next builds a localhost canonical URL for both aliases; no arbitrary host discovery.
  assert.equal(isSameAdminWriteOrigin(req({host:alias,origin:'http://'+alias},'http://'+alias+path),env),true);
  assert.equal(isSameAdminWriteOrigin(new Request(base+path,{method:'PUT',headers:{host}}),env),true);
});
test('wrong aliases, invalid URL base, wrong port, scheme and DNS-rebind authority fail closed',()=>{
  for(const fields of [
    {host:alias,origin:base},{host,origin:'http://'+alias},
    {host:'localhost:3000',origin:'http://localhost:3000'},
    {host:'evil.invalid:3351',origin:'http://evil.invalid:3351'},
    {host:'localhost.evil.invalid:3351',origin:'http://localhost.evil.invalid:3351'},
    {host:'127.1:3351',origin:'http://127.1:3351'},
    {host:'localhost.:3351',origin:'http://localhost.:3351'},
    {host:'localhost:3351',origin:'https://localhost:3351'},
    {origin:'null'},{origin:'http://localhost:3351/'},{origin:'http://localhost:3351, https://evil.invalid'},
  ]) assert.equal(isSameAdminWriteOrigin(req(fields),env),false,JSON.stringify(fields));
  assert.equal(isSameAdminWriteOrigin(req({},'http://n'+path),env),false);
  assert.equal(isSameAdminWriteOrigin(req({},'https://localhost:3351'+path),env),false);
  assert.equal(isSameAdminWriteOrigin(req(),{PONDFISH_INTERNAL_UNIFIED_SERVER_PORT:'0'}),false);
});
test('conflicting or combined forwarded authorities cannot authorize a local write',()=>{
  for(const fields of [
    {'x-forwarded-host':'evil.invalid'},{'x-forwarded-host':alias},
    {'x-forwarded-host':host+', '+host},{'x-forwarded-port':'3000'},
    {'x-forwarded-port':'3351,3351'},{'x-forwarded-proto':'https'},
    {'x-forwarded-proto':'http,https'},{forwarded:'host=evil.invalid;proto=http'},
  ]) {
    assert.equal(isSameAdminWriteOrigin(req(fields),env),false,JSON.stringify(fields));
    assert.equal(isSameAdminWriteOrigin(new Request(base+path,{method:'PUT',headers:{host,...fields}}),env),false);
  }
  assert.equal(isSameAdminWriteOrigin(req({'x-forwarded-host':host,'x-forwarded-port':'3351','x-forwarded-proto':'http'}),env),true);
});
test('ordinary Next/Vercel comparison stays anchored to trusted Request URL, not client forwarding hints',()=>{
  const platform='https://admin.example.invalid';
  for(const platformEnv of [{},{VERCEL:'1',PONDFISH_INTERNAL_UNIFIED_SERVER_PORT:'3351'}]) {
    const r=(origin,headers={})=>req({host:'attacker.invalid',origin,...headers},platform+path);
    assert.equal(isSameAdminWriteOrigin(r(platform),platformEnv),true);
    assert.equal(isSameAdminWriteOrigin(r('https://attacker.invalid',{'x-forwarded-host':'attacker.invalid','x-forwarded-proto':'https'}),platformEnv),false);
    assert.equal(isSameAdminWriteOrigin(r(base,{host,'x-forwarded-host':host}),platformEnv),false);
  }
});

