import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { preview } from 'vite';

test('goal progress uses the saved baseline and reacts to years without rewriting snapshots', async () => {
  const server = await preview({ preview: { host: '127.0.0.1', port: 0 } });
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    page.setDefaultTimeout(3500);
    await page.route('**/api/**', route => route.fulfill({ json: {
      goal: { targetYears: 2, expectedAnnualReturnPct: 8 },
      plans: [{ id: 'a', currency: 'CNY', symbol: '021000', amount: 500, active: true, frequency: 'monthly' }],
      executionSummary: [{ planId: 'a', totalShares: 1000, pricedAmount: 900, pricedCount: 1 }],
      price: 2.5, date: '2026-01-05',
    } }));
    const raw = JSON.stringify({ start: '2025-01-01', initial: 1000, monthly: 100, annualPct: 0,
      observations: [{ day: '2025-01-01', value: 1000, source: '' },
        { day: '2026-01-02', value: 2080, source: '' }] });
    await page.addInitScript(data => localStorage.setItem('qd_goal_observations_v1', data), raw);
    await page.clock.setFixedTime(new Date('2026-01-06T08:00:00Z'));
    await page.goto(`http://127.0.0.1:${server.httpServer.address().port}/goal`);
    const panel = page.locator('#goal-progress');
    await panel.getByText(/落后约 1.2 个月/).waitFor();
    await panel.getByText(/需月投 ¥110.*增加 ¥10/).waitFor();
    await page.locator('#goal-years').fill('1');
    await panel.getByText(/已到期/).waitFor();
    assert.doesNotMatch(await panel.innerText(), /需月投/);
    assert.equal(await page.evaluate(() => localStorage.getItem('qd_goal_observations_v1')), raw);
    await page.locator('#goal-years').fill('2');
    await page.getByRole('button', { name: '记录本月持仓' }).click();
    await panel.getByText(/提前约 3.0 个月/).waitFor();
    await panel.getByText(/需月投 ¥75.*可减少 ¥25/).waitFor();
    assert.equal(await page.locator('#goal-track svg circle').count(), 2);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  } finally { await browser.close(); server.httpServer.close(); }
});
