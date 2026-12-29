import assert from 'node:assert/strict';
import { test } from 'node:test';
import { chromium } from 'playwright';
import { preview } from 'vite';

test('metric explanations are keyboard and touch accessible on narrow screens', async t => {
  const server = await preview({ preview: { host: '127.0.0.1', port: 0, open: false } });
  t.after(() => server.httpServer.close());
  const origin = `http://127.0.0.1:${server.httpServer.address().port}`;
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({ hasTouch: true, serviceWorkers: 'block', viewport: { width: 360, height: 740 } });
  page.setDefaultTimeout(3000);
  await page.route('**/*', route => route.request().url().startsWith(origin) ? route.continue() : route.abort());
  await page.goto(origin);
  const trigger = page.getByRole('button', { name: '投资收益说明', exact: true });
  assert.equal(await trigger.count(), 1);
  await trigger.press('Enter');
  const dialog = page.getByRole('dialog', { name: '投资收益' });
  assert.match(await dialog.innerText(), /累计取出/);
  assert.ok(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth && el.offsetWidth <= innerWidth));
  await page.keyboard.press('Escape');
  assert.equal(await dialog.isVisible(), false);
  assert.ok(await trigger.evaluate(el => document.activeElement === el));
  await page.getByRole('button', {name:'累计投入本金说明'}).tap();
  assert.match(await page.getByRole('dialog').innerText(), /初始本金/);
  await page.keyboard.press('Escape');
  await page.goto(origin + '/goal');
  await page.getByRole('button', {name:'目标月投说明'}).tap();
  assert.match(await page.getByRole('dialog').innerText(), /期限/);
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: '当前可持续月收益说明' }).tap();
  const income = page.getByRole('dialog', { name: '当前可持续月收益' });
  assert.match(await income.innerText(), /安全提取率/);
  await income.getByRole('button', { name: '关闭' }).tap();
  assert.equal(await income.isVisible(), false);

  await page.route('**/api/top100/index-history/ndx100*', route => route.fulfill({
    json: { bars: [['2025-01-02', 100, 101, 99, 102], ['2025-01-03', 101, 102, 99, 103]] },
  }));
  await page.goto(origin + '/market');
  for (const [name, explanation] of [['距区间高点回撤', /最新值/], ['区间最大回撤', /最深的跌幅/]]) {
    await page.getByRole('button', { name: `${name}说明` }).tap();
    const detail = page.getByRole('dialog', { name });
    assert.match(await detail.innerText(), explanation);
    await page.keyboard.press('Escape');
  }
});
