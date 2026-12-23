const { test } = require('node:test');
const assert = require('node:assert/strict');
const { DatabaseSync } = require('node:sqlite');
const { readFileSync } = require('node:fs');
const { resolve } = require('node:path');

function db(withPriceMigration = true, withWatchlistMigration = true, withNavDateMigration = withPriceMigration, withSideAndDip = withNavDateMigration, withNotifyQuote = withSideAndDip, withPortfolio = withNotifyQuote) {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(readFileSync(resolve(__dirname, '../migrations/0001_plans.sql'), 'utf8'));
  sqlite.exec(readFileSync(resolve(__dirname, '../migrations/0003_plan_executions.sql'), 'utf8'));
  if (withPriceMigration) {
    sqlite.exec(readFileSync(resolve(__dirname, '../migrations/0004_execution_price.sql'), 'utf8'));
  }
  if (withWatchlistMigration) {
    sqlite.exec(readFileSync(resolve(__dirname, '../migrations/0005_watchlist.sql'), 'utf8'));
  }
  if (withNavDateMigration) {
    sqlite.exec(readFileSync(resolve(__dirname, '../migrations/0006_execution_nav_date.sql'), 'utf8'));
  }
  if (withSideAndDip) {
    sqlite.exec(readFileSync(resolve(__dirname, '../migrations/0007_execution_side_and_dip.sql'), 'utf8'));
  }
  if (withNotifyQuote) {
    sqlite.exec(readFileSync(resolve(__dirname, '../migrations/0008_plan_notify_quote.sql'), 'utf8'));
  }
  if (withPortfolio) {
    sqlite.exec(readFileSync(resolve(__dirname, '../migrations/0009_plan_portfolio.sql'), 'utf8'));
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

test('Fund NAV proxy validates code, requires auth, and parses Eastmoney latest NAV JSON', async () => {
  const { handlePlans } = await import('../server/plans-api.js');
  const cfg = { ...env, PLANS_DB: db() };
  assert.equal((await handlePlans(request('/api/plans/fund-nav/021000'), cfg)).status, 401);
  const deps = {
    authenticate: async () => true,
    now: () => now,
    fetcher: async (url, options) => {
      assert.equal(url, 'https://api.fund.eastmoney.com/f10/lsjz?fundCode=021000&pageIndex=1&pageSize=1');
      assert.equal(options.headers.Referer, 'https://fundf10.eastmoney.com/');
      return Response.json({
        Data: { LSJZList: [{ FSRQ: '2026-12-01', DWJZ: '2.1208', JZZZL: '1.60', SGZT: '限制大额申购' }] },
        ErrCode: 0,
      });
    },
  };
  const okRes = await handlePlans(request('/api/plans/fund-nav/021000'), cfg, deps);
  assert.equal(okRes.status, 200);
  assert.deepEqual(await okRes.json(), {
    code: '021000',
    matched: true,
    price: 2.1208,
    date: '2026-12-01',
    changePct: 1.6,
    purchaseStatus: '限制大额申购',
    source: 'eastmoney',
  });
  const badCode = await handlePlans(request('/api/plans/fund-nav/QQQ'), cfg, deps);
  assert.equal(badCode.status, 404);
  const emptyUpstream = await handlePlans(request('/api/plans/fund-nav/021000'), cfg, {
    ...deps,
    fetcher: async () => Response.json({ Data: { LSJZList: [] } }),
  });
  assert.equal(emptyUpstream.status, 502);
});

test('Domestic fund 15:00 cutoff resolves navDate and auto-backfills via API, Cron, and manual PATCH', async () => {
  const { resolveFundNavDate } = await import('../server/fund-nav.js');
  const { handlePlans } = await import('../server/plans-api.js');
  const { sendDuePlans } = await import('../server/plans-cron.js');

  // Wed 2026-12-02 14:30 Beijing (06:30Z)
  const wed1430 = Date.parse('2026-12-02T06:30:00Z');
  assert.equal(resolveFundNavDate(wed1430, 'before15'), '2026-12-02');
  assert.equal(resolveFundNavDate(wed1430, 'after15'), '2026-12-03');
  // Fri 2026-12-04 16:00 Beijing (08:00Z) -> skips weekend to Monday 2026-12-07
  assert.equal(resolveFundNavDate(Date.parse('2026-12-04T08:00:00Z'), 'after15'), '2026-12-07');
  // Sat 2026-12-05 10:00 Beijing -> Monday 2026-12-07
  assert.equal(resolveFundNavDate(Date.parse('2026-12-05T02:00:00Z'), 'before15'), '2026-12-07');

  const cfg = { ...env, PLANS_DB: db() };
  let currentNow = wed1430;
  let eastmoneyRows = [
    { FSRQ: '2026-12-02', DWJZ: '2.0000', JZZZL: '0.50' },
    { FSRQ: '2026-12-01', DWJZ: '1.9900', JZZZL: '0.20' },
  ];
  const fetcher = async () => Response.json({ Data: { LSJZList: eastmoneyRows }, ErrCode: 0 });
  const deps = { authenticate: async () => true, now: () => currentNow, fetcher };

  const { plan: p } = await (await handlePlans(
    request('/api/plans', 'POST', { symbol: '021000', amount: 200, currency: 'CNY', frequency: 'daily', day: 1, time: '14:30' }),
    cfg,
    deps,
  )).json();

  // Check in before 15:00 -> navDate 2026-12-02; after 15:00 -> navDate 2026-12-03
  const cBefore = await (await handlePlans(request(`/api/plans/${p.id}/checkins`, 'POST', { amount: 200, tradeTiming: 'before15' }), cfg, deps)).json();
  assert.equal(cBefore.execution.navDate, '2026-12-02');
  assert.equal(cBefore.execution.unitPrice, null);

  const cAfter = await (await handlePlans(request(`/api/plans/${p.id}/checkins`, 'POST', { amount: 200, tradeTiming: 'after15' }), cfg, deps)).json();
  assert.equal(cAfter.execution.navDate, '2026-12-03');
  assert.equal(cAfter.execution.unitPrice, null);

  // Sync on 2026-12-02: only 2026-12-02 is published -> fills cBefore, leaves cAfter pending
  const sync1 = await (await handlePlans(request('/api/plans/checkins/sync-nav', 'POST', {}), cfg, deps)).json();
  assert.equal(sync1.updated, 1);
  const byId1 = new Map(sync1.executions.map(r => [r.id, r]));
  assert.equal(byId1.get(cBefore.execution.id).unitPrice, 2);
  assert.equal(byId1.get(cBefore.execution.id).shares, 100);
  assert.equal(byId1.get(cAfter.execution.id).unitPrice, null);

  // Later on 2026-12-04 00:00Z, holiday skipped 2026-12-03 and published 2026-12-04 NAV=2.5 -> Cron fills cAfter with 2026-12-04!
  eastmoneyRows = [{ FSRQ: '2026-12-04', DWJZ: '2.5000', JZZZL: '1.00' }, ...eastmoneyRows];
  const cronRes = await sendDuePlans(cfg, Date.parse('2026-12-04T00:00:00Z'), async () => {}, fetcher);
  assert.equal(cronRes.navBackfilled, 1);
  currentNow = Date.parse('2026-12-04T00:00:00Z');
  const listed = await (await handlePlans(request('/api/plans'), cfg, deps)).json();
  const byId2 = new Map(listed.executions.map(r => [r.id, r]));
  assert.equal(byId2.get(cAfter.execution.id).unitPrice, 2.5);
  assert.equal(byId2.get(cAfter.execution.id).shares, 80);
  assert.equal(byId2.get(cAfter.execution.id).navDate, '2026-12-04');

  // Manual PATCH overrides unitPrice and recomputes shares + summary
  const patched = await (await handlePlans(request(`/api/plans/checkins/${cAfter.execution.id}`, 'PATCH', { unitPrice: 4 }), cfg, deps)).json();
  assert.equal(patched.execution.unitPrice, 4);
  assert.equal(patched.execution.shares, 50);
  assert.equal(patched.executionSummary[0].totalShares, 150);
});

test('Historical check-ins persist executedDate, reject future dates, and fetch historical Eastmoney NAV', async () => {
  const { handlePlans } = await import('../server/plans-api.js');
  const cfg = { ...env, PLANS_DB: db() };
  const calls = [];
  const fetcher = async url => {
    calls.push(String(url));
    if (String(url).includes('startDate=2026-10-15')) {
      return Response.json({ Data: { LSJZList: [{ FSRQ: '2026-10-15', DWJZ: '1.8500', JZZZL: '0.40' }] }, ErrCode: 0 });
    }
    return Response.json({ Data: { LSJZList: [{ FSRQ: '2026-12-01', DWJZ: '2.1200', JZZZL: '0.60' }] }, ErrCode: 0 });
  };
  const deps = { authenticate: async () => true, now: () => Date.parse('2026-12-02T06:00:00Z'), fetcher };
  const { plan: p } = await (await handlePlans(
    request('/api/plans', 'POST', { symbol: '021000', amount: 200, currency: 'CNY', frequency: 'monthly', day: 1, time: '14:00' }),
    cfg,
    deps,
  )).json();

  // Future date rejected
  const futureRes = await handlePlans(request(`/api/plans/${p.id}/checkins`, 'POST', { amount: 200, executedDate: '2026-12-05' }), cfg, deps);
  assert.equal(futureRes.status, 400);

  // Historical date older than recent 30 trading days fetches targeted Eastmoney window
  const navRes = await handlePlans(request('/api/plans/fund-nav/021000?date=2026-10-15'), cfg, deps);
  assert.equal(navRes.status, 200);
  const navBody = await navRes.json();
  assert.equal(navBody.matched, true);
  assert.equal(navBody.date, '2026-10-15');
  assert.equal(navBody.price, 1.85);
  assert.ok(calls.some(u => u.includes('startDate=2026-10-15&endDate=2026-11-04')));

  // Historical check-in stores Beijing date timestamp (2026-10-15 16:00 Beijing = 08:00Z for after15) and resolves navDate 2026-10-16
  const histRes = await handlePlans(
    request(`/api/plans/${p.id}/checkins`, 'POST', { amount: 200, executedDate: '2026-10-15', tradeTiming: 'after15' }),
    cfg,
    deps,
  );
  assert.equal(histRes.status, 201);
  const { execution } = await histRes.json();
  assert.equal(execution.executedAt, Date.parse('2026-10-15T08:00:00Z'));
  assert.equal(execution.navDate, '2026-10-16');
});

test('Sell check-ins compute realized P&L, CSV batch import works, and Cron appends dip-buy signal', async () => {
  const { handlePlans } = await import('../server/plans-api.js');
  const { sendDuePlans } = await import('../server/plans-cron.js');
  const cfg = { ...env, PLANS_DB: db() };
  let tick = Date.parse('2026-12-02T00:00:00Z');
  const deps = { authenticate: async () => true, now: () => (tick += 1000) };

  // Create plan with dipThreshold=15, dipMultiplier=2
  const made = await handlePlans(
    request('/api/plans', 'POST', { ...plan, dipThreshold: 15, dipMultiplier: 2 }),
    cfg,
    deps,
  );
  assert.equal(made.status, 201);
  const { plan: p } = await made.json();
  assert.equal(p.dipThreshold, 15);
  assert.equal(p.dipMultiplier, 2);

  // Batch import: buy $200 @ $100 (2 shares), sell $150 @ $150 (1 share -> +$50 realized, 1 share remaining @ $100 avg)
  const importRes = await handlePlans(
    request('/api/plans/checkins/import', 'POST', {
      rows: [
        { symbol: 'QQQ', executedDate: '2026-10-01', amount: 200, unitPrice: 100, side: 'buy', note: '首投' },
        { symbol: 'QQQ', executedDate: '2026-11-01', amount: 150, unitPrice: 150, side: 'sell', note: '止盈一半' },
        { symbol: 'UNKNOWN', executedDate: '2026-11-02', amount: 50 },
      ],
    }),
    cfg,
    deps,
  );
  assert.equal(importRes.status, 201);
  const imp = await importRes.json();
  assert.equal(imp.imported, 2);
  assert.equal(imp.skipped, 1);
  assert.equal(imp.executionSummary[0].totalShares, 1);
  assert.equal(imp.executionSummary[0].avgCost, 100);
  assert.equal(imp.executionSummary[0].realizedPnl, 50);
  assert.equal(imp.executionCashflows.length, 2);
  assert.equal(imp.executionCashflows[0].side, 'buy');
  assert.equal(imp.executionCashflows[0].amount, 200);
  assert.equal(imp.executionCashflows[1].side, 'sell');
  assert.equal(imp.executionCashflows[1].amount, 150);

  const listed = await handlePlans(request('/api/plans'), cfg, deps);
  assert.equal(listed.status, 200);
  const listedBody = await listed.json();
  assert.equal(listedBody.executionCashflows.length, 2);

  // Cron with -20% drawdown triggers ×2 dip boost message and includes daily change!
  const sent = [];
  const dipFetcher = async () => Response.json({
    chart: { result: [{ timestamp: [Date.parse('2026-12-01T00:00:00Z') / 1000, Date.parse('2026-12-02T00:00:00Z') / 1000], indicators: { quote: [{ close: [500, 400] }] } }] },
  });
  await sendDuePlans(cfg, p.nextAt, async (_env, msg) => { sent.push(msg.body); }, dipFetcher);
  assert.equal(sent.length, 1);
  assert.match(sent[0], /-20\.0%/);
  assert.match(sent[0], /12-02 最新 -20\.00%，400\.00/);
  assert.match(sent[0], /×2/);
  assert.match(sent[0], /USD 200/);
});

test('Cron attaches dated daily change for regular plans, caches per run, supports notifyQuote toggle and unmigrated DBs', async () => {
  const { handlePlans } = await import('../server/plans-api.js');
  const { sendDuePlans } = await import('../server/plans-cron.js');
  const cfg = { ...env, PLANS_DB: db() };
  const deps = { authenticate: async () => true, now: () => now };

  const { plan: qqq1 } = await (await handlePlans(request('/api/plans', 'POST', { ...plan, symbol: 'QQQ', day: 3 }), cfg, deps)).json();
  const { plan: qqq2 } = await (await handlePlans(request('/api/plans', 'POST', { ...plan, symbol: 'QQQ', day: 3, amount: 200 }), cfg, deps)).json();
  const { plan: fundPlan } = await (await handlePlans(request('/api/plans', 'POST', { symbol: '021000', amount: 500, currency: 'CNY', frequency: 'monthly', day: 3, time: '09:00' }), cfg, deps)).json();
  const { plan: mutedPlan } = await (await handlePlans(request('/api/plans', 'POST', { symbol: 'SPY', amount: 300, currency: 'USD', frequency: 'monthly', day: 3, time: '09:00', notifyQuote: false }), cfg, deps)).json();
  assert.equal(qqq1.notifyQuote, true);
  assert.equal(mutedPlan.notifyQuote, false);

  // Add a priced check-in for 021000 so Cron push includes personal holding & P&L
  await handlePlans(request(`/api/plans/${fundPlan.id}/checkins`, 'POST', { amount: 1000, unitPrice: 2.0 }), cfg, deps);

  let fetchCalls = 0;
  const quoteFetcher = async (url) => {
    fetchCalls++;
    if (String(url).includes('eastmoney')) {
      return Response.json({ Data: { LSJZList: [{ FSRQ: '2026-12-01', DWJZ: '2.1200', JZZZL: '0.60', SGZT: '限制大额申购' }] }, ErrCode: 0 });
    }
    return Response.json({
      chart: {
        result: [{
          timestamp: [Date.parse('2026-12-01T00:00:00Z') / 1000, Date.parse('2026-12-02T00:00:00Z') / 1000],
          indicators: { quote: [{ close: [500, 510] }] },
        }],
      },
    });
  };

  const sent = [];
  await sendDuePlans(cfg, qqq1.nextAt, async (_env, msg) => { sent.push(msg); }, quoteFetcher);
  assert.equal(sent.length, 4);
  // Two QQQ plans + one 021000 plan (reuses cached QQQ benchmark); SPY has notifyQuote=false -> only 2 upstream fetches!
  assert.equal(fetchCalls, 2);
  const qqqMsg1 = sent.find(m => m.body.includes('买入 USD 100'));
  assert.equal(qqqMsg1.title, '📈 定投提醒 · QQQ Invesco QQQ');
  assert.equal(qqqMsg1.subtitle, '计划买入 USD 100 · 12-02 最新 +2.00%');
  assert.equal(qqqMsg1.url, 'https://plans.example.com/plans');
  assert.equal(qqqMsg1.level, 'active');
  assert.ok(qqqMsg1.body.includes('12-02 最新 +2.00%，510.00'));
  assert.ok(sent.some(m => m.body.includes('买入 USD 200') && m.body.includes('12-02 最新 +2.00%，510.00')));
  const fundMsg = sent.find(m => m.body.includes('021000'));
  assert.equal(fundMsg.title, '📈 定投提醒 · 021000 南方纳指100 I');
  assert.ok(fundMsg.body.includes('限制大额申购'));
  assert.ok(fundMsg.body.includes('12-01 净值 +0.60%，2.1200'));
  assert.ok(fundMsg.body.includes('🇺🇸 隔夜基准：纳指100 (QQQ) 12-02 最新 +2.00%，510.00'));
  assert.ok(fundMsg.body.includes('💼 我的持仓：已投 1 笔（CNY 1,000.00）｜均价 2.0000｜浮盈 +6.0%（+60.00 CNY）'));
  assert.ok(fundMsg.body.includes('⏰ 下次提醒：'));
  assert.ok(sent.some(m => m.title === '定投提醒 · SPY' && m.body === 'SPY · USD 300，请按计划手动操作。'));

  // Multi-page Eastmoney 1-year high & purchaseStatus (pageSize capped <= 20)
  const { fetchDrawdownSignal } = await import('../server/fund-nav.js');
  const seenSizes = [];
  const multiPageFetcher = async (url) => {
    const parsed = new URL(String(url));
    seenSizes.push(Number(parsed.searchParams.get('pageSize')));
    const pageIndex = Number(parsed.searchParams.get('pageIndex'));
    if (pageIndex === 1) {
      const page1 = Array.from({ length: 20 }, (_, i) => ({
        FSRQ: `2026-11-${String(20 - i).padStart(2, '0')}`,
        DWJZ: i === 0 ? '2.0000' : '2.1000',
        JZZZL: i === 0 ? '-2.46' : '0.10',
        SGZT: i === 0 ? '限制大额申购' : '开放申购',
      }));
      return Response.json({ Data: { LSJZList: page1 }, TotalCount: 40, ErrCode: 0 });
    }
    const page2 = Array.from({ length: 20 }, (_, i) => ({
      FSRQ: `2026-10-${String(25 - i).padStart(2, '0')}`,
      DWJZ: i === 5 ? '2.5000' : '2.2000',
      JZZZL: '0.20',
      SGZT: '开放申购',
    }));
    return Response.json({ Data: { LSJZList: page2 }, TotalCount: 40, ErrCode: 0 });
  };
  const fundSignal = await fetchDrawdownSignal('021000', multiPageFetcher);
  assert.ok(seenSizes.every(size => size <= 20));
  assert.equal(fundSignal.latestPrice, 2.0);
  assert.equal(fundSignal.highPrice, 2.5);
  assert.ok(Math.abs(fundSignal.drawdownPct - (-20)) < 1e-9);
  assert.equal(fundSignal.changePct, -2.46);
  assert.equal(fundSignal.purchaseStatus, '限制大额申购');

  // Upstream failure gracefully degrades to plain reminder without failing push
  const failCfg = { ...env, PLANS_DB: db() };
  const { plan: pFail } = await (await handlePlans(request('/api/plans', 'POST', { ...plan, symbol: 'NVDA', day: 3 }), failCfg, deps)).json();
  const failSent = [];
  await sendDuePlans(failCfg, pFail.nextAt, async (_env, msg) => { failSent.push(msg.body); }, async () => { throw new Error('network down'); });
  assert.deepEqual(failSent, ['NVDA · USD 100，请按计划手动操作。']);

  // Backwards compatibility when 0008 migration is not yet applied
  const legacyCfg = { ...env, PLANS_DB: db(true, true, true, true, false, false) };
  const legacyRes = await handlePlans(request('/api/plans', 'POST', { ...plan, notifyQuote: false }), legacyCfg, deps);
  assert.equal(legacyRes.status, 201);
});

test('Portfolio plan persists as one record, supports proportional batch check-in, and sends 1 unified Cron notification', async () => {
  const { handlePlans } = await import('../server/plans-api.js');
  const { sendDuePlans } = await import('../server/plans-cron.js');
  const cfg = { ...env, PLANS_DB: db() };
  const deps = { authenticate: async () => true, now: () => now };

  const pfInput = {
    symbol: 'PORTFOLIO',
    amount: 1000,
    currency: 'CNY',
    frequency: 'monthly',
    day: 3,
    time: '09:00',
    dipThreshold: 15,
    dipMultiplier: 2,
    portfolio: {
      legs: [
        { symbol: '021000', weightPct: 60, label: '纳指 100' },
        { symbol: '513650', weightPct: 30, label: '标普 500' },
      ],
      cashPct: 10,
    },
  };

  // Unmigrated DB returns clear 503 for portfolio plan creation
  const unmigrated = { ...env, PLANS_DB: db(true, true, true, true, true, false) };
  const errRes = await handlePlans(request('/api/plans', 'POST', pfInput), unmigrated, deps);
  assert.equal(errRes.status, 503);

  // Create single portfolio plan
  const createdRes = await handlePlans(request('/api/plans', 'POST', pfInput), cfg, deps);
  assert.equal(createdRes.status, 201);
  const { plan: pf } = await createdRes.json();
  assert.equal(pf.symbol, 'PORTFOLIO');
  assert.deepEqual(pf.portfolio, pfInput.portfolio);

  // Batch proportional buy check-in + single-leg priced check-in
  const batchRes = await handlePlans(
    request(`/api/plans/${pf.id}/checkins`, 'POST', {
      items: [
        { symbol: '021000', amount: 600, unitPrice: 2.0 },
        { symbol: '513650', amount: 300, unitPrice: 1.5 },
      ],
    }),
    cfg,
    deps,
  );
  assert.equal(batchRes.status, 201);
  const batchBody = await batchRes.json();
  assert.equal(batchBody.executions.length, 2);
  assert.equal(batchBody.executionSummary[0].totalAmount, 900);
  assert.equal(batchBody.executionSummary[0].bySymbol['021000'].avgCost, 2);
  assert.equal(batchBody.executionSummary[0].bySymbol['513650'].avgCost, 1.5);

  // Reject symbol not in portfolio
  const badSymRes = await handlePlans(
    request(`/api/plans/${pf.id}/checkins`, 'POST', { symbol: 'QQQ', amount: 100 }),
    cfg,
    deps,
  );
  assert.equal(badSymRes.status, 400);

  // Cron sends ONE unified notification containing both legs, cash reserve, benchmarks, and per-leg P&L
  const unifiedFetcher = async (url) => {
    const s = String(url);
    if (s.includes('fundCode=021000')) {
      return Response.json({ Data: { LSJZList: [{ FSRQ: '2026-12-01', DWJZ: '2.1000', JZZZL: '-1.50', SGZT: '限制大额申购' }] }, ErrCode: 0 });
    }
    if (s.includes('fundCode=513650')) {
      return Response.json({ Data: { LSJZList: [{ FSRQ: '2026-12-01', DWJZ: '1.6500', JZZZL: '0.80', SGZT: '开放申购' }] }, ErrCode: 0 });
    }
    return Response.json({
      chart: {
        result: [{
          timestamp: [Date.parse('2026-12-01T00:00:00Z') / 1000, Date.parse('2026-12-02T00:00:00Z') / 1000],
          indicators: { quote: [{ close: [500, 510] }] },
        }],
      },
    });
  };
  const sent = [];
  await sendDuePlans(cfg, pf.nextAt, async (_env, msg) => { sent.push(msg); }, unifiedFetcher);
  assert.equal(sent.length, 1);
  const msg = sent[0];
  assert.match(msg.title, /组合定投提醒.*纳指 100 60% \/ 标普 500 30%/);
  assert.ok(msg.body.includes('021000 · 60%'));
  assert.ok(msg.body.includes('买入 CNY 600.00'));
  assert.ok(msg.body.includes('513650 · 30%'));
  assert.ok(msg.body.includes('买入 CNY 300.00'));
  assert.ok(msg.body.includes('现金留存 (10%)：CNY 100.00'));
  assert.ok(msg.body.includes('隔夜基准'));
  assert.ok(msg.body.includes('021000 均价 2.0000（浮盈 +5.0%）'));
  assert.ok(msg.body.includes('513650 均价 1.5000（浮盈 +10.0%）'));
});
