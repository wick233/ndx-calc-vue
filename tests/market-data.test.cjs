const {test} = require('node:test');
const assert = require('node:assert/strict');
test('FX labels distinguish dated monthly observation from fallback, including missing last value', async () => {
  const { fxObservation } = await import('../src/data/market-service.js');
  assert.equal(fxObservation(null).kind,'estimate');
  const fx = fxObservation({end:'2026-01',closes:[7.01,null],source:'test'});
  assert.deepEqual([fx.rate,fx.date,fx.kind], [7.01,'2025-12','snapshot']);
});
