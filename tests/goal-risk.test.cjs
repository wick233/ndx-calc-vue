const test = require('node:test');
const assert = require('node:assert/strict');
const { computeGoalSummary } = require('../src/core/goal-calc.js');
const { stressScenarios } = require('../src/core/goal-risk.js');
const summary = computeGoalSummary({ goal: { targetYears: 1, expectedAnnualReturnPct: 0, feePct: 0, targetMonthlyIncome: 300, swrPct: 4 }, currentCapitalCny: 78000, monthlyContributionCny: 1000 });

test('stress holds the target fixed, shocks opening assets and skips only paused deposits', () => {
  const { base, crash, pause, low, inflation } = stressScenarios(summary);
  assert.equal(base.firstMonth, summary.monthsToGoal);
  assert.equal(base.assets, 90000);
  assert.equal(base.required, summary.requiredMonthlyForTargetYears);
  assert.equal(base.shortfallMonth, 301);
  assert.equal(crash.assets, 66600);
  assert.equal(crash.firstMonth, 36);
  assert.equal(pause.firstMonth, 18);
  assert.equal(pause.required, 2000);
  assert.equal(low.ratePct, -3);
  assert.ok(inflation.assets < base.assets);
  assert.equal(stressScenarios({...summary, monthlyContributionCny: 0}).base.firstMonth, null);
});
const { recordObservation, compareAssets } = require('../src/core/goal-risk.js');
test('locks nominal baseline, keeps gaps, replaces only last monthly observation', () => {
  const first = recordObservation(null, '2026-12-20', 900, 100, 0);
  const updated = recordObservation(first, '2026-12-28', 950, 200, 10);
  const log = recordObservation(updated, '2027-02-12', 1050, 300, 20);
  assert.deepEqual(compareAssets(log).map(r => [r.month,r.actual,r.planned,r.diff]), [
    ['2026-12',950,900,50],['2027-01',null,1000,null],['2027-02',1050,1100,-50],
  ]);
  assert.throws(() => recordObservation(log, '2027-01-01', 1030, 0, 0));
  assert.throws(() => recordObservation(null, '2027-01-01', null, 0, 0));
  assert.throws(() => compareAssets({ ...log, start: 'bad' }));
  assert.equal(stressScenarios(summary).retirement.shortfallMonth, 211);
});
