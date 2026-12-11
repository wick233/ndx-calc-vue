const { test } = require('node:test');
const assert = require('node:assert/strict');

test('buildMixPlanDraft builds a single portfolio plan draft with weighted legs and cash sleeve', async () => {
  const { buildMixPlanDraft } = await import('../src/data/market-plan.js');

  const draft = buildMixPlanDraft(1000, 'monthly', [0.6, 0.3, 0.1], { lump: 100000, rate: 10, yrs: 15 });
  assert.equal(draft.mode, 'portfolio');
  assert.equal(draft.symbol, 'PORTFOLIO');
  assert.equal(draft.amount, 1000);
  assert.equal(draft.currency, 'CNY');
  assert.equal(draft.frequency, 'monthly');
  assert.equal(draft.lump, 100000);
  assert.equal(draft.rate, 10);
  assert.equal(draft.yrs, 15);
  assert.deepEqual(draft.portfolio, {
    legs: [
      { symbol: '021000', weightPct: 60, label: '纳指 100' },
      { symbol: '513650', weightPct: 30, label: '标普 500' },
    ],
    cashPct: 10,
  });

  // When Nasdaq weight is 0%, only S&P leg is included
  const spxOnly = buildMixPlanDraft(1000, 'weekly', [0, 0.8, 0.2]);
  assert.equal(spxOnly.mode, 'portfolio');
  assert.equal(spxOnly.frequency, 'weekly');
  assert.deepEqual(spxOnly.portfolio, {
    legs: [{ symbol: '513650', weightPct: 80, label: '标普 500' }],
    cashPct: 20,
  });
});
