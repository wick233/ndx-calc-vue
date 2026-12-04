const assert = require('node:assert/strict');
const test = require('node:test');
const { runBacktest, btPath, btMixPath, mixInitial, mixStep, buildMixData } = require('../src/core/backtest.js');

// 默认本金 100、不定投、投 1 年；over 可换年限、加停投/支出/止盈。
function run(closes, over = {}) {
  const plan = { yrs: 1, lump: 100, payAt: () => 0, pts: [{ val: 100, prin: 100 }], ...over };
  return runBacktest(plan, { key: 'qqq', name: 'QQQ', data: { start: '2000-01', end: '2001-02', closes } });
}

test('exactly one year of returns yields one valid window', () => {
  const result = run(Array(13).fill(100));
  assert.equal(result.count, 1, result.err);
  assert.equal(result.med, 100);
});

test('two complete windows are shown and their median averages both outcomes', () => {
  const result = run([...Array(13).fill(100), 200]);
  assert.equal(result.count, 2, result.err);
  assert.equal(result.med, 150);
});

test('less than one year cannot produce a complete window', () => {
  assert.match(run(Array(12).fill(100)).err, /至少 1 年/);
});

test('four windows use the midpoint rather than the higher middle outcome', () => {
  const result = run([...Array(13).fill(100), 200, 300, 400]);
  assert.equal(result.count, 4);
  assert.equal(result.med, 250);
});

// ---- 停投后每月支出:行情全平(月收益为 0),本金 100,第 1 年末停投,第 2 年每月取钱 ----
const flatTwoYears = Array(25).fill(100);

test('money withdrawn after the stop counts as return, not as a loss', () => {
  const result = run(flatTwoYears, { yrs: 2, stop: 1, spend: 5 });
  assert.equal(result.count, 1, result.err);
  assert.equal(result.med, 40);         // 期末账户里还剩 100 − 12×5
  assert.equal(result.medTot, 100);     // 加上取出的 60,正好保本
  assert.equal(result.lossPct, 0);      // 以前只看期末余额 40 < 100,会算成亏损
  assert.equal(result.ruin.n, 0);
});

test('a window drained before the end is counted as depleted, with what was actually withdrawn', () => {
  const result = run(flatTwoYears, { yrs: 2, stop: 1, spend: 30 });
  assert.equal(result.med, 0);
  assert.equal(result.medTot, 100);     // 只取得出账户里有的 100,不是 12×30
  assert.equal(result.lossPct, 0);
  assert.equal(result.ruin.n, 1);
  assert.equal(result.ruin.pct, 100);
  assert.equal(result.ruin.first.m, 16); // 12 个月不动,再取 30、30、30、10
});

test('a plan without a withdrawal phase reports no depletion figure', () => {
  assert.equal(run(Array(13).fill(100)).ruin, null);
  assert.equal(run(flatTwoYears, { yrs: 2, stop: 1, spend: 0 }).ruin, null);
});

test('inflation-indexed withdrawals apply to all three strategies and the chart band', () => {
  const plan = {
    yrs: 2, stop: 1, spend: 5, spendAt: (m) => m >= 12 ? 6 : 5,
    lump: 100, payAt: (m) => m < 12 ? 1 : 0, tp: { x: 0.5, y: 0.5 }, bankM: 0,
    pts: [{ val: 40, prin: 112 }],
  };
  const result = run(flatTwoYears, plan);
  assert.equal(result.med, 40);
  assert.equal(result.medTot, 112);
  assert.equal(result.one.med, 40);
  assert.equal(result.tp.med, 40);
  assert.deepEqual(Array.from(result.band.lo), [100, 112, 40]);
  assert.ok(Math.abs(result.irr.med) < 1e-10);
  for (const strategy of [undefined, 'one', 'tp']) {
    assert.equal(btPath(plan, result.rets, 0, strategy).at(-1), 40);
  }
});

test('annualized cash-flow return recovers a known monthly growth rate', () => {
  const result = run(Array.from({ length: 13 }, (_, i) => 100 * 1.01 ** i), { payAt: () => 25 });
  assert.ok(Math.abs(result.irr.med - (1.01 ** 12 - 1)) < 1e-10);
});

test('portfolio return is a rate, so the chart does not add one twice', () => {
  const result = mixStep([60, 30], 10, [1.02, 1], [0.6, 0.3, 0.1], 'new', 0, 1, 1);
  assert.ok(Math.abs(result.return - 0.012) < 1e-12);
  assert.ok(Math.abs(100 * (1 + result.return) - 101.2) < 1e-12);
});

test('portfolio chart path compounds constituent returns instead of monthly multipliers', () => {
  const returns = [Array(12).fill(1.02), Array(12).fill(1)];
  const bt = { data: { weights: [0.6, 0.3, 0.1], rebal: 'new', cashRate: 1, assetRets: returns } };
  const path = btMixPath({ yrs: 1, lump: 100, payAt: () => 0 }, bt, 0);
  assert.equal(path.length, 13);
  assert.ok(path[12] > 100 && path[12] < 120, `unexpected portfolio value ${path[12]}`);
});

test('peak drawdown ignores deposits; annual bands interpolate across all windows', () => {
  const drawdown = run([100, 150, ...Array(11).fill(75)], { payAt: () => 1000 });
  assert.equal(drawdown.ddWorst.v, -0.5);
  assert.equal(drawdown.dipWorst.v, -0.25);
  const band = run([...Array(13).fill(100), 200]);
  assert.deepEqual(Array.from(band.band.lo), [100, 125]);
  assert.deepEqual(Array.from(band.band.hi), [100, 175]);
});

test('take-profit sells the configured share once the gain threshold is hit', () => {
  // 第 1 个月涨 50% 触发:卖出一半落袋;第 2 个月腰斩,只有剩下那一半跟着跌
  const result = run([100, 150, 75, ...Array(10).fill(75)], { tp: { x: 0.5, y: 0.5 }, bankM: 0 });
  assert.equal(result.count, 1, result.err);
  assert.equal(result.med, 75);         // 一直拿着:100 → 150 → 75
  assert.equal(result.tp.med, 112.5);   // 止盈:落袋 75 + 剩下的 75 腰斩成 37.5
  assert.equal(result.tp.hitPct, 100);
  assert.equal(result.tp.winPct, 100);
  assert.equal(btPath({ yrs: 1, lump: 100, payAt: () => 0, tp: { x: 0.5, y: 0.5 }, bankM: 0 }, result.rets, 0, 'tp').at(-1), result.tp.med);
});

test('mix aligns different calendars and rebalances monthly with a cash sleeve', () => {
  const assets = [
    { start: '2000-01', closes: [50, 100, 200, 100, 200] },
    { start: '2000-02', closes: [100, 50, 100] },
  ];
  const fxData = { start: '2000-02', closes: [7, 8, 7] };
  let fxOn = false;
  const mixData = (weights, mode = '1') => buildMixData(assets, { weights, mode, fxData, fxOn, fee: 1.2 });
  const equity = mixData([0.5, 0.5, 0]);
  assert.equal(equity.start, '2000-02');
  assert.equal(equity.end, '2000-04');
  assert.ok(Math.abs(equity.closes[2] - 1.249 ** 2) < 1e-12);
  assert.equal(equity.returns.length, 2);
  assert.ok(Math.abs(equity.returns[1] - (equity.closes[2] / equity.closes[1])) < 1e-12);
  const quarterly = mixData([0.5, 0.5, 0], '3');
  assert.notEqual(quarterly.closes[2], equity.closes[2]);
  const buyOnly = mixData([0.5, 0.5, 0], 'new');
  assert.equal(buyOnly.rebal, 'new');
  assert.equal(buyOnly.returns.length, 2);
  assert.ok(Math.abs(mixData([0, 0, 1]).closes[2] - 1.015 ** (2 / 12)) < 1e-12);
  fxOn = true;
  const fx = mixData([0.5, 0.5, 0]);
  assert.ok(Math.abs(fx.closes[1] - (1.25 * 8 / 7 - 0.001)) < 1e-12);
  assert.ok(Math.abs(mixData([0, 0, 1]).closes[2] - 1.015 ** (2 / 12)) < 1e-12);
});

test('mix stepping adds staged contributions without selling existing holdings', () => {
  const weights = [0.5, 0.25, 0.25];
  const first = mixStep([50, 25], 25, [2, 0.5], weights, 'new', 0, 1, 1);
  assert.deepEqual(Array.from(first.positions), [100, 12.5]);
  assert.equal(first.cash, 25);
  assert.equal(first.value, 137.5);
  const staged = mixStep(first.positions, first.cash, [1, 1], weights, 'new', 20, 2, 1);
  // 纳指已超配(100 > 目标 78.75),新钱只补标普(差 26.875)和现金(差 14.375),按差额比例分
  assert.equal(staged.positions[0], 100);
  assert.ok(Math.abs(staged.positions[1] - (12.5 + 20 * 26.875 / 41.25)) < 1e-9);
  assert.ok(Math.abs(staged.cash - (25 + 20 * 14.375 / 41.25)) < 1e-9);
  assert.ok(Math.abs(staged.value - 157.5) < 1e-9);
  const quarterly = mixStep(first.positions, first.cash, [1, 1], weights, '3', 20, 2, 1);
  assert.deepEqual(Array.from(quarterly.positions), [110, 17.5]);
  const quarterEnd = mixStep(quarterly.positions, quarterly.cash, [1, 1], weights, '3', 0, 3, 1);
  assert.ok(Math.abs(quarterEnd.positions[0] / quarterEnd.value - 0.5) < 1e-12);
  assert.ok(Math.abs(quarterEnd.positions[1] / quarterEnd.value - 0.25) < 1e-12);
});

test('mix backtest uses staged portfolio holdings and matches its one-time path', () => {
  const data = { start: '2000-01', end: '2002-01', closes: Array(25).fill(1),
    weights: [0.5, 0.5, 0], cashRate: 1, rebal: 'new',
    assetRets: [Array(24).fill(1.1), Array(24).fill(0.9)], returns: Array(24).fill(1) };
  const plan = { yrs: 1, lump: 100, stop: 0, spend: 0, payAt: (m) => m < 6 ? 10 : 0,
    pts: [{ val: 160, prin: 160 }], tp: null, bankM: 1, goalTarget: 0 };
  const result = runBacktest(plan, { key: 'mix', name: '组合', data, rebal: 'new' });
  let expected = mixInitial(100, [0.5, 0.5, 0]);
  for (let m = 0; m < 12; m++) {
    const step = mixStep(expected.positions, expected.cash, [1.1, 0.9], [0.5, 0.5, 0], 'new', m < 6 ? 10 : 0, m + 1, 1);
    expected = { positions: step.positions, cash: step.cash };
  }
  assert.ok(Math.abs(result.med - (expected.positions[0] + expected.positions[1] + expected.cash)) < 1e-10);
  assert.equal(result.count, 13);
});

test('dip-buying multiplies contributions when drawdown hits threshold and matches btPath', () => {
  // 12 months: drops 25% in month 2 (100 -> 75), stays at -22% (78) in month 3, then recovers
  const closes = [100, 100, 75, 78, 90, 100, 100, 100, 100, 100, 100, 100, 100];
  const data = { start: '2020-01', end: '2021-01', closes };
  const plan = {
    yrs: 1, lump: 0, stop: 0, spend: 0, payAt: () => 100,
    pts: [{ val: 1200, prin: 1200 }], tp: null, dipBuy: { x: 0.2, m: 2 }, bankM: 1, goalTarget: 0,
  };
  const result = runBacktest(plan, { key: 'ndx', name: '纳指100', data });
  assert.equal(result.count, 1);
  assert.equal(result.dipBuy.hitPct, 100);
  // Months 2 and 3 (index 1: 100->75 is -25%; index 2: 75->78 is -22% from peak 100) trigger 2x = +200 extra
  assert.equal(result.dipBuy.medCost, 1400);
  const path = btPath(plan, result.rets, 0, 'dip');
  assert.ok(Math.abs(path[12] - result.dipBuy.med) < 1e-9);
});

test('backtestSpecificStart computes max loss and underwater recovery duration', async () => {
  const { backtestSpecificStart } = await import('../src/core/backtest.js');
  const data = { start: '2020-01', end: '2020-05', closes: [100, 70, 50, 60, 120] };
  const d = { lump: 1000, yrs: 2, stop: 0, spend: 0, payAt: () => 0 };
  const res = backtestSpecificStart(d, data, '2020-01', { divOn: false, fee: 0 });
  assert.equal(res.startYm, '2020-01');
  assert.equal(res.endYm, '2020-05');
  assert.equal(res.elapsedMonths, 4);
  assert.ok(Math.abs(res.maxLossPct - (-50)) < 1e-6);
  assert.equal(res.maxLossYm, '2020-03');
  assert.equal(res.longestUnderwaterMonths, 3);
  assert.equal(res.longestUnderwaterStartYm, '2020-02');
  assert.equal(res.longestUnderwaterRecoveryYm, '2020-05');
  assert.equal(res.stillUnderwater, false);
  assert.ok(Math.abs(res.value - 1200) < 1e-6);
});
