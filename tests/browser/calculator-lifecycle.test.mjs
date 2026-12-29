import assert from 'node:assert/strict';
import { test } from 'node:test';
import { chromium } from 'playwright';
import { preview } from 'vite';

async function openCalculator(t) {
  const server = await preview({ preview: { host: '127.0.0.1', port: 0, open: false } });
  t.after(() => server.close());
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({ serviceWorkers: 'block' });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const url = `http://127.0.0.1:${server.httpServer.address().port}/`;
  await page.route('**/*', route => {
    if (route.request().url().startsWith(url)) return route.continue();
    if (!route.request().url().includes('push2his')) return route.abort();
    // Keep the JSONP callbacks outstanding without reaching a live provider.
    return route.fulfill({ contentType: 'application/javascript', body: '' });
  });
  await page.goto(url);
  await page.waitForSelector('#btgrid > *');
  return { page, errors, url };
}

test('calculator unmount cancels live data, pending renders and media listeners', async t => {
  const { page, errors } = await openCalculator(t);
  await page.fill('#n_mon', '1234');
  await page.evaluate(() => document.querySelector('#app').__vue_app__.unmount());
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.waitForTimeout(250);
  assert.deepEqual(await page.evaluate(() => Object.keys(window).filter(k => k.startsWith('qd_jsonp_'))), []);
  assert.equal(await page.locator('script[src*="push2his"]').count(), 0);
  assert.deepEqual(errors, []);
});

test('calculator preset undo and versioned shares retain stages without replacing local inputs', async t => {
  const { page, errors, url } = await openCalculator(t);
  page.setDefaultTimeout(5000);
  await page.evaluate(() => {
    navigator.clipboard.writeText = async text => { window.sharedLink = text; };
  });
  await page.selectOption('#s_frequency', 'weekly');
  await page.fill('#n_mon', '730');
  await page.click('#adv_details summary');
  await page.click('#stage_add');
  const amount = page.locator('#stage_rows input').last();
  await amount.fill('4321');
  await page.click('[data-preset=goal]');
  assert.equal(await page.locator('#stage_rows input').count(), 0);
  await page.click('#b_undo');
  assert.equal(await amount.inputValue(), '4321');
  assert.equal(await page.inputValue('#s_frequency'), 'weekly');
  await page.click('#b_share');
  await page.waitForFunction(() => document.querySelector('#share-note').textContent.length > 0);
  const link = await page.evaluate(() => window.sharedLink);
  assert.ok(link.startsWith(url + '#s='));
  assert.equal(JSON.parse(decodeURIComponent(link.split('#s=')[1])).v, 3);
  const saved = () => page.evaluate(() => JSON.parse(localStorage.getItem('qd_calc_state_v1')).f.mon);
  await page.fill('#n_mon', '810');
  assert.equal(await saved(), '810');
  await page.goto('about:blank');
  await page.goto(link);
  await page.waitForSelector('#btgrid > *');
  assert.equal(await page.inputValue('#n_mon'), '730');
  assert.equal(await amount.inputValue(), '4321');
  assert.equal(await saved(), '810');
  await page.fill('#n_mon', '820');
  assert.equal(await saved(), '820');
  assert.deepEqual(errors, []);
});
