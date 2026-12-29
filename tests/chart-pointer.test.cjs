const test = require('node:test');
const assert = require('node:assert/strict');

test('chart hover tracks one touch drag, persists on release, and hides on cancel or mouse exit', async () => {
  const { bindChartPointer } = await import('../src/calculator/chart-pointer.js');
  const rect = new EventTarget();
  const calls = [];
  bindChartPointer(rect, e => calls.push(e.clientX), () => calls.push('hide'));
  function fire(type, clientX, pointerId = 1, pointerType = 'touch') {
    rect.dispatchEvent(Object.assign(new Event(type), { clientX, pointerId, pointerType }));
  }
  fire('pointermove', 0);
  fire('pointerdown', 1);
  fire('pointermove', 2, 2);
  fire('pointermove', 3);
  fire('pointerup');
  fire('pointerleave');
  fire('pointermove', 4);
  fire('pointerdown', 5);
  fire('pointercancel');
  fire('pointermove', 6, 3, 'mouse');
  fire('pointerleave', 7, 3, 'mouse');
  assert.deepEqual(calls, [1, 3, 5, 'hide', 6, 'hide']);
});
