import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { preview } from 'vite';
import { fixture, seed } from '../backup-fixture.cjs';

test('mobile backup: download, cancel, confirm, preserve local settings on replay', async () => {
  const server = await preview({ preview: { host: '127.0.0.1', port: 0, open: false } });
  const origin = `http://127.0.0.1:${server.httpServer.address().port}`;
  let browser;
  try {
    browser = await chromium.launch();
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    page.setDefaultTimeout(4000);
    let db = fixture();
    seed(db.sql);
    const requests = [], errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.route('**/*', async route => {
      const req = route.request();
      const { origin: host, pathname } = new URL(req.url());
      if (host !== origin) return route.abort();
      if (pathname === '/api/plans') return route.fulfill({ json: { plans: [], barkConfigured: false } });
      if (!pathname.startsWith('/api/plans/backup')) return route.continue();
      requests.push(req.postData() || '');
      const { status, ...json } = await db.call(pathname.slice('/api/plans/backup'.length), req.postDataJSON() ?? undefined);
      await route.fulfill({ status, json });
    });
    await page.goto(origin + '/plans');
    const state = { f: { lump: '900' }, s: { save: true }, stages: [] };
    await page.evaluate(s => localStorage.setItem('qd_calc_state_v1', JSON.stringify(s)), state);
    const snap = {start:'2025-01-01',initial:500,monthly:20,annualPct:4,observations:[{day:'2025-01-01',value:500,source:'快照隐私测试'}]};
    await page.evaluate(s=>localStorage.setItem('qd_goal_observations_v1',JSON.stringify(s)),snap);
    const download = page.waitForEvent('download');
    await Promise.all([download, page.getByRole('button', { name: '下载完整 CSV' }).click()]);
    const file = await (await download).path();
    db = fixture();
    await page.evaluate(() => {localStorage.removeItem('qd_calc_state_v1');localStorage.removeItem('qd_goal_observations_v1');});
    const upload = page.getByLabel('选择完整备份');
    await upload.setInputFiles(file);
    await page.getByText('打卡：新增 201，跳过 0').waitFor();
    await page.getByText(/持仓快照：新增 1 个月/).waitFor();
    await page.getByRole('button', { name: '取消恢复' }).click();
    assert.equal((await db.call()).backup.plans.length, 0);
    assert.equal(await page.evaluate(() => localStorage.getItem('qd_calc_state_v1')), null);
    await upload.setInputFiles(file);
    await page.getByRole('button', { name: '确认追加恢复' }).click();
    await page.getByText(/恢复完成/).first().waitFor();
    assert.equal((await db.call()).backup.executions.length, 201);
    assert.deepEqual(await page.evaluate(() => JSON.parse(localStorage.getItem('qd_calc_state_v1'))), state);
    await page.evaluate(() => localStorage.setItem('qd_calc_state_v1', 'existing'));
    await upload.setInputFiles(file);
    await page.getByText('打卡：新增 0，跳过 201').waitFor();
    await page.getByRole('button', { name: '确认追加恢复' }).click();
    await page.getByText(/恢复完成/).first().waitFor();
    assert.equal(await page.evaluate(() => localStorage.getItem('qd_calc_state_v1')), 'existing');
    assert.deepEqual(await page.evaluate(()=>JSON.parse(localStorage.getItem('qd_goal_observations_v1'))),snap);
    assert.ok(requests.every(body => !body.includes('lump') && !body.includes('快照隐私测试')));
    assert.deepEqual(errors, []);
  } finally {
    await browser?.close();
    await new Promise(resolve => server.httpServer.close(resolve));
  }
});
