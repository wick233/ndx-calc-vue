const test = require('node:test');
const assert = require('node:assert/strict');
const { recordObservation } = require('../src/core/goal-risk.js');
const { goalProgress } = require('../src/core/goal-progress.js');

const start = recordObservation(null, '2025-12-20', 1000, 100, 0);
const feb = value => recordObservation(start, '2026-02-01', value, 999, 9);

test('calendar gap counts toward horizon without adding observations', () => {
  const log = feb(1100);
  const before = JSON.stringify(log);
  const result = goalProgress(log, 1);
  assert.equal(result.months, -1);
  assert.equal(result.remaining, 10);
  assert.equal(result.target, 2200);
  assert.equal(result.required, 110);
  assert.equal(result.adjustment, 10);
  assert.equal(JSON.stringify(log), before);
});

test('equivalent month follows compounding, not the size of a deposit', () => {
  const log = recordObservation(null, '2025-01-01', 1000, 0, 12);
  const later = recordObservation(log, '2025-07-01', 1120);
  const result = goalProgress(later, 1);
  assert.ok(Math.abs(result.months - 6) < 1e-8);
  assert.equal(result.required, 0);
  assert.equal(goalProgress(feb(1350), 1).months, 1.5);
  assert.equal(goalProgress(feb(1350), 1).adjustment, -15);
  assert.equal(goalProgress(feb(5000), 1).adjustment, -100);
  assert.equal(goalProgress(start, 1).months, 0);
});

test('no extrapolated history, declining or flat schedule, or unreachable month', () => {
  assert.equal(goalProgress(feb(900), 1).reason, 'before');
  for (const rate of [0, -5]) {
    const log = recordObservation(null, '2025-01-01', 1000, 0, rate);
    assert.equal(goalProgress(log, 1).reason, 'nonGrowing');
  }
  const capped = recordObservation(null, '2025-01-01', 1000, 10, -5);
  assert.equal(goalProgress(recordObservation(capped, '2025-02-01', 5000), 1).reason, 'unreachable');
});

test('at or past deadline never invents another payment', () => {
  for (const day of ['2026-12-21', '2027-01-01']) {
    const result = goalProgress(recordObservation(start, day, 2100), 1);
    assert.equal(result.target, 2200);
    assert.equal(result.required, null);
    assert.equal(result.adjustment, null);
  }
});

test('adjusted month-end payments recover the compounded baseline at maturity', () => {
  const original = recordObservation(null, '2025-01-01', 1000, 100, 8);
  const result = goalProgress(recordObservation(original, '2025-10-01', 1500), 2);
  const grow = (balance, payment, months) => {
    for (let i = 0; i < months; i++) balance = balance * 1.08 ** (1 / 12) + payment;
    return balance;
  };
  assert.ok(Math.abs(grow(1500, result.required, 15) - grow(1000, 100, 24)) < 1e-8);
});
