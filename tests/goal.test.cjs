const { test } = require('node:test');
const assert = require('node:assert/strict');
const { DatabaseSync } = require('node:sqlite');
const { readFileSync } = require('node:fs');
const { resolve } = require('node:path');

function createGoalDb(withMigration = true, withExtraCapital = withMigration) {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(readFileSync(resolve(__dirname, '../migrations/0001_plans.sql'), 'utf8'));
  sqlite.exec(readFileSync(resolve(__dirname, '../migrations/0003_plan_executions.sql'), 'utf8'));
  if (withMigration) {
    sqlite.exec(readFileSync(resolve(__dirname, '../migrations/0010_goal_settings.sql'), 'utf8'));
  }
  if (withExtraCapital) {
    sqlite.exec(readFileSync(resolve(__dirname, '../migrations/0011_goal_extra_capital.sql'), 'utf8'));
  }
  return {
    prepare(sql) {
      return {
        bind(...args) {
          const stmt = sqlite.prepare(sql);
          return {
            first: async () => stmt.get(...args),
            all: async () => ({ results: stmt.all(...args) }),
            run: async () => ({ meta: { changes: stmt.run(...args).changes } }),
          };
        },
      };
    },
  };
}

test('computeGoalSummary calculates exact retirement target, gap, duration, and required monthly', async () => {
  const { computeGoalSummary, normalizeGoalConfig } = await import('../src/core/goal-calc.js');
  const goal = normalizeGoalConfig({
    targetMonthlyIncome: 3000,
    swrPct: 4,
    expectedAnnualReturnPct: 10,
    feePct: 0.5,
    inflationPct: 0,
    ndxWeightPct: 60,
    spxWeightPct: 40,
    targetYears: 10,
  });

  const s = computeGoalSummary({
    goal,
    currentCapitalCny: 150000,
    monthlyContributionCny: 4000,
    nowMs: Date.parse('2026-12-01T00:00:00Z'),
  });
  assert.equal(s.targetCapitalCny, 900000);
  assert.equal(s.sustainableMonthlyIncome, 500);
  assert.equal(s.monthlyIncomeGap, 2500);
  assert.equal(s.capitalGap, 750000);
  assert.equal(Number(s.rawProgressPct.toFixed(2)), 16.67);
  assert.equal(s.reached, false);
  assert.ok(s.monthsToGoal > 60 && s.monthsToGoal < 120);
  assert.ok(s.requiredMonthlyForTargetYears > 2000 && s.requiredMonthlyForTargetYears < 4000);
  assert.ok(s.projectionPoints.length >= 12);

  // Already reached
  const done = computeGoalSummary({ goal, currentCapitalCny: 950000, monthlyContributionCny: 0 });
  assert.equal(done.reached, true);
  assert.equal(done.monthsToGoal, 0);
  assert.equal(done.progressPct, 100);
  assert.ok(done.rawProgressPct > 100);
  assert.equal(done.monthlyIncomeGap, 0);
  assert.equal(done.requiredMonthlyForTargetYears, 0);

  // Inflation reduces effective net annual rate
  const real = computeGoalSummary({
    goal: { ...goal, inflationPct: 2.5 },
    currentCapitalCny: 150000,
    monthlyContributionCny: 4000,
  });
  assert.ok(real.effectiveNetRatePct < s.effectiveNetRatePct);
  assert.ok(real.monthsToGoal > s.monthsToGoal);
});

test('computeAllocationBreakdown classifies NDX/SPX holdings across CNY and USD', async () => {
  const { computeAllocationBreakdown, classifyIndexBucket } = await import('../src/core/goal-calc.js');
  assert.equal(classifyIndexBucket('021000'), 'ndx');
  assert.equal(classifyIndexBucket('QQQ'), 'ndx');
  assert.equal(classifyIndexBucket('513650'), 'spx');
  assert.equal(classifyIndexBucket('VOO'), 'spx');
  assert.equal(classifyIndexBucket('AAPL'), 'other');

  const alloc = computeAllocationBreakdown({
    holdings: [
      { symbol: '021000', marketValue: 20000, currency: 'CNY' },
      { symbol: '513650', marketValue: 50000, currency: 'CNY' },
      { symbol: 'QQQ', marketValue: 1000, currency: 'USD' }, // 7200 CNY @ 7.2
    ],
    fxRate: 7.2,
    goal: { ndxWeightPct: 60, spxWeightPct: 40 },
  });
  assert.equal(alloc.totalCny, 77200);
  assert.ok(alloc.actualNdxPct < alloc.targetNdxPct);
  assert.ok(alloc.actualSpxPct > alloc.targetSpxPct);
  assert.match(alloc.rebalanceHint, /纳指 100/);
});

test('computeMonthlyPnlStats computes current month and average monthly P&L', async () => {
  const { computeMonthlyPnlStats } = await import('../src/core/goal-calc.js');
  const plans = [{ id: 'p1', currency: 'CNY' }];
  const executions = [
    { planId: 'p1', symbol: '021000', side: 'buy', amount: 10000, unitPrice: 1.0, shares: 10000, executedAt: Date.parse('2026-10-15T00:00:00Z') },
    { planId: 'p1', symbol: '021000', side: 'buy', amount: 11000, unitPrice: 1.1, shares: 10000, executedAt: Date.parse('2026-11-15T00:00:00Z') },
    { planId: 'p1', symbol: '021000', side: 'buy', amount: 12000, unitPrice: 1.2, shares: 10000, executedAt: Date.parse('2026-12-10T00:00:00Z') },
  ];
  // Total invested 33000; live market value 39000 -> total P&L 6000 over 3 months -> avg 2000/mo
  const stats = computeMonthlyPnlStats({
    executions,
    plans,
    totalMarketValueCny: 39000,
    totalPnlCny: 6000,
    fxRate: 7.2,
    nowMs: Date.parse('2026-12-20T00:00:00Z'),
  });
  assert.equal(stats.monthsHeld, 3);
  assert.equal(stats.avgMonthlyPnlCny, 2000);
  // End of Nov value = 20000 * 1.1 = 22000; Dec inflow = 12000; Dec end = 39000 -> Dec P&L = 5000
  assert.equal(stats.currentMonthPnlCny, 5000);
  assert.equal(stats.months.length, 3);
});

test('Goal API syncs to D1, validates input, requires auth, and degrades gracefully before migration', async () => {
  const { handlePlans } = await import('../server/plans-api.js');
  const env = {
    PLANS_ORIGIN: 'https://plans.example.com',
    GITHUB_CLIENT_ID: 'c',
    GITHUB_CLIENT_SECRET: 's',
    GITHUB_ALLOWED_USER_ID: '42',
    BARK_DEVICE_KEY: 'k',
  };
  const now = Date.parse('2026-12-29T00:00:00Z');
  const req = (path, method = 'GET', body) => new Request(`${env.PLANS_ORIGIN}${path}`, {
    method,
    headers: { Origin: env.PLANS_ORIGIN, 'Content-Type': 'application/json' },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  const deps = { authenticate: async () => true, now: () => now };

  // Unauthenticated -> 401
  assert.equal((await handlePlans(req('/api/plans/goal'), { ...env, PLANS_DB: createGoalDb(true) })).status, 401);

  // Unmigrated DB -> graceful GET migrated:false, PUT 503
  const unmigratedEnv = { ...env, PLANS_DB: createGoalDb(false) };
  const unmigGet = await handlePlans(req('/api/plans/goal'), unmigratedEnv, deps);
  assert.equal(unmigGet.status, 200);
  assert.deepEqual(await unmigGet.json(), { goal: null, migrated: false });
  assert.equal((await handlePlans(req('/api/plans/goal', 'PUT', {
    targetMonthlyIncome: 3000, swrPct: 4, expectedAnnualReturnPct: 10, feePct: 0.5,
    ndxWeightPct: 60, spxWeightPct: 40, targetYears: 10,
  }), unmigratedEnv, deps)).status, 503);

  // Migrated DB -> initial null, invalid -> 400, valid PUT -> persists & reads back
  const migEnv = { ...env, PLANS_DB: createGoalDb(true) };
  const emptyGet = await (await handlePlans(req('/api/plans/goal'), migEnv, deps)).json();
  assert.deepEqual(emptyGet, { goal: null, migrated: true });

  const badWeight = await handlePlans(req('/api/plans/goal', 'PUT', {
    targetMonthlyIncome: 3000, swrPct: 4, expectedAnnualReturnPct: 10, feePct: 0.5,
    ndxWeightPct: 70, spxWeightPct: 50, targetYears: 10,
  }), migEnv, deps);
  assert.equal(badWeight.status, 400);

  const payload = {
    targetMonthlyIncome: 3000,
    swrPct: 4,
    expectedAnnualReturnPct: 10,
    feePct: 0.5,
    inflationPct: 2,
    ndxWeightPct: 60,
    spxWeightPct: 40,
    targetYears: 12,
    manualCapital: 80000,
    manualMonthlyContribution: 4500,
    extraCapital: 50000,
  };
  const putRes = await handlePlans(req('/api/plans/goal', 'PUT', payload), migEnv, deps);
  assert.equal(putRes.status, 200);
  const putData = await putRes.json();
  assert.equal(putData.goal.targetMonthlyIncome, 3000);
  assert.equal(putData.goal.inflationPct, 2);
  assert.equal(putData.goal.extraCapital, 50000);
  assert.equal(putData.goal.updatedAt, now);

  const readBack = await (await handlePlans(req('/api/plans/goal'), migEnv, deps)).json();
  assert.equal(readBack.migrated, true);
  assert.deepEqual(readBack.goal, putData.goal);

  // Older DB with 0010 but without 0011 still saves cleanly
  const v1Env = { ...env, PLANS_DB: createGoalDb(true, false) };
  const v1Put = await handlePlans(req('/api/plans/goal', 'PUT', payload), v1Env, deps);
  assert.equal(v1Put.status, 200);
  const v1Data = await v1Put.json();
  assert.equal(v1Data.extraCapitalSynced, false);
  const v1Get = await (await handlePlans(req('/api/plans/goal'), v1Env, deps)).json();
  assert.equal(v1Get.goal.extraCapital, 0);
});
