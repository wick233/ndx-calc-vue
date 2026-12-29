import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { preview } from 'vite';

test('three nominal series share a scale; only adjacent recorded months connect', async () => {
  const server = await preview({ preview: { host: '127.0.0.1', port: 0 } });
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    page.setDefaultTimeout(3500);
    await page.route('**/api/**', route => route.fulfill({ json: {
      goal: { targetYears: 2, targetMonthlyIncome: 300, swrPct: 4, inflationPct: 3 },
      plans: [{ id: 'a', currency: 'CNY', symbol: '021000', amount: 500, active: true, frequency: 'monthly' }],
      executionSummary: [{ planId: 'a', totalShares: 1000, pricedAmount: 900, pricedCount: 1 }],
      price: 2.5, date: '2026-01-05',
    } }));
    const raw = JSON.stringify({ start: '2025-01-01', initial: 1000, monthly: 100, annualPct: 0,
      observations: [{ day: '2025-01-01', value: 1000, source: '' },
        { day: '2025-02-01', value: 1100, source: '' },
        { day: '2026-01-02', value: 2080, source: '' }] });
    await page.addInitScript(data => localStorage.setItem('qd_goal_observations_v1', data), raw);
    await page.clock.setFixedTime(new Date('2026-01-06T08:00:00Z'));
    await page.goto(`http://127.0.0.1:${server.httpServer.address().port}/goal`);
    const track = page.locator('#goal-track');
    await track.locator('svg').waitFor();
    const plan = track.locator('polyline.plan');
    const target = track.locator('polyline.target');
    assert.equal(await target.count(), 1);
    const coords = line => line.evaluate(el => Array.from(el.points, p => [p.x, p.y]));
    const original = await coords(plan);
    const threshold = await coords(target);
    assert.equal(original.length, 25);
    assert.equal(original[0][1], 150);
    assert.equal(threshold.at(-1)[1], 20);
    assert.equal(await track.locator('circle').count(), 3);
    assert.equal(await track.locator('line').count(), 1);
    await track.locator('summary').click();
    const rows = track.locator('tbody tr');
    assert.equal(await rows.count(), 25);
    assert.match(await rows.nth(12).innerText(), /90,000/);
    assert.match(await rows.last().innerText(), /92,700/);
    assert.match(await rows.last().innerText(), /未到期/);
    await page.locator('#goal-inflation').fill('0');
    assert.ok((await coords(target)).every(([, y]) => y === 20));
    await page.locator('#goal-monthly').fill('400');
    assert.match(await rows.last().innerText(), /120,000/);
    assert.match(await rows.last().innerText(), /3,400/);
    assert.equal(await page.evaluate(() => localStorage.getItem('qd_goal_observations_v1')), raw);
    const risk = await page.locator('#goal-risk').innerText();
    assert.match(risk, /乐观/);
    assert.match(risk, /连续亏损/);
    assert.match(risk, /第 25 个月/);
    for (const width of [320, 1200]) {
      await page.setViewportSize({ width, height: 800 });
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      assert.ok((await track.locator('svg').boundingBox()).height > 60);
    }
  } finally { await browser.close(); server.httpServer.close(); }
});
