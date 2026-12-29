const test = require('node:test');
const assert = require('node:assert/strict');

test('scaled SVG pointer snaps to nearest sample and tooltip flips at the edge', async () => {
  const { chartIndex, tooltipLeft } = await import('../src/calculator/chart-geometry.js');
  const box = { left: 100, width: 200 };
  const index = x => chartIndex(x, box, 400, 50, 300, 12);
  assert.deepEqual([90, 125, 200, 210, 300].map(index), [0, 0, 6, 7, 12]);
  assert.equal(tooltipLeft(40, 200, 100, 14), 54);
  assert.equal(tooltipLeft(180, 200, 100, 12), 68);
  assert.equal(tooltipLeft(90, 200, 220, 12), 0);
});
