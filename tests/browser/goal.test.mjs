import assert from 'node:assert/strict';
import { test } from 'node:test';
import { chromium } from 'playwright';
import { preview } from 'vite';

async function withPage(run) {
  const server = await preview({ preview: { host: '127.0.0.1', port: 0, open: false } });
  const origin = `http://127.0.0.1:${server.httpServer.address().port}`;
  let browser;
  try {
    browser = await chromium.launch();
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, timezoneId: 'Asia/Shanghai' });
    page.setDefaultTimeout(5000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const requests = [];
    let api = route => route.fulfill({ status: 401, json: { error: '请先登录', loginUrl: '/api/plans/login' } });
    await page.route('**/*', async route => {
      const req = route.request();
      const url = new URL(req.url());
      if (url.origin !== origin) return route.abort();
      if (!url.pathname.startsWith('/api/')) return route.continue();
      requests.push({ method: req.method(), path: `${url.pathname}${url.search}`, body: req.postDataJSON() });
      return api(route);
    });
    await run({ page, origin, requests, mockApi: handler => { api = handler; } });
    assert.deepEqual(errors, []);
  } finally {
    try { await browser?.close(); } finally {
      await new Promise((resolve, reject) => server.httpServer.close(error => error ? reject(error) : resolve()));
    }
  }
}

test('goal page works offline/logged-out as a local calculator and persists to localStorage', () => withPage(async ({ page, origin }) => {
  await page.goto(`${origin}/goal`);
  await page.getByRole('heading', { name: '退休目标 · 收益追踪' }).waitFor();
  await page.getByText('本地测算模式').waitFor();
  await page.getByText('目标总资产 ¥90.0 万').waitFor();
  await page.getByLabel('当前本金（元）').fill('150000');
  await page.getByText('¥500 / 月').waitFor();
  await page.getByText('距每月 ¥3,000 还差 ¥2,500/月').waitFor();
  const assertNoTargetLabelOverlap = async () => {
    const boxes = await page.locator('[aria-label="资产增长预测与目标线图表"] .tick-target').evaluateAll(els => (
      els.map(el => {
        const r = el.getBoundingClientRect();
        return { text: el.textContent?.trim(), left: r.left, right: r.right, top: r.top, bottom: r.bottom };
      })
    ));
    assert.equal(boxes.length, 2);
    const [a, b] = boxes;
    const overlaps = !(a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top);
    assert.equal(overlaps, false, `labels overlapped: ${JSON.stringify(boxes)}`);
  };
  await assertNoTargetLabelOverlap();

  // Near-goal crossing on the left side flips target label to the right side without overlapping
  await page.getByLabel('当前本金（元）').fill('880000');
  await assertNoTargetLabelOverlap();

  // Keyboard navigation opens floating calculator-style tooltip
  const chartSvg = page.locator('[aria-label="资产增长预测与目标线图表"]');
  await chartSvg.focus();
  await chartSvg.press('ArrowRight');
  await page.locator('.goal-proj-card .tip.on').getByText('复利收益').waitFor();
  await chartSvg.press('Escape');

  // Switch to breakdown table and back to chart
  await page.getByRole('group', { name: '切换图表或表格' }).getByRole('button', { name: '表格' }).click();
  await page.locator('.goal-table').waitFor();
  assert.ok(await page.locator('.goal-table tbody tr').count() >= 5);
  await page.getByRole('group', { name: '切换图表或表格' }).getByRole('button', { name: '图表' }).click();

  await page.getByLabel('当前本金（元）').fill('150000');
  await page.getByRole('button', { name: '¥5,000' }).click();
  await page.getByText('目标总资产 ¥150.0 万').waitFor();
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);

  // Reload confirms localStorage persistence
  await page.reload();
  assert.equal(await page.getByLabel('目标每月收益（元）').inputValue(), '5000');
  assert.equal(await page.getByLabel('当前本金（元）').inputValue(), '150000');
}));

test('goal page links live holdings when logged in and syncs goal settings to D1', () => withPage(async ({ page, origin, requests, mockApi }) => {
  let savedGoal = {
    targetMonthlyIncome: 3000,
    swrPct: 4,
    expectedAnnualReturnPct: 10,
    feePct: 0.5,
    inflationPct: 0,
    ndxWeightPct: 60,
    spxWeightPct: 40,
    targetYears: 10,
    manualCapital: 0,
    manualMonthlyContribution: 4000,
  };
  mockApi(route => {
    const req = route.request();
    const url = new URL(req.url());
    if (url.pathname === '/api/plans') {
      return route.fulfill({
        json: {
          plans: [
            { id: 'p1', symbol: '021000', amount: 2000, currency: 'CNY', frequency: 'monthly', day: 1, time: '09:00', active: true },
            { id: 'p2', symbol: '513650', amount: 2000, currency: 'CNY', frequency: 'monthly', day: 1, time: '09:00', active: true },
          ],
          executions: [
            { id: 'e1', planId: 'p1', symbol: '021000', amount: 20000, currency: 'CNY', side: 'buy', unitPrice: 1.0, shares: 20000, executedAt: Date.parse('2026-10-15T00:00:00Z') },
            { id: 'e2', planId: 'p2', symbol: '513650', amount: 60000, currency: 'CNY', side: 'buy', unitPrice: 1.0, shares: 60000, executedAt: Date.parse('2026-11-15T00:00:00Z') },
          ],
          executionSummary: [
            { planId: 'p1', totalShares: 20000, pricedAmount: 20000, pricedCount: 1, realizedPnl: 0, avgCost: 1.0 },
            { planId: 'p2', totalShares: 60000, pricedAmount: 60000, pricedCount: 1, realizedPnl: 0, avgCost: 1.0 },
          ],
          executionCashflows: [
            { planId: 'p1', symbol: '021000', currency: 'CNY', side: 'buy', amount: 20000, executedAt: Date.parse('2026-10-15T00:00:00Z') },
            { planId: 'p2', symbol: '513650', currency: 'CNY', side: 'buy', amount: 60000, executedAt: Date.parse('2026-11-15T00:00:00Z') },
          ],
          barkConfigured: false,
        },
      });
    }
    if (url.pathname === '/api/plans/fund-nav/021000') return route.fulfill({ json: { price: 1.2, date: '2026-12-28', changePct: 0.5 } });
    if (url.pathname === '/api/plans/fund-nav/513650') return route.fulfill({ json: { price: 1.1, date: '2026-12-28', changePct: 0.2 } });
    if (url.pathname === '/api/plans/goal' && req.method() === 'GET') {
      return route.fulfill({ json: { goal: savedGoal, migrated: true } });
    }
    if (url.pathname === '/api/plans/goal' && req.method() === 'PUT') {
      savedGoal = req.postDataJSON();
      return route.fulfill({ json: { goal: { ...savedGoal, updatedAt: Date.now() } } });
    }
    return route.fulfill({ status: 404, json: {} });
  });

  await page.goto(`${origin}/goal`);
  await page.getByText('实盘模式').waitFor();
  await page.getByText('实盘收益 vs 目标对照').waitFor();
  await page.getByText(/纳指 100 当前低配/).waitFor();
  await page.getByRole('img', { name: '月度盈亏柱状图' }).waitFor();
  // Live value: 20000*1.2 + 60000*1.1 = 24000 + 66000 = 90000 (¥9.00 万)
  await page.getByRole('button', { name: '+5万' }).click();
  await page.getByText('测算总资产（含额外本金）').waitFor();
  await page.getByText(/实盘 ¥9\.00 万 \+ 额外 ¥5\.00 万/).waitFor();
  await page.getByText(/相比未加仓提前 .* 达标/).waitFor();
  assert.equal(await page.locator('[aria-label="资产增长预测与目标线图表"] .proj-base').count(), 1);
  await page.getByText('未加仓原轨迹').waitFor();
  await page.getByRole('button', { name: '¥5,000' }).click();
  await page.getByRole('button', { name: '立即同步云端' }).click();
  await page.getByText('目标配置已保存并同步至云端。').waitFor();
  const putReq = requests.find(r => r.method === 'PUT' && r.path === '/api/plans/goal');
  assert.ok(putReq);
  assert.equal(putReq.body.targetMonthlyIncome, 5000);
  assert.equal(putReq.body.extraCapital, 50000);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);
}));

test('slow goal hydration preserves edits and untouched cloud settings', () => withPage(async ({page, origin, mockApi}) => {
  let release; const gate = new Promise(resolve => { release = resolve; });
  mockApi(async route => {
    if (!route.request().url().endsWith('/goal')) return route.fulfill({json:{plans:[]}});
    if (route.request().method() === 'PUT') return route.fulfill({json:{goal:route.request().postDataJSON()}});
    await gate; return route.fulfill({json:{goal:{targetMonthlyIncome:8500,targetYears:17},migrated:true}});
  });
  await page.goto(`${origin}/goal`);
  await page.locator('#goal-monthly').fill('9800');
  release();
  await page.waitForFunction(() => document.querySelector('#goal-years').value === '17');
  assert.equal(await page.locator('#goal-monthly').inputValue(), '9800');
}));
