const { test } = require('node:test');
const assert = require('node:assert/strict');

test('computePriceMetrics computes return, high/low, drawdowns and volatility', async () => {
  const { computePriceMetrics } = await import('../src/core/stock-metrics.js');
  assert.equal(computePriceMetrics([]), null);
  assert.equal(computePriceMetrics([{ date: '2026-01-01', value: 100 }]), null);

  const pts = [
    { date: '2026-01-01', value: 100 },
    { date: '2026-01-02', value: 120 }, // peak 120
    { date: '2026-01-03', value: 90 },  // max drawdown: (90/120 - 1) = -25%
    { date: '2026-01-04', value: 108 }, // drawdown from high: (108/120 - 1) = -10%
    { date: '2026-01-05', value: 108 },
  ];
  const m = computePriceMetrics(pts);
  assert.equal(m.high, 120);
  assert.equal(m.highDate, '2026-01-02');
  assert.equal(m.low, 90);
  assert.equal(m.lowDate, '2026-01-03');
  assert.ok(Math.abs(m.returnPct - 8) < 1e-9);
  assert.ok(Math.abs(m.maxDrawdown - (-25)) < 1e-9);
  assert.ok(Math.abs(m.drawdownFromHigh - (-10)) < 1e-9);
  assert.ok(Number.isFinite(m.annualizedVolatility) && m.annualizedVolatility > 0);
});
