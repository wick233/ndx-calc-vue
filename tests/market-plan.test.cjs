const { test } = require('node:test');
const assert = require('node:assert/strict');

test('buildMixPlanDraft splits total contribution by portfolio weights and preserves cash sleeve', async () => {
  const { buildMixPlanDraft } = await import('../src/data/market-plan.js');

  const draft = buildMixPlanDraft(1000, 'monthly', [0.6, 0.3, 0.1]);
  assert.equal(draft.symbol, '021000');
  assert.equal(draft.amount, 600);
  assert.equal(draft.currency, 'CNY');
  assert.equal(draft.frequency, 'monthly');
  assert.equal(draft.mixBreakdown.items.length, 2);
  assert.deepEqual(draft.mixBreakdown.items[0], {
    key: 'ndx', label: '纳指 100', symbol: '021000', weightPct: 60, amount: 600, currency: 'CNY',
  });
  assert.deepEqual(draft.mixBreakdown.items[1], {
    key: 'spx', label: '标普 500', symbol: '513650', weightPct: 30, amount: 300, currency: 'CNY',
  });
  assert.equal(draft.mixBreakdown.cashWeightPct, 10);
  assert.equal(draft.mixBreakdown.cashAmount, 100);

  // When Nasdaq weight is 0%, primary symbol becomes 513650
  const spxOnly = buildMixPlanDraft(1000, 'weekly', [0, 0.8, 0.2]);
  assert.equal(spxOnly.symbol, '513650');
  assert.equal(spxOnly.amount, 800);
  assert.equal(spxOnly.mixBreakdown.items.length, 1);
  assert.equal(spxOnly.mixBreakdown.cashWeightPct, 20);
});
