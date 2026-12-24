// Network-free regressions for per-request authorization and pending GET sharing.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');
const { NextResponse } = require('next/server');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const { createRequire } = require('node:module');

process.env.JWT_SECRET = 'isolated-admin-request-fixture-secret-2026';
process.env.NODE_ENV = 'test';
const db = require('../../lib/db/pool');
const repo = require('../../lib/db/repositories/adminRepository');
const rbac = require('../../lib/engines/rbac');
const { createAdminReadFlight } = require('../../lib/admin-read-flight');

const routeFile = path.resolve(__dirname, '../../app/api/v1/admin/auth/me/route.js');
const route = { exports: {} };
const code = readFileSync(routeFile, 'utf8')
  .replace("import { NextResponse } from 'next/server';", '')
  .replace("export const dynamic = 'force-dynamic';", '')
  .replace('export async function GET', 'exports.GET = async function GET');
new Function('require', 'exports', 'NextResponse', code)(createRequire(routeFile), route.exports, NextResponse);

test('fresh grouped auth and summary/profile contracts', async t => {
  const originalQuery = db.query;
  const originalAdmin = repo.findAdminById;
  const id = 'fixture-a';
  let admin, registry, calls, failure;
  const issue = (fields = {}) => jwt.sign({
    adminId: id, role: 'ADMIN', is_super_admin: true, sessionId: 'fixture-session', ...fields,
  }, process.env.JWT_SECRET, { expiresIn: '1h' });
  const request = (token, summary = true) => new Request(
    'http://localhost:3000/api/v1/admin/auth/me' + (summary ? '?summary=1' : ''),
    { headers: { authorization: 'Bearer ' + token } },
  );
  function reset() {
    admin = { id, name: 'Fixture A', email: 'fixture-a@example.invalid', is_super_admin: false,
      created_at: new Date('2020-01-01T00:00Z'), updated_at: new Date(Date.now() - 3600000), active: true };
    registry = { 'fixture-session': { adminId: id, expiresAt: Date.now() + 3600000 } };
    calls = [];
    failure = null;
  }
  reset();
  db.query = async (sql, args) => {
    if (sql.includes('AS registry_value')) {
      calls.push('snapshot');
      assert.deepEqual(args, ['admin_active_sessions', id]);
      assert.ok(!sql.includes('password_hash'));
      if (failure === 'connection') throw Object.assign(Error('fixture db unavailable'), { code: '53300' });
      if (failure === 'account-query') throw Error('fixture private SQL');
      return { rows: [{ registry_value: typeof registry === 'string' ? registry : JSON.stringify(registry),
        ...(admin.active ? admin : { id: null }) }] };
    }
    if (sql.includes('FROM audit_logs')) {
      calls.push('audit');
      if (failure === 'audit') throw Error('fixture audit unavailable');
      return { rows: [{ id: 'fixture-audit', action: 'ADMIN_LOGIN_SUCCESS' }] };
    }
    if (sql.includes('FROM settings WHERE key = $1')) {
      calls.push('registry-diagnostic');
      return { rows: [{ value: JSON.stringify(registry) }] };
    }
    throw Error('unmocked database query');
  };
  repo.findAdminById = async () => { throw Error('Duplicate admin lookup forbidden for verified session'); };
  try {
    await t.test('summary has one fresh SQL call and only safe identity; full profile has two and existing audit data', async () => {
      reset();
      const token = issue();
      const summary = await route.exports.GET(request(token));
      assert.equal(summary.status, 200);
      assert.equal(summary.headers.get('cache-control'), 'private, no-store');
      const body = await summary.json();
      assert.deepEqual(body.admin, { id, name: admin.name, email: admin.email,
        role:'ADMIN',is_super_admin:false,status:'ACTIVE',createdAt:admin.created_at.toISOString(),updatedAt:admin.updated_at.toISOString() });
      assert.deepEqual(calls, ['snapshot']);
      assert.ok(!JSON.stringify(body).includes(token));
      assert.ok(!JSON.stringify(body).includes('registry_value'));
      calls = [];
      const full = await route.exports.GET(request(token, false));
      assert.equal(full.status,200);
      assert.deepEqual((await full.json()).admin.securityFootprint, [{ id:'fixture-audit',action:'ADMIN_LOGIN_SUCCESS' }]);
      assert.deepEqual(calls,['snapshot','audit']);
      calls=[];failure='audit';
      const fallback=await route.exports.GET(request(token,false));
      assert.equal(fallback.status,200);
      assert.deepEqual((await fallback.json()).admin.securityFootprint,[]);
      assert.deepEqual(calls,['snapshot','audit']);
    });

    await t.test('revocation, expiry, inactive account and credential change are fresh each request', async () => {
      for (const mutate of [
        () => { registry = {}; },
        () => { registry['fixture-session'].expiresAt = Date.now()-1; },
        () => { registry['fixture-session'].adminId = 'different-admin'; },
        () => { admin.active=false; },
        () => { admin.updated_at=new Date(Date.now()+60000); },
      ]) {
        reset();const token=issue();
        assert.equal((await route.exports.GET(request(token))).status,200);
        mutate();
        const revoked=await route.exports.GET(request(token));
        assert.equal(revoked.status,401);
        assert.ok(revoked.headers.get('set-cookie').includes('admin_session='));
        assert.deepEqual(calls,['snapshot','snapshot']);
      }
    });

    await t.test('JWT/role validation happens before DB; broken registry and account query fail closed', async () => {
      reset();
      const forged=jwt.sign({adminId:id,role:'ADMIN',sessionId:'fixture-session'},'different-fixture-key');
      assert.equal((await route.exports.GET(request(forged))).status,401);
      assert.deepEqual(calls,[]);
      const wrongRole=issue({role:'WORKER',is_super_admin:false});
      assert.equal((await route.exports.GET(request(wrongRole))).status,403);
      assert.deepEqual(calls,[]);
      registry='{broken';
      assert.equal((await route.exports.GET(request(issue()))).status,500);
      reset();failure='connection';
      const unavailable=await route.exports.GET(request(issue()));
      assert.equal(unavailable.status,503);
      assert.equal((await unavailable.json()).error.code,'SESSION_REGISTRY_UNAVAILABLE');
      reset();failure='account-query';
      const failed=await route.exports.GET(request(issue()));
      assert.equal(failed.status,500);
      assert.deepEqual(calls,['snapshot','registry-diagnostic']);
      assert.ok(!JSON.stringify(await failed.json()).includes('fixture private SQL'));
    });

    await t.test('legacy signed token compatibility still reads the active account', async () => {
      reset();
      repo.findAdminById=async seen=>{assert.equal(seen,id);calls.push('legacy-account');return admin};
      const {sessionId,...claims}={adminId:id,role:'ADMIN',sessionId:'unused'};
      const token=jwt.sign(claims,process.env.JWT_SECRET,{expiresIn:'1h'});
      const res=await route.exports.GET(request(token));
      assert.equal(res.status,200);
      assert.deepEqual(calls,['legacy-account']);
    });
  } finally {
    db.query=originalQuery;
    repo.findAdminById=originalAdmin;
  }
});

test('pending read sharing is scoped to one instance and one exact URL, never cached after settling', async () => {
  const calls=[];
  const fetcher = (url, options) => new Promise((resolve, reject) => {
    calls.push({url, options, resolve, reject});
    options.signal.addEventListener('abort',()=>reject(new Error('aborted')), {once:true});
  });
  const a=createAdminReadFlight(fetcher),b=createAdminReadFlight(fetcher);
  const url='/api/v1/admin/dashboard?period=today';
  const first=a.read(url), duplicate=a.read(url);
  assert.strictEqual(first,duplicate);
  const otherPeriod=a.read('/api/v1/admin/dashboard?period=yesterday');
  const otherComponent=b.read(url);
  await Promise.resolve();
  assert.equal(calls.length,3);
  assert.ok(calls.every(c=>c.options.credentials==='same-origin'&&c.options.cache==='no-store'));
  for(const c of calls)c.resolve({status:200,ok:true,json:async()=>({value:c.url})});
  assert.deepEqual(await first,{status:200,ok:true,body:{value:url}});
  await Promise.all([otherPeriod,otherComponent]);
  const fresh=a.read(url);await Promise.resolve();
  assert.equal(calls.length,4, 'settled read must not be reused');
  const rejected=assert.rejects(fresh,/aborted/);
  a.reset();
  const afterReset=a.read(url);await Promise.resolve();
  await rejected;
  assert.equal(calls.length,5);
  assert.strictEqual(a.read(url),afterReset,'old rejection must not evict newer read');
  calls[4].resolve({status:401,ok:false,json:async()=>({error:'fixture'})});
  assert.equal((await afterReset).status,401);
  const next=a.read(url);await Promise.resolve();
  assert.equal(calls.length,6);
  calls[5].resolve({status:200,ok:true,json:async()=>({value:'fresh'})});
  assert.deepEqual((await next).body,{value:'fresh'});
});
