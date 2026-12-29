const test = require('node:test');
const assert = require('node:assert/strict');

test('projection respects stage stop, inflation, depletion and monthly tracking', async () => {
  const { computeProjection, solveMon } = await import('../src/core/calculator-projection.js');
  const inputs = { lump: 0, mon: 100, yrs: 3, net: 0, stop: 3, spend: 100,
    stages: [{ y: 2, amt: 0 }], infl: 0.1, spendInfl: true };
  const result = computeProjection(inputs, true);
  assert.equal(result.stop, 1);
  assert.equal(result.payAt(12), 0);
  assert.equal(result.monthlyValues.length, 37);
  assert.equal(result.monthlyValues[13], 1090);
  assert.equal(result.depleteM, 23);
  assert.ok(Math.abs(result.drawn - 1200) < 1e-8);
  const endValue = mon => computeProjection({ ...inputs, mon }).pts.at(-1).val;
  assert.equal(solveMon(119, endValue), 241);
  assert.equal(solveMon(1, () => 1), 0);
  assert.equal(solveMon(1, () => 0), null);
});
