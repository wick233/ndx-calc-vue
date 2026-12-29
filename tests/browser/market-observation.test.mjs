import assert from 'node:assert/strict';
import { test } from 'node:test';
import { chromium } from 'playwright';
import { preview } from 'vite';

test('each market dataset displays its own provider, observation and fallback', async t => {
  const server = await preview({ preview: { host: '127.0.0.1', port: 0, open: false } });
  t.after(() => server.httpServer.close());
  const origin = `http://127.0.0.1:${server.httpServer.address().port}`;
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({ serviceWorkers: 'block', viewport: { width: 390, height: 844 } });
  page.setDefaultTimeout(5000);
  const bars = [['2025-01-02', 100, 101, 99, 102], ['2025-01-03', 101, 102, 99, 103]];
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) return route.abort();
    if (!url.pathname.startsWith('/api/')) return route.continue();
    const responses = {
      'index-history/ndx100': { bars },
      indices: [{ id: 'sp500', name: '标普500' }],
      stocks: [{ symbol: 'AAPL', name: 'Apple', constituentSource: 'bundled', constituentFallback: true }],
      rank: [{ symbol: 'AAPL', chg_pct: 17, date: '2025-02-05', rankSource: 'yahoo', rankFallback: true },
        { symbol: 'ABC', chg_pct: 3, date: '2025-02-06', rankSource: 'tencent', rankFallback: false }],
      'stock/AAPL': { bars },
      'fundamentals/AAPL': { updated_at: 1777777777, metrics: { market_cap: 1e9 }, capSource: 'bundled' },
    };
    const json = responses[url.pathname.slice('/api/top100/'.length)];
    return json ? route.fulfill({ json }) : route.fulfill({ status: 503, json: {} });
  });
  await page.goto(`${origin}/market`);
  await page.getByRole('button', { name: '双指数对比 (%)' }).click();
  await page.getByText(/Yahoo Finance.*2025-01-03/).first().waitFor();
  const { source, end } = await page.evaluate(() => window.SPX_DATA);
  const fallback = await page.getByText(/回退.*月度快照/).first().innerText();
  assert.ok(fallback.includes(source) && fallback.includes(end) && !fallback.includes(`${end}-01`));
  await page.goto(`${origin}/top100?index=sp500`);
  await page.getByText(/成分名单.*内置.*回退.*日期未知/).waitFor();
  await page.getByText(/个股走势.*Yahoo Finance.*2025-01-03/).waitFor();
  await page.getByText(/市值.*内置.*日期未知/).first().waitFor();
  await page.getByText(/区间表现取自涨跌榜.*Yahoo Finance.*回退.*2025-02-05/).waitFor();
  await page.locator('.top100-toolbar').getByText('涨跌榜').click();
  await page.getByRole('button', { name: '当日', exact: true }).click();
  await page.locator('.top100-mover-grid').getByText(/Yahoo Finance.*回退.*2025-02-05/).first().waitFor();
  await page.locator('.top100-mover-grid').getByText(/腾讯.*2025-02-06/).first().waitFor();
});
