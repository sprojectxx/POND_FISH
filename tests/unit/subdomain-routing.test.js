/**
 * Subdomain Routing & Multi-Portal Isolation Unit Tests
 * Verifies host header rewriting for:
 * - admin.domain.com -> /admin...
 * - worker.domain.com -> /worker...
 * - tv.domain.com -> /tv...
 * - domain.com / www.domain.com -> public portal
 */

const test = require('node:test');
const assert = require('node:assert/strict');

// Dynamically import the ES module middleware
async function getMiddleware() {
  const mod = await import('../../middleware.js');
  return mod.middleware;
}

test('Subdomain Routing Unit Tests', async (t) => {
  const middleware = await getMiddleware();

  await t.test('Loopback staff roots keep their login on the same portal', async () => {
    for (const portal of ['admin', 'worker']) {
      const host = portal + '.localhost:3218';
      const res = await middleware(new Request('http://localhost:3218/', { headers: { host } }));
      const location = new URL(res.headers.get('location'));
      assert.equal(location.host, host);
      assert.equal(location.pathname, '/login');
      assert.match(res.headers.get('x-robots-tag'), /noindex/);
    }
  });

  await t.test('1. admin.domain.com/ redirects unauthenticated admin to /login on subdomain', async () => {
    const req = new Request('https://admin.pondfish.example.com/', {
      headers: { host: 'admin.pondfish.example.com' },
    });
    const res = await middleware(req);
    assert.ok(res, 'Middleware must return a response');
    assert.strictEqual(res.status, 307);
    const location = res.headers.get('location');
    assert.ok(location.includes('/login'), `Expected redirect to /login, got: ${location}`);
  });

  await t.test('2. admin.domain.com/login unauthenticated rewrites internally to /admin/login', async () => {
    const req = new Request('https://admin.pondfish.example.com/login', {
      headers: { host: 'admin.pondfish.example.com' },
    });
    const res = await middleware(req);
    assert.ok(res, 'Middleware must return a response');
    // NextResponse.rewrite returns x-middleware-rewrite header
    const rewriteHeader = res.headers.get('x-middleware-rewrite');
    assert.ok(rewriteHeader && rewriteHeader.includes('/admin/login'), `Expected rewrite to /admin/login, got: ${rewriteHeader}`);
  });

  await t.test('3. worker.domain.com/ redirects unauthenticated worker to /login on subdomain', async () => {
    const req = new Request('https://worker.pondfish.example.com/', {
      headers: { host: 'worker.pondfish.example.com' },
    });
    const res = await middleware(req);
    assert.ok(res, 'Middleware must return a response');
    assert.strictEqual(res.status, 307);
    const location = res.headers.get('location');
    assert.ok(location.includes('/login'), `Expected redirect to /login, got: ${location}`);
  });

  await t.test('4. tv.domain.com/ rewrites internally to /tv', async () => {
    const req = new Request('https://tv.pondfish.example.com/', {
      headers: { host: 'tv.pondfish.example.com' },
    });
    const res = await middleware(req);
    assert.ok(res, 'Middleware must return a response');
    const rewriteHeader = res.headers.get('x-middleware-rewrite');
    assert.ok(rewriteHeader && rewriteHeader.includes('/tv'), `Expected rewrite to /tv, got: ${rewriteHeader}`);
  });

  await t.test('5. main domain (pondfish.example.com/) passes through to public portal', async () => {
    const req = new Request('https://pondfish.example.com/', {
      headers: { host: 'pondfish.example.com' },
    });
    const res = await middleware(req);
    assert.ok(res, 'Middleware must return a response');
    assert.strictEqual(res.headers.get('x-middleware-rewrite'), null, 'Public domain must not be rewritten');
  });

  await t.test('6. API routes on admin subdomain pass through without being prefixed with /admin', async () => {
    const req = new Request('https://admin.pondfish.example.com/api/v1/admin/auth/login', {
      method: 'POST',
      headers: { host: 'admin.pondfish.example.com' },
    });
    const res = await middleware(req);
    assert.ok(res, 'Middleware must return a response');
    assert.strictEqual(res.status, 200, 'Public login API must return 200 pass-through');
  });

  await t.test('7. Vercel-generated URL pond-fish-admin.vercel.app/ redirects unauthenticated admin to /login', async () => {
    const req = new Request('https://pond-fish-admin.vercel.app/', {
      headers: { host: 'pond-fish-admin.vercel.app' },
    });
    const res = await middleware(req);
    assert.ok(res, 'Middleware must return a response');
    assert.strictEqual(res.status, 307);
    const location = res.headers.get('location');
    assert.ok(location.includes('/login'), `Expected redirect to /login, got: ${location}`);
  });

  await t.test('8. Vercel-generated URL pond-fish-tv.vercel.app/ rewrites internally to /tv', async () => {
    const req = new Request('https://pond-fish-tv.vercel.app/', {
      headers: { host: 'pond-fish-tv.vercel.app' },
    });
    const res = await middleware(req);
    assert.ok(res, 'Middleware must return a response');
    const rewriteHeader = res.headers.get('x-middleware-rewrite');
    assert.ok(rewriteHeader && rewriteHeader.includes('/tv'), `Expected rewrite to /tv, got: ${rewriteHeader}`);
  });

  await t.test('9. Vercel-generated URL pond-fish-worker.vercel.app/ redirects unauthenticated worker to /login', async () => {
    const req = new Request('https://pond-fish-worker.vercel.app/', {
      headers: { host: 'pond-fish-worker.vercel.app' },
    });
    const res = await middleware(req);
    assert.ok(res, 'Middleware must return a response');
    assert.strictEqual(res.status, 307);
    const location = res.headers.get('location');
    assert.ok(location.includes('/login'), `Expected redirect to /login, got: ${location}`);
  });
  await t.test('10. Production custom domain pondfish.in/ passes through to public portal', async () => {
    const req = new Request('https://pondfish.in/', {
      headers: { host: 'pondfish.in' },
    });
    const res = await middleware(req);
    assert.ok(res, 'Middleware must return a response');
    assert.strictEqual(res.headers.get('x-middleware-rewrite'), null, 'Apex domain must not be rewritten');
  });

  await t.test('11. Production custom domain admin.pondfish.in/ redirects unauthenticated admin to /login', async () => {
    const req = new Request('https://admin.pondfish.in/', {
      headers: { host: 'admin.pondfish.in' },
    });
    const res = await middleware(req);
    assert.ok(res, 'Middleware must return a response');
    assert.strictEqual(res.status, 307);
    const location = res.headers.get('location');
    assert.ok(location.includes('/login'), `Expected redirect to /login, got: ${location}`);
  });

  await t.test('12. Production custom domain worker.pondfish.in/ redirects unauthenticated worker to /login', async () => {
    const req = new Request('https://worker.pondfish.in/', {
      headers: { host: 'worker.pondfish.in' },
    });
    const res = await middleware(req);
    assert.ok(res, 'Middleware must return a response');
    assert.strictEqual(res.status, 307);
    const location = res.headers.get('location');
    assert.ok(location.includes('/login'), `Expected redirect to /login, got: ${location}`);
  });

  await t.test('13. Production custom domain tv.pondfish.in/ rewrites internally to /tv', async () => {
    const req = new Request('https://tv.pondfish.in/', {
      headers: { host: 'tv.pondfish.in' },
    });
    const res = await middleware(req);
    assert.ok(res, 'Middleware must return a response');
    const rewriteHeader = res.headers.get('x-middleware-rewrite');
    assert.ok(rewriteHeader && rewriteHeader.includes('/tv'), `Expected rewrite to /tv, got: ${rewriteHeader}`);
  });

  await t.test('14. Production custom domain www.pondfish.in/ passes through to public portal', async () => {
    const req = new Request('https://www.pondfish.in/', {
      headers: { host: 'www.pondfish.in' },
    });
    const res = await middleware(req);
    assert.ok(res, 'Middleware must return a response');
    assert.strictEqual(res.headers.get('x-middleware-rewrite'), null, 'www domain must not be rewritten');
  });

  await t.test('15. Stealth Isolation: pondfish.in/admin returns 404 rewrite to /_not-found', async () => {
    const req = new Request('https://pondfish.in/admin', {
      headers: { host: 'pondfish.in' },
    });
    const res = await middleware(req);
    assert.ok(res, 'Middleware must return a response');
    const rewriteHeader = res.headers.get('x-middleware-rewrite');
    assert.ok(rewriteHeader && rewriteHeader.includes('/_not-found'), `Expected rewrite to /_not-found, got: ${rewriteHeader}`);
  });

  await t.test('16. Stealth Isolation: pondfish.in/admin/login returns 404 rewrite to /_not-found', async () => {
    const req = new Request('https://pondfish.in/admin/login', {
      headers: { host: 'pondfish.in' },
    });
    const res = await middleware(req);
    assert.ok(res, 'Middleware must return a response');
    const rewriteHeader = res.headers.get('x-middleware-rewrite');
    assert.ok(rewriteHeader && rewriteHeader.includes('/_not-found'), `Expected rewrite to /_not-found, got: ${rewriteHeader}`);
  });

  await t.test('17. Stealth Isolation: pondfish.in/worker returns 404 rewrite to /_not-found', async () => {
    const req = new Request('https://pondfish.in/worker', {
      headers: { host: 'pondfish.in' },
    });
    const res = await middleware(req);
    assert.ok(res, 'Middleware must return a response');
    const rewriteHeader = res.headers.get('x-middleware-rewrite');
    assert.ok(rewriteHeader && rewriteHeader.includes('/_not-found'), `Expected rewrite to /_not-found, got: ${rewriteHeader}`);
  });

  await t.test('18. Stealth Isolation: pondfish.in/tv returns 404 rewrite to /_not-found', async () => {
    const req = new Request('https://pondfish.in/tv', {
      headers: { host: 'pondfish.in' },
    });
    const res = await middleware(req);
    assert.ok(res, 'Middleware must return a response');
    const rewriteHeader = res.headers.get('x-middleware-rewrite');
    assert.ok(rewriteHeader && rewriteHeader.includes('/_not-found'), `Expected rewrite to /_not-found, got: ${rewriteHeader}`);
  });

  await t.test('19. admin.pondfish.in/login?expired=true clears stale cookie and rewrites to /admin/login without looping', async () => {
    const req = new Request('https://admin.pondfish.in/login?expired=true', {
      headers: {
        host: 'admin.pondfish.in',
        cookie: 'admin_session=some-stale-jwt-token',
      },
    });
    const res = await middleware(req);
    assert.ok(res, 'Middleware must return a response');
    const rewriteHeader = res.headers.get('x-middleware-rewrite');
    assert.ok(rewriteHeader && rewriteHeader.includes('/admin/login'), `Expected rewrite to /admin/login, got: ${rewriteHeader}`);
    const setCookie = res.headers.get('set-cookie');
    assert.ok(setCookie && setCookie.includes('admin_session=;'), `Expected admin_session cookie to be cleared, got: ${setCookie}`);
  });

  await t.test('20. worker.pondfish.in/login?expired=true clears stale cookie and rewrites to /worker/login without looping', async () => {
    const req = new Request('https://worker.pondfish.in/login?expired=true', {
      headers: {
        host: 'worker.pondfish.in',
        cookie: 'worker_session=some-stale-jwt-token',
      },
    });
    const res = await middleware(req);
    assert.ok(res, 'Middleware must return a response');
    const rewriteHeader = res.headers.get('x-middleware-rewrite');
    assert.ok(rewriteHeader && rewriteHeader.includes('/worker/login'), `Expected rewrite to /worker/login, got: ${rewriteHeader}`);
    const setCookie = res.headers.get('set-cookie');
    assert.ok(setCookie && setCookie.includes('worker_session=;'), `Expected worker_session cookie to be cleared, got: ${setCookie}`);
  });
});

test('staff login, redirects, aliases and API remain noindex while storefront remains indexable', async () => {
  const middleware = await getMiddleware();

  for (const [host, path] of [['admin.pondfish.in','/login'],['worker.pondfish.in','/'],
    ['pond-fish-worker.example.com','/login'],['preview-admin.example.com','/dashboard'],
    ['preview.example.com','/admin/login'],['pondfish.in','/worker/login'],['worker.pondfish.in','/api/v1/worker/auth/login']]) {
    const res = await middleware(new Request('https://' + host + path, { headers: { host } }));
    assert.match(res.headers.get('x-robots-tag'), /noindex/);
  }
  const res = await middleware(new Request('https://pondfish.in/', { headers: { host: 'pondfish.in' } }));
  assert.equal(res.headers.get('x-robots-tag'), null);
});
