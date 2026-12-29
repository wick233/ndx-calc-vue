import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { preview } from 'vite';

test('risk scenarios react; snapshots require complete live prices and explicit local action', async () => {
  const server = await preview({ preview: { host: '127.0.0.1', port: 0 } });
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({viewport: {width: 390, height: 844}});
    page.setDefaultTimeout(3500);
    let price = null;
    await page.route('**/api/**', route => {
      const path = new URL(route.request().url()).pathname;
      if (path.endsWith('/goal')) return route.fulfill({ json: {goal: {extraCapital: 50000}} });
      if (path.endsWith('/021000')) return route.fulfill({ json: { price, date: '2026-12-15' } });
      return route.fulfill({ json: {plans: [{id:'a',currency:'CNY',symbol:'021000',amount:100,active:true,frequency:'monthly'}],
        executionSummary:[{planId:'a',totalShares:1000,pricedAmount:900,pricedCount:1}] } });
    });
    await page.clock.setFixedTime(new Date('2026-12-18T08:00:00Z'));
    await page.goto(`http://127.0.0.1:${server.httpServer.address().port}/goal`);
    const risk = page.locator('#goal-risk');
    await risk.getByText('退休时下跌 30%').waitFor();
    const before = await risk.innerText();
    await page.locator('#goal-years').fill('5');
    assert.notEqual(before, await risk.innerText());
    const save = page.getByRole('button', { name: '记录本月持仓' });
    assert.ok(await save.isDisabled());
    price = 1.2;
    await page.reload();
    await save.click();
    await page.getByText(/实际 ¥1,200/).waitFor();
    await page.getByRole('button', {name:'临时手动模拟'}).click();
    assert.equal(await save.count(), 0);
    await page.clock.setFixedTime(new Date('2027-02-16T08:00:00Z'));
    price = 1.5;
    await page.reload();
    await save.click();
    await page.getByText(/实际 ¥1,500/).waitFor();
    assert.equal(await page.locator('#goal-track svg circle').count(), 2);
    assert.equal(await page.locator('#goal-track svg line').count(), 0);
    await page.locator('#goal-track summary').click();
    await page.getByText(/2027-01 .*未记录/).waitFor();
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await page.setViewportSize({width:1200,height:850});
    assert.ok((await page.locator('#goal-track svg').boundingBox()).width > 500);
    page.once('dialog', d => d.dismiss());
    await page.getByText('清除本机快照').click();
    assert.equal(await page.locator('#goal-track svg circle').count(), 2);
    page.once('dialog', d => d.accept());
    await page.getByText('清除本机快照').click();
    await page.reload();
    await page.getByText(/暂无快照/).waitFor();
  } finally { await browser.close(); server.httpServer.close(); }
});
