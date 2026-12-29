const test = require('node:test');
const assert = require('node:assert/strict');
const { computeGoalSummary } = require('../src/core/goal-calc.js');
const { stressScenarios, compareAssets, recordObservation } = require('../src/core/goal-risk.js');
const summary = computeGoalSummary({ goal: { targetYears: 1, expectedAnnualReturnPct: 5,
  feePct: 2, inflationPct: 3, targetMonthlyIncome: 300, swrPct: 4 }, currentCapitalCny: 78000 });

test('optimistic adds three points before fees and inflation, without changing the target', () => {
  const { optimistic, base } = stressScenarios(summary);
  assert.ok(optimistic);
  assert.ok(Math.abs(optimistic.assets - 78000 * 1.06 / 1.03) < 1e-6);
  assert.ok(optimistic.required < base.required && optimistic.required > 0);
  assert.ok(optimistic.shortfallMonth > base.shortfallMonth || optimistic.shortfallMonth === null);
});

test('two consecutive loss years replace real returns only in withdrawal months 1–24', () => {
  const { consecutive, base } = stressScenarios(summary);
  assert.ok(consecutive);
  for (const key of ['assets', 'firstMonth', 'required']) assert.equal(consecutive[key], base[key]);
  const factor = 0.9 ** (1 / 12);
  const afterTwoYears = 78000 * 0.9 ** 2 - 300 * (1 - 0.9 ** 2) / (1 - factor);
  assert.equal(consecutive.shortfallMonth, 24 + Math.floor(afterTwoYears / 300) + 1);
  assert.equal(stressScenarios({ ...summary, currentCapitalCny: 300 }).consecutive.shortfallMonth, 1);
});

test('current purchasing-power target is rebased to each nominal month without extending observations', () => {
  const first = recordObservation(null, '2025-12-15', 1000, 100, 0);
  const log = recordObservation(first, '2026-02-01', 1350, 800, 7);
  const current = { ...summary, goal: { ...summary.goal, targetYears: 2 } };
  const rows = compareAssets(log, current, '2026-12-05');
  assert.equal(rows.length, 25);
  assert.equal(rows.at(-1).month, '2027-12');
  assert.equal(rows.at(-1).planned, 3400);
  assert.deepEqual(rows.filter(r => r.actual != null).map(r => r.actual), [1000, 1350]);
  assert.equal(rows[1].actual, null);
  assert.equal(rows.at(-1).diff, null);
  assert.equal(rows[12].target, 90000);
  assert.ok(Math.abs(rows[0].target - 90000 / 1.03) < 1e-6);
  assert.ok(Math.abs(rows.at(-1).target - 90000 * 1.03) < 1e-6);
  assert.equal(compareAssets(log).length, 3);
  const flat = compareAssets(first, summary, '2026-12-05');
  assert.equal(flat.length, 13);
  assert.equal(flat.filter(r => r.actual != null).length, 1);
});
