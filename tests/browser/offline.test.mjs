import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { chromium } from 'playwright';
import { build, preview } from 'vite';

test('one online visit installs a complete, isolated offline shell', async t => {
  const outDir = await mkdtemp(join(tmpdir(), 'qd-offline-'));
  t.after(() => rm(outDir, { recursive: true, force: true }));
  await build({ build: { outDir }, logLevel: 'error' });
  let denyIcon = false;
  const server = await preview({ build: { outDir }, preview: { host: '127.0.0.1', port: 0 }, plugins: [{
    name: 'offline-test-fixtures',
    configurePreviewServer(server) {
      server.middlewares.use((req, res, next) => {
        if (req.url === '/api/offline-test') return res.end('online only');
        if (denyIcon && req.url === '/icon-192.png') { res.statusCode = 503; return res.end(); }
        next();
      });
    },
  }] });
  t.after(() => server.close());
  const origin = `http://127.0.0.1:${server.httpServer.address().port}`;
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const context = await browser.newContext({ baseURL: origin });
  await context.route('https://**/*', route => route.abort());
  const page = await context.newPage();
  await page.goto('/icon.svg'); // Same origin, without starting the app or installing its worker.
  await page.evaluate(() => caches.open('unrelated-app'));
  await page.goto('/');
  await page.waitForFunction(() => !!navigator.serviceWorker.controller);
  assert.equal(await page.evaluate(() => fetch('/api/offline-test').then(r => r.text())), 'online only');
  // Clear only the browser HTTP cache. A second online reload would mask a broken install.
  await (await context.newCDPSession(page)).send('Network.clearBrowserCache');
  await context.setOffline(true);
  await page.reload();
  await page.locator('#btgrid > :first-child').waitFor({ timeout: 5000 });
  await page.goto('/qqq-frequency'); // Previously unvisited lazy chunk and its stylesheet.
  await page.getByRole('heading', { name: 'QQQ 定投频率对比' }).waitFor({ timeout: 5000 });
  assert.equal(await page.evaluate(() => caches.has('unrelated-app')), true);
  assert.equal(await page.evaluate(() => fetch('/api/offline-test').then(() => true, () => false)), false);

  // A required asset failure must never result in an active but incomplete installation.
  denyIcon = true;
  const clean = await browser.newPage({ baseURL: origin });
  await clean.goto('/icon.svg');
  const state = await clean.evaluate(async () => {
    const registration = await navigator.serviceWorker.register('/sw.js');
    const worker = registration.installing || registration.waiting || registration.active;
    return new Promise(resolve => {
      const check = () => { if (['activated', 'redundant'].includes(worker.state)) resolve(worker.state); };
      worker.addEventListener('statechange', check);
      check();
    });
  });
  assert.equal(state, 'redundant');
});
