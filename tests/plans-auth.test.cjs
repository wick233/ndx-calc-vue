const { test } = require('node:test');
const assert = require('node:assert/strict');
const { DatabaseSync } = require('node:sqlite');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');

const origin = 'https://plans.example.com';
const base = '/api/plans';
const callback = `${base}/callback`;
const now = Date.parse('2026-12-02T00:00:00Z');
const req = (path, options) => new Request(origin + path, options);
const cookie = (response, prefix) => response.headers.getSetCookie().find(value => value.startsWith(prefix + '='))?.split(';')[0];

async function setup() {
  const { handlePlans } = await import('../server/plans-api.js');
  const sqlite = new DatabaseSync(':memory:');
  for (const file of ['0001_plans.sql', '0002_plans_sessions.sql']) {
    sqlite.exec(readFileSync(join(__dirname, '../migrations', file), 'utf8'));
  }
  const env = {
    PLANS_ORIGIN: origin, GITHUB_CLIENT_ID: 'test-client', GITHUB_CLIENT_SECRET: 'test-secret', GITHUB_ALLOWED_USER_ID: '42',
    PLANS_DB: { prepare(sql) { return { bind(...args) {
      const stmt = sqlite.prepare(sql);
      return { first: async () => stmt.get(...args), all: async () => ({ results: stmt.all(...args) }), run: async () => stmt.run(...args) };
    } }; } },
  };
  const run = (request, opts = {}, config = env) => handlePlans(request, config, { now: () => now, ...opts });
  return { env, run };
}

async function start(run) {
  const response = await run(req(`${base}/login?next=https://elsewhere.example`));
  assert.equal(response.status, 303);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  const url = new URL(response.headers.get('location'));
  assert.equal(url.origin + url.pathname, 'https://github.com/login/oauth/authorize');
  assert.equal(url.searchParams.get('redirect_uri'), origin + callback);
  assert.equal(url.searchParams.get('code_challenge_method'), 'S256');
  assert.equal(url.searchParams.get('scope'), '');
  assert.match(response.headers.get('set-cookie'), /Path=\/; HttpOnly; Secure; SameSite=Lax; Max-Age=600/);
  return { verifierCookie: cookie(response, '__Host-plans-oauth'), state: url.searchParams.get('state'), challenge: url.searchParams.get('code_challenge') };
}

function github(challenge, id = 42) {
  const calls = [];
  const fetcher = async (url, options) => {
    calls.push(String(url));
    assert.equal(options.redirect, 'manual');
    if (String(url) === 'https://github.com/login/oauth/access_token') {
      assert.equal(options.method, 'POST');
      const params = new URLSearchParams(options.body);
      assert.equal(params.get('client_secret'), 'test-secret');
      assert.equal(params.get('redirect_uri'), origin + callback);
      assert.equal(params.get('code'), 'code');
      const { createHash } = require('node:crypto');
      assert.equal(createHash('sha256').update(params.get('code_verifier')).digest('base64url'), challenge);
      return Response.json({ access_token: 'provider-token' });
    }
    assert.equal(String(url), 'https://api.github.com/user');
    assert.equal(options.headers.Authorization, 'Bearer provider-token');
    return Response.json({ id, login: 'not-used-for-authorization' });
  };
  return { calls, fetcher };
}

const result = (run, state, verifierCookie, fetcher) => run(req(`${callback}?code=code&state=${encodeURIComponent(state)}`, {
  headers: verifierCookie ? { Cookie: verifierCookie } : {},
}), { fetcher });

test('OAuth authenticates the allowlisted numeric ID, uses D1 sessions and revokes on logout', async () => {
  const { run } = await setup();
  const unauthorized = await run(req(base));
  assert.equal(unauthorized.status, 401);
  assert.equal((await unauthorized.json()).loginUrl, `${base}/login`);
  const { state, verifierCookie, challenge } = await start(run);
  const { calls, fetcher } = github(challenge);
  const response = await result(run, state, verifierCookie, fetcher);
  assert.equal(response.status, 303);
  assert.equal(response.headers.get('location'), '/plans');
  assert.equal(response.headers.get('referrer-policy'), 'no-referrer');
  assert.equal(calls.length, 2);
  const session = cookie(response, '__Host-plans-session');
  assert.ok(session);
  assert.match(response.headers.getSetCookie().find(value => value.startsWith(session)), /HttpOnly; Secure; SameSite=Lax; Max-Age=604800/);
  assert.doesNotMatch(response.headers.get('set-cookie'), /provider-token/);
  const headers = { Cookie: session };
  assert.equal((await run(req(base, { headers }))).status, 200);
  assert.equal((await run(req(base, { headers }), { now: () => now + 604800000 })).status, 401);
  assert.equal((await run(req(`${base}/logout`, { method: 'POST', headers }))).status, 403);
  const loggedOut = await run(req(`${base}/logout`, { method: 'POST', headers: { ...headers, Origin: origin } }));
  assert.equal(loggedOut.status, 200);
  assert.match(loggedOut.headers.get('set-cookie'), /Max-Age=0/);
  assert.equal((await run(req(base, { headers }))).status, 401);
});

test('OAuth fails closed for wrong state, wrong host, unknown user or provider redirects', async () => {
  const { env, run } = await setup();
  assert.equal((await run(req(base), {}, { ...env, GITHUB_CLIENT_SECRET: '' })).status, 503);
  const { state, verifierCookie, challenge } = await start(run);
  const { calls, fetcher } = github(challenge, 43);
  const wrongHost = new Request('https://preview.example.com' + `${base}/login`);
  assert.equal((await run(wrongHost)).status, 403);
  for (const [s, c] of [['wrong', verifierCookie], [state, undefined]]) {
    const denied = await result(run, s, c, fetcher);
    assert.equal(denied.headers.get('location'), '/plans?login=failed');
    assert.equal(cookie(denied, '__Host-plans-session'), undefined);
  }
  assert.deepEqual(calls, []);
  const denied = await result(run, state, verifierCookie, fetcher);
  assert.equal(denied.headers.get('location'), '/plans?login=denied');
  assert.equal(cookie(denied, '__Host-plans-session'), undefined);
  const redirect = await result(run, state, verifierCookie, async () => Response.redirect('https://other.example', 302));
  assert.equal(redirect.headers.get('location'), '/plans?login=failed');
});
