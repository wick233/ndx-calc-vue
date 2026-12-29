const test = require('node:test');
const assert = require('node:assert/strict');

test('portfolio fields normalize weights, symbols and daily schedules before validation', async () => {
  const { planFields, validationError } = await import('../src/core/plan-form.js');
  const form = {
    mode: 'portfolio', amount: 200, currency: 'USD', frequency: 'daily', day: 5, time: '09:00',
    portfolioLegs: [{ symbol: ' qqq ', weightPct: '55.56' }], notifyQuote: false,
  };
  const plan = planFields(form);
  assert.deepEqual(plan.portfolio, { legs: [{ symbol: 'QQQ', weightPct: 55.6 }], cashPct: 44.4 });
  assert.equal(plan.day, 1);
  assert.equal(plan.notifyQuote, false);
  assert.equal(validationError(plan, '200', form), '');
  assert.match(validationError(plan, '200.001', form), /金额/);
  assert.match(validationError(plan, '200', { dipEnabled: true, dipThreshold: '4.99' }), /阈值/);
  form.portfolioLegs.push({ symbol: 'QQQ', weightPct: 10 });
  assert.match(validationError(planFields(form), '200', form), /重复/);
});
