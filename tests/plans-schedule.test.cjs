const { test } = require('node:test');
const assert = require('node:assert/strict');
const monthly = { symbol: ' qqq ', amount: 100.01, currency: 'USD', frequency: 'monthly', day: 31, time: '09:00' };

test('validates plan inputs and defaults to enabled', async () => {
  const { normalizePlan } = await import('../server/plans-schedule.js');
  assert.deepEqual(normalizePlan(monthly), { ...monthly, symbol: 'QQQ', active: true });
  for (const change of [{ amount: '100' }, { amount: 100.001 }, { day: 32 }, { time: '24:00' }, { active: 'false' }, { frequency: 'weekly', day: 8 }]) {
    assert.throws(() => normalizePlan({ ...monthly, ...change }));
  }
});

test('clamps month end and preserves shifted occurrences across month boundaries', async () => {
  const { nextReminder, normalizePlan } = await import('../server/plans-schedule.js');
  const plan = normalizePlan(monthly);
  for (const [after, expected] of [
    ['2027-02-02T00:00:00Z', '2027-03-01T01:00:00Z'],
    ['2027-03-01T00:59:00Z', '2027-03-01T01:00:00Z'],
    ['2027-03-01T01:00:00Z', '2027-03-31T01:00:00Z'],
    ['2027-12-30T00:00:00Z', '2027-12-31T01:00:00Z'],
  ]) assert.equal(nextReminder(plan, Date.parse(after)), Date.parse(expected));
  assert.equal(nextReminder({ ...plan, active: false }, Date.now()), null);
});

test('rolls over observed holidays and weekends at the chosen Beijing time', async () => {
  const { nextReminder, normalizePlan } = await import('../server/plans-schedule.js');
  const plan = normalizePlan({ ...monthly, frequency: 'weekly', day: 5, time: '00:15' });
  assert.equal(nextReminder(plan, Date.parse('2026-07-05T00:00:00Z')), Date.parse('2026-07-05T16:15:00Z'));
  assert.equal(nextReminder(plan, Date.parse('2027-03-24T00:00:00Z')), Date.parse('2027-03-28T16:15:00Z'));
});
