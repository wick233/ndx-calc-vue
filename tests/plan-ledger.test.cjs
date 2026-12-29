const test = require('node:test');
const assert = require('node:assert/strict');

test('ledger orders local trades and values remaining shares by symbol', async () => {
  const { buildExecutionStats, valuePlan, summarizePlans } = await import('../src/core/plan-ledger.js');
  const plan = { id: 'a', active: true, currency: 'USD', frequency: 'weekly', amount: 12, portfolio: { legs: [{}] } };
  const rows = [
    { planId: 'a', executedAt: 2, symbol: 'QQQ', side: 'sell', shares: 2, amount: 30 },
    { planId: 'a', executedAt: 1, symbol: 'qqq', shares: 5, amount: 50 },
  ];
  const stats = buildExecutionStats(null, rows);
  assert.equal(rows[0].executedAt, 2);
  assert.equal(stats.get('a').bySymbol.QQQ.realizedPnl, 10);
  assert.equal(valuePlan(plan, stats, {}), null);
  assert.deepEqual(valuePlan(plan, stats, { QQQ: { price: 15 } }), { value: 45, pnl: 15, pct: 50 });
  const overview = summarizePlans([plan, { ...plan, id: 'b', active: false }], stats);
  assert.equal(overview.monthlyByCurrency.USD, 52);
  assert.equal(overview.totalCheckins, 2);
  assert.equal(overview.investedByCurrency.USD, 50);
  assert.equal(buildExecutionStats([{ planId: 'a', count: 99 }], rows).get('a').buyCount, 99);
});
