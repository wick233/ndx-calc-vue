import assert from 'node:assert/strict';
import { test } from 'node:test';
import { chromium } from 'playwright';
import { preview } from 'vite';

const marketFiles = ['ndx-data.js', 'spx-data.js', 'qqq-data.js', 'fx-data.js'];

test('production build runs the calculator and restores legacy share links', async () => {
  const server = await preview({ preview: { host: '127.0.0.1', port: 0, open: false } });
  const { port } = server.httpServer.address();
  const url = `http://127.0.0.1:${port}/`;
  let browser;
  try {
    for (const file of marketFiles) {
      const response = await fetch(url + file);
      assert.equal(response.status, 200);
      assert.match(await response.text(), /window\.[A-Z]+_DATA/);
    }
    browser = await chromium.launch();
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, acceptDownloads: true });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.route('**/*', route => route.request().url().startsWith(url) ? route.continue() : route.abort());
    await page.goto(url);
    await page.waitForFunction(() => document.getElementById('btgrid').children.length > 0);
    const hero = page.locator('#hero');
    const original = await hero.innerText();
    assert.notEqual(original, '—');
    await page.locator('#n_mon').fill('9000');
    assert.equal(await page.locator('#r_mon').inputValue(), '9000');
    assert.notEqual(await hero.innerText(), original);
    await page.reload();
    assert.equal(await page.locator('#n_mon').inputValue(), '9000');
    const chart = page.locator('#chartview');
    const table = page.locator('#tableview');
    await page.locator('#v_table').click();
    assert.equal(await table.isVisible(), true);
    assert.equal(await chart.isVisible(), false);
    assert.ok(await page.locator('#tbody tr').count() > 0);
    const download = page.waitForEvent('download');
    await page.locator('#b_csv').click();
    assert.match((await download).suggestedFilename(), /\.csv$/);
    await page.locator('#v_chart').click();
    assert.equal(await chart.isVisible(), true);
    const hash = '#s=' + encodeURIComponent(JSON.stringify({ v: 2, state: {
      f: { mon: '2500' }, s: { btidx: 'qqq' }, stages: []
    } }));
    await page.goto(url + hash);
    await page.reload();
    assert.equal(await page.locator('#n_mon').inputValue(), '2500');
    assert.equal(await page.locator('#s_btidx').inputValue(), 'qqq');
    await page.waitForFunction(() => document.getElementById('btgrid').children.length > 0);
    assert.deepEqual(errors, []);
  } finally {
    try { await browser?.close(); } finally {
      await new Promise((resolve, reject) => server.httpServer.close(error => error ? reject(error) : resolve()));
    }
  }
});
