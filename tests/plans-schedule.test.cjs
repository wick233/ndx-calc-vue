const { test } = require('node:test');
const assert = require('node:assert/strict');
const monthly = { symbol: ' qqq ', amount: 100.01, currency: 'USD', frequency: 'monthly', day: 31, time: '09:00' };

test('validates plan inputs and defaults to enabled', async () => {
  const { normalizePlan } = await import('../server/plans-schedule.js');
  assert.deepEqual(normalizePlan(monthly), { ...monthly, symbol: 'QQQ', active: true });
  assert.equal(normalizePlan({ ...monthly, notifyQuote: false }).notifyQuote, false);
  for (const change of [{ amount: '100' }, { amount: 100.001 }, { day: 32 }, { time: '24:00' }, { active: 'false' }, { notifyQuote: 'no' }, { frequency: 'weekly', day: 8 }]) {
    assert.throws(() => normalizePlan({ ...monthly, ...change }));
  }
  const portfolio = normalizePlan({
    ...monthly,
    symbol: 'IGNORED',
    portfolio: { legs: [{ symbol: '021000', weightPct: 60, label: '纳指 100' }, { symbol: '513650', weightPct: 30 }], cashPct: 10 },
  });
  assert.equal(portfolio.symbol, 'PORTFOLIO');
  assert.deepEqual(portfolio.portfolio, {
    legs: [{ symbol: '021000', weightPct: 60, label: '纳指 100' }, { symbol: '513650', weightPct: 30 }],
    cashPct: 10,
  });
  assert.throws(() => normalizePlan({ ...monthly, portfolio: { legs: [{ symbol: '021000', weightPct: 60 }, { symbol: '021000', weightPct: 30 }] } }));
  assert.throws(() => normalizePlan({ ...monthly, portfolio: { legs: [{ symbol: '021000', weightPct: 60 }, { symbol: '513650', weightPct: 50 }] } }));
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

test('supports daily frequency across weekends and US market holidays', async () => {
  const { nextReminder, normalizePlan } = await import('../server/plans-schedule.js');
  const daily = normalizePlan({ symbol: 'qqq', amount: 50, currency: 'USD', frequency: 'daily', time: '09:00' });
  assert.deepEqual(daily, { symbol: 'QQQ', amount: 50, currency: 'USD', frequency: 'daily', day: 1, time: '09:00', active: true });
  assert.throws(() => normalizePlan({ ...daily, day: 2 }));
  // Thursday 2026-07-02 08:59 Beijing -> same day 09:00 Beijing (01:00Z)
  assert.equal(nextReminder(daily, Date.parse('2026-07-02T00:59:00Z')), Date.parse('2026-07-02T01:00:00Z'));
  // Thursday 2026-07-02 09:00 Beijing -> skips Friday 2026-07-03 (Independence Day observed) & weekend -> Monday 2026-07-06 09:00 Beijing
  assert.equal(nextReminder(daily, Date.parse('2026-07-02T01:00:00Z')), Date.parse('2026-07-06T01:00:00Z'));
  // Saturday 2026-07-04 -> Monday 2026-07-06 09:00 Beijing
  assert.equal(nextReminder(daily, Date.parse('2026-07-04T05:00:00Z')), Date.parse('2026-07-06T01:00:00Z'));
});
