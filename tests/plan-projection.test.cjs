const { test } = require('node:test');
const assert = require('node:assert/strict');

test('monthly budget conversion, QDII limit extraction, fee lookup, and compounding projection', async () => {
  const {
    toMonthlyEquivalent,
    fromMonthlyEquivalent,
    extractFundDailyLimit,
    resolvePlanFeePct,
    projectPlanCompounding,
    mapSymbolToCalcIdx,
  } = await import('../src/core/plan-projection.js');
  const { fundPresets } = await import('../src/data/fund-disclosures.js');

  assert.equal(toMonthlyEquivalent(200, 'daily'), 4200);
  assert.equal(fromMonthlyEquivalent(4200, 'daily'), 200);
  assert.equal(fromMonthlyEquivalent(4000, 'weekly'), 923.08);
  assert.equal(extractFundDailyLimit(fundPresets.find(f => f.code === '021000')), 200);
  assert.equal(extractFundDailyLimit(fundPresets.find(f => f.code === '016452')), 10);
  assert.equal(extractFundDailyLimit(fundPresets.find(f => f.code === '513650')), null);
  assert.equal(resolvePlanFeePct('QQQ', fundPresets), 0.18);
  assert.equal(resolvePlanFeePct('021000', fundPresets), 0.75);
  assert.equal(resolvePlanFeePct('016452', fundPresets), 0.65);
  assert.equal(resolvePlanFeePct('NVDA', fundPresets, 1), 1);
  assert.equal(mapSymbolToCalcIdx('QQQ'), 'qqq');
  assert.equal(mapSymbolToCalcIdx('513650'), 'spx');
  assert.equal(mapSymbolToCalcIdx('021000'), 'ndx');

  // Pure 10% net effective annual return on 10,000 lump sum for 1 year -> 11,000 exactly
  const p = projectPlanCompounding({ lump: 10000, monthly: 0, annualRatePct: 11, feePct: 1, years: 1 });
  assert.ok(Math.abs(p.value - 11000) < 1e-6);
  assert.equal(p.netRatePct, 10);

  // 1000/month for 10 years at 12% gross - 1% fee = 11% net -> principal 120,000, value > 200,000
  const p2 = projectPlanCompounding({ lump: 0, monthly: 1000, annualRatePct: 12, feePct: 1, years: 10 });
  assert.equal(p2.principal, 120000);
  assert.ok(p2.value > 200000 && p2.multiple > 1.7);
});
