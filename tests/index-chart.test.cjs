const { test } = require('node:test');
const assert = require('node:assert/strict');

test('index-chart helpers parse OHLCV bars, compute moving averages, stats, fallback, and comparison', async () => {
  const {
    parseIndexBars,
    fallbackMonthlyIndexBars,
    sliceBarsByRange,
    computeMovingAverage,
    computeIndexStats,
    buildIndexComparisonSeries,
  } = await import('../src/core/index-chart.js');

  const bars = parseIndexBars([
    ['2026-12-02', 105, 110, 104, 112, 1000],
    ['2026-12-01', 100, 105, 99, 106, 900],
    ['bad-date', 100, 105, 99, 106, 900],
    ['2026-12-03', 110, -5, 100, 115, 100],
  ]);
  assert.equal(bars.length, 2);
  assert.equal(bars[0].date, '2026-12-01');
  assert.equal(bars[1].date, '2026-12-02');

  const ma2 = computeMovingAverage(bars, 2);
  assert.equal(ma2.length, 1);
  assert.equal(ma2[0].value, 107.5);
  assert.deepEqual(computeMovingAverage(bars, 5), []);

  const stats = computeIndexStats(bars);
  assert.equal(stats.latest.close, 110);
  assert.ok(Math.abs(stats.dailyChange - 5) < 1e-9);
  assert.ok(Math.abs(stats.dailyChangePct - (110 / 105 - 1) * 100) < 1e-9);
  assert.ok(Math.abs(stats.returnPct - (110 / 105 - 1) * 100) < 1e-9);

  const monthly = fallbackMonthlyIndexBars({
    start: '2026-01',
    end: '2026-04',
    months: 4,
    closes: [100, 120, 110, 130],
  });
  assert.equal(monthly.length, 4);
  assert.equal(monthly[0].label, '2026-01');
  assert.equal(monthly[3].monthly, true);
  assert.equal(sliceBarsByRange(monthly, '1mo').length, 2);
  assert.equal(sliceBarsByRange(monthly, 'max').length, 4);

  const compared = buildIndexComparisonSeries([
    { name: '纳指 100', bars: [
      { time: Date.parse('2026-12-01T00:00:00Z'), close: 100 },
      { time: Date.parse('2026-12-02T00:00:00Z'), close: 110 },
      { time: Date.parse('2026-12-03T00:00:00Z'), close: 120 },
    ] },
    { name: '标普 500', bars: [
      { time: Date.parse('2026-12-02T00:00:00Z'), close: 200 },
      { time: Date.parse('2026-12-03T00:00:00Z'), close: 210 },
    ] },
  ]);
  assert.equal(compared.length, 2);
  assert.equal(compared[0].points.length, 2);
  assert.equal(compared[0].points[0].value, 0);
  assert.ok(Math.abs(compared[0].points[1].value - (120 / 110 - 1) * 100) < 1e-9);
  assert.ok(Math.abs(compared[1].points[1].value - 5) < 1e-9);
});
