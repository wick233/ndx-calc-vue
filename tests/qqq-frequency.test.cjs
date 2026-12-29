const assert = require('node:assert/strict');
const { test } = require('node:test');

const prices = [
  ['2024-02-29', 90], ['2024-03-01', 100], ['2024-03-04', 200], ['2024-03-05', 100],
  ['2024-03-28', 100], ['2024-04-01', 200], ['2024-04-02', 100], ['2024-04-08', 100],
  ['2024-04-30', 200], ['2024-05-01', 300],
];

test('daily, weekly and monthly schedules share the same budget and value at the same close', async () => {
  const { compareQqqFrequencies } = await import('../src/core/qqq-frequency.js');
  const result = compareQqqFrequencies(prices, { start: '2024-03', end: '2024-04', budget: 120 });
  assert.equal(result.endDate, '2024-04-30');
  assert.equal(result.contributed, 240);
  assert.deepEqual(result.strategies.map(x => x.count), [8, 6, 2]);
  const monthly = result.strategies[2];
  assert.ok(Math.abs(monthly.shares - 1.8) < 1e-10);
  assert.ok(Math.abs(monthly.averageCost - 240 / 1.8) < 1e-10);
  assert.ok(Math.abs(monthly.value - 360) < 1e-10);
  assert.ok(Math.abs(monthly.gain - 120) < 1e-10);
});

test('a week spanning two months buys only once, and both months spend the full budget', async () => {
  const { compareQqqFrequencies } = await import('../src/core/qqq-frequency.js');
  const bars = [['2024-06-28', 100], ['2024-07-29', 100], ['2024-07-31', 100],
    ['2024-08-01', 1], ['2024-08-05', 200], ['2024-08-30', 200], ['2024-09-03', 200]];
  const weekly = compareQqqFrequencies(bars, { start: '2024-07', end: '2024-08', budget: 120 }).strategies[1];
  assert.equal(weekly.count, 3);
  assert.ok(Math.abs(weekly.shares - 1.8) < 1e-10);
});

test('rejects unverified edge months, an empty month, and invalid budgets', async () => {
  const { compareQqqFrequencies, qqqCloseHistory } = await import('../src/core/qqq-frequency.js');
  const options = { start: '2024-03', end: '2024-04', budget: 120 };
  for (const override of [{ start: '2024-02' }, { end: '2024-05' }, { budget: 0 }, { start: '2024-13' }]) {
    assert.throws(() => compareQqqFrequencies(prices, { ...options, ...override }), RangeError);
  }
  assert.throws(() => compareQqqFrequencies(prices.filter(([date]) => !date.startsWith('2024-04')), options), RangeError);
  const payload = {
    ticker: 'QQQ',
    interval: '1d',
    // worker.js bar format: [date, open, close, low, high, volume]
    bars: prices.map(([date, close]) => [date, close - 1, close, close - 2, close + 5, 1]),
  };
  const parsed = qqqCloseHistory(payload);
  assert.deepEqual(parsed.prices, prices);
  assert.equal(parsed.defaultStart, parsed.minMonth);
  assert.deepEqual(qqqCloseHistory({ ...payload, ticker: 'SPY' }, 'SPY').prices, prices);
  assert.throws(() => qqqCloseHistory({ ...payload, bars: [...payload.bars, payload.bars.at(-1)] }));

  // Multi-year window defaults to full minMonth (5y) rather than clamping to 12 months
  const multiYearBars = [
    ['2021-12-31', 99, 100, 98, 105, 1],
    ['2022-01-03', 100, 101, 99, 106, 1],
    ['2026-11-30', 199, 200, 198, 205, 1],
    ['2026-12-01', 200, 201, 199, 206, 1],
  ];
  const multiYear = qqqCloseHistory({ ticker: 'NVDA', interval: '1d', bars: multiYearBars }, 'NVDA');
  assert.equal(multiYear.minMonth, '2022-01');
  assert.equal(multiYear.maxMonth, '2026-11');
  assert.equal(multiYear.currentMonth, '2026-12');
  assert.equal(multiYear.defaultStart, '2022-01');

  // allowCurrentMonth enables partial current-month comparison
  const partial = compareQqqFrequencies(prices, { start: '2024-05', end: '2024-05', budget: 120, allowCurrentMonth: true });
  assert.equal(partial.isPartialEnd, true);
  assert.equal(partial.startDate, '2024-05-01');
  assert.equal(partial.endDate, '2024-05-01');
  assert.equal(partial.strategies[0].value, 120);

  const result = compareQqqFrequencies(prices, { start: '2024-03', end: '2024-04', budget: 120 });
  assert.equal(result.strategies[0].points.length, 8);
  assert.ok(Math.abs(result.strategies[2].points.at(-1).value - result.strategies[2].value) < 1e-10);
});

test('flat market retains unspent monthly cash across a partial cross-month week', async () => {
  const { compareQqqFrequencies } = await import('../src/core/qqq-frequency.js');
  const bars = ['2026-08-31','2026-09-28','2026-09-30','2026-10-01','2026-10-02'].map(d => [d,100]);
  const { strategies } = compareQqqFrequencies(bars, { start:'2026-09', end:'2026-10', budget:1000, allowCurrentMonth:true });
  for (const s of strategies) {
    assert.equal(s.value, 2000); assert.equal(s.gain, 0); assert.equal(s.averageCost, 100);
    assert.deepEqual(s.points.map(p => p.value), [1000,1000,2000,2000]);
  }
});
