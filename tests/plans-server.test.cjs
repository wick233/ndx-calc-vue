const { test } = require('node:test');
const assert = require('node:assert/strict');
const { DatabaseSync } = require('node:sqlite');
const { readFileSync } = require('node:fs');
const { resolve } = require('node:path');

function db(withPriceMigration = true, withWatchlistMigration = true) {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(readFileSync(resolve(__dirname, '../migrations/0001_plans.sql'), 'utf8'));
  sqlite.exec(readFileSync(resolve(__dirname, '../migrations/0003_plan_executions.sql'), 'utf8'));
  if (withPriceMigration) {
    sqlite.exec(readFileSync(resolve(__dirname, '../migrations/0004_execution_price.sql'), 'utf8'));
  }
  if (withWatchlistMigration) {
    sqlite.exec(readFileSync(resolve(__dirname, '../migrations/0005_watchlist.sql'), 'utf8'));
  }
  return { prepare(sql) { return { bind(...args) {
    const stmt = sqlite.prepare(sql);
    return { first: async () => stmt.get(...args), all: async () => ({results: stmt.all(...args)}), run: async () => ({meta: { changes: stmt.run(...args).changes }}) };
  } }; } };
}
const now = Date.parse('2026-12-02T00:00:00Z');
const env = { PLANS_ORIGIN: 'https://plans.example.com', GITHUB_CLIENT_ID: 'test-client', GITHUB_CLIENT_SECRET: 'test-secret', GITHUB_ALLOWED_USER_ID: '42', BARK_DEVICE_KEY: 'fixture-only' };
const plan = { symbol: 'QQQ', amount: 100, currency: 'USD', day: 3, time: '09:00', frequency: 'monthly' };
function request(path, method = 'GET', body, origin = env.PLANS_ORIGIN) {
  return new Request(`${env.PLANS_ORIGIN}${path}`, { method, headers: { Origin: origin, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
}

test('API verifies auth and origin, validates inputs, persists and pauses plans', async () => {
  const { handlePlans } = await import('../server/plans-api.js');
  const config = { ...env, PLANS_DB: db() };
  const deps = { authenticate: async () => true, now: () => now };
  assert.equal((await handlePlans(request('/api/plans'), config)).status, 401);
  assert.equal((await handlePlans(request('/api/plans', 'POST', plan, 'https://other.example'), config, deps)).status, 403);
  assert.equal((await handlePlans(request('/api/plans', 'POST', { ...plan, amount: -1 }), config, deps)).status, 400);
  const made = await handlePlans(request('/api/plans', 'POST', plan), config, deps);
  assert.equal(made.status, 201);
  const { plan: madePlan } = await made.json();
  assert.equal(madePlan.nextAt, Date.parse('2026-12-03T01:00:00Z'));
  const list = await handlePlans(request('/api/plans'), config, deps);
  assert.equal(list.headers.get('cache-control'), 'no-store');
  assert.deepEqual((await list.json()).plans, [madePlan]);
  const paused = await handlePlans(request(`/api/plans/${madePlan.id}`, 'PUT', { ...plan, active: false }), config, deps);
  assert.equal((await paused.json()).plan.nextAt, null);
});

test('deleting a plan requires a session and same origin, and removes it from future reminders', async () => {
  const { handlePlans } = await import('../server/plans-api.js');
  const { sendDuePlans } = await import('../server/plans-cron.js');
  const config = { ...env, PLANS_DB: db() };
  const deps = { authenticate: async () => true, now: () => now };
  const { plan: target } = await (await handlePlans(request('/api/plans', 'POST', plan), config, deps)).json();
  const { plan: other } = await (await handlePlans(request('/api/plans', 'POST', { ...plan, symbol: 'SPY', day: 4 }), config, deps)).json();
  const path = `/api/plans/${target.id}`;
  assert.equal((await handlePlans(request(path, 'DELETE'), config)).status, 401);
  assert.equal((await handlePlans(request(path, 'DELETE', undefined, 'https://other.example'), config, deps)).status, 403);
  const deleted = await handlePlans(request(path, 'DELETE'), config, deps);
  assert.equal(deleted.status, 200);
  assert.deepEqual(await deleted.json(), { ok: true });
  assert.equal((await handlePlans(request(path, 'DELETE'), config, deps)).status, 404);
  const { plans } = await (await handlePlans(request('/api/plans'), config, deps)).json();
  assert.deepEqual(plans, [other]);
  const sent = [];
  await sendDuePlans(config, other.nextAt, async (_env, payload) => { sent.push(payload.id); });
  assert.deepEqual(sent, [`${other.id}-${other.nextAt}`]);
});

test('Cron claims atomically, retries rejected pushes, and advances only on success', async () => {
  const { handlePlans } = await import('../server/plans-api.js');
  const { sendDuePlans } = await import('../server/plans-cron.js');
  const cfg = { ...env, PLANS_DB: db() };
  const deps = { authenticate: async () => true, now: () => now };
  const { plan: p } = await (await handlePlans(request('/api/plans', 'POST', plan), cfg, deps)).json();
  let attempts = 0;
  const fail = async () => { attempts++; throw Error('private'); };
  await sendDuePlans(cfg, p.nextAt, fail);
  await sendDuePlans(cfg, p.nextAt + 60_000, fail);
  assert.equal(attempts, 1);
  const sent = [];
  const deliver = async (_env, payload) => { sent.push(payload); };
  const t = p.nextAt + 20 * 60_000;
  await Promise.all([sendDuePlans(cfg, t, deliver), sendDuePlans(cfg, t, deliver)]);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].id, `${p.id}-${p.nextAt}`);
  const { plans } = await (await handlePlans(request('/api/plans'), cfg, deps)).json();
  assert.ok(plans[0].nextAt > t);
});

test('Bark payload keeps key out of URL; response must confirm acceptance', async () => {
  const { sendBark } = await import('../server/bark.js');
  const msg = { title: '测试', body: '提醒' };
  await sendBark(env, msg, async (url, options) => {
    assert.equal(String(url), 'https://api.day.app/push');
    assert.equal(options.redirect, 'manual');
    assert.equal(JSON.parse(options.body).device_key, env.BARK_DEVICE_KEY);
    return Response.json({ code: 200 });
  });
  await assert.rejects(sendBark(env, msg, async () => Response.json({ code: 400 })), /Bark/);
  await assert.rejects(sendBark(env, msg, async () => Response.redirect('https://other.example/push', 307)), /Bark/);
});

test('Plan check-ins record executions and can be deleted; Webhook sends text payload', async () => {
  const { handlePlans } = await import('../server/plans-api.js');
  const { sendWebhook } = await import('../server/notify.js');
  const cfg = { ...env, PLANS_DB: db(), WEBHOOK_URL: 'https://hook.example.com/notify' };
  const deps = { authenticate: async () => true, now: () => now };
  const { plan: p } = await (await handlePlans(request('/api/plans', 'POST', plan), cfg, deps)).json();
  const checkinRes = await handlePlans(
    request(`/api/plans/${p.id}/checkins`, 'POST', { amount: 250, note: '加仓' }),
    cfg,
    deps,
  );
  assert.equal(checkinRes.status, 201);
  const { execution } = await checkinRes.json();
  assert.equal(execution.amount, 250);
  assert.equal(execution.note, '加仓');
  const listRes = await (await handlePlans(request('/api/plans'), cfg, deps)).json();
  assert.equal(listRes.executions.length, 1);
  assert.equal(listRes.webhookConfigured, true);
  const delRes = await handlePlans(request(`/api/plans/checkins/${execution.id}`, 'DELETE'), cfg, deps);
  assert.equal(delRes.status, 200);
  const afterDel = await (await handlePlans(request('/api/plans'), cfg, deps)).json();
  assert.equal(afterDel.executions.length, 0);

  await sendWebhook(cfg, { title: '定投提醒', body: 'QQQ · USD 100' }, async (url, options) => {
    assert.equal(String(url), 'https://hook.example.com/notify');
    const body = JSON.parse(options.body);
    assert.equal(body.msg_type, 'text');
    assert.match(body.content.text, /QQQ/);
    return new Response('ok', { status: 200 });
  });
});

test('Priced check-ins compute weighted average cost, paginate, and support daily plans', async () => {
  const { handlePlans } = await import('../server/plans-api.js');
  const cfg = { ...env, PLANS_DB: db() };
  let tick = now;
  const deps = { authenticate: async () => true, now: () => (tick += 1000) };
  const dailyRes = await handlePlans(
    request('/api/plans', 'POST', { symbol: 'NVDA', amount: 100, currency: 'USD', frequency: 'daily', day: 1, time: '09:00' }),
    cfg,
    deps,
  );
  assert.equal(dailyRes.status, 201);
  const { plan: p } = await dailyRes.json();
  assert.equal(p.frequency, 'daily');

  const badPrice = await handlePlans(request(`/api/plans/${p.id}/checkins`, 'POST', { amount: 100, unitPrice: -5 }), cfg, deps);
  assert.equal(badPrice.status, 400);

  // Buy $100 at $100 (1 share), then $300 at $150 (2 shares) => total $400, 3 shares, avgCost = 133.333333
  const c1 = await (await handlePlans(request(`/api/plans/${p.id}/checkins`, 'POST', { amount: 100, unitPrice: 100 }), cfg, deps)).json();
  assert.equal(c1.execution.shares, 1);
  const c2 = await (await handlePlans(request(`/api/plans/${p.id}/checkins`, 'POST', { amount: 300, unitPrice: 150, note: '加仓' }), cfg, deps)).json();
  assert.equal(c2.execution.shares, 2);
  assert.equal(c2.executionSummary.length, 1);
  assert.equal(c2.executionSummary[0].count, 2);
  assert.equal(c2.executionSummary[0].totalAmount, 400);
  assert.equal(c2.executionSummary[0].totalShares, 3);
  assert.equal(c2.executionSummary[0].avgCost, 133.333333);

  const page1 = await (await handlePlans(request(`/api/plans/checkins?planId=${p.id}&limit=1&offset=0`), cfg, deps)).json();
  assert.equal(page1.executions.length, 1);
  assert.equal(page1.hasMore, true);
  assert.equal(page1.executions[0].amount, 300);

  const page2 = await (await handlePlans(request(`/api/plans/checkins?planId=${p.id}&limit=1&offset=1`), cfg, deps)).json();
  assert.equal(page2.executions.length, 1);
  assert.equal(page2.hasMore, false);
  assert.equal(page2.executions[0].amount, 100);
});

test('Check-ins remain backwards-compatible before 0004 price migration is applied', async () => {
  const { handlePlans } = await import('../server/plans-api.js');
  const cfg = { ...env, PLANS_DB: db(false) };
  const deps = { authenticate: async () => true, now: () => now };
  const { plan: p } = await (await handlePlans(request('/api/plans', 'POST', plan), cfg, deps)).json();
  const res = await handlePlans(request(`/api/plans/${p.id}/checkins`, 'POST', { amount: 120, note: '旧库' }), cfg, deps);
  assert.equal(res.status, 201);
  const body = await res.json();
  assert.equal(body.execution.unitPrice, null);
  assert.equal(body.executionSummary[0].totalAmount, 120);
});

test('Top100 watchlist syncs via authenticated D1 API and degrades gracefully when unmigrated', async () => {
  const { handlePlans } = await import('../server/plans-api.js');
  const cfg = { ...env, PLANS_DB: db() };
  const deps = { authenticate: async () => true, now: () => now };
  assert.equal((await handlePlans(request('/api/plans/watchlist'), cfg)).status, 401);
  assert.equal((await handlePlans(request('/api/plans/watchlist', 'PUT', { symbols: ['AAPL'] }, 'https://other.example'), cfg, deps)).status, 403);
  assert.equal((await handlePlans(request('/api/plans/watchlist', 'PUT', { symbols: ['bad symbol!'] }), cfg, deps)).status, 400);

  const putRes = await handlePlans(request('/api/plans/watchlist', 'PUT', { symbols: ['aapl', 'NVDA', 'AAPL'] }), cfg, deps);
  assert.equal(putRes.status, 200);
  assert.deepEqual((await putRes.json()).symbols, ['AAPL', 'NVDA']);

  const getRes = await handlePlans(request('/api/plans/watchlist'), cfg, deps);
  assert.equal(getRes.status, 200);
  assert.deepEqual(await getRes.json(), { symbols: ['AAPL', 'NVDA'], migrated: true });

  const unmigratedCfg = { ...env, PLANS_DB: db(true, false) };
  const unmigratedGet = await handlePlans(request('/api/plans/watchlist'), unmigratedCfg, deps);
  assert.equal(unmigratedGet.status, 200);
  assert.deepEqual(await unmigratedGet.json(), { symbols: [], migrated: false });
  assert.equal((await handlePlans(request('/api/plans/watchlist', 'PUT', { symbols: ['AAPL'] }), unmigratedCfg, deps)).status, 503);
});
