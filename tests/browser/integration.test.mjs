import assert from 'node:assert/strict';
import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { chromium } from 'playwright';
import { preview } from 'vite';
import { handlePlans } from '../../server/plans-api.js';
import { sendDuePlans } from '../../server/plans-cron.js';

function createRealD1() {
  const sqlite = new DatabaseSync(':memory:');
  for (const file of [
    'migrations/0001_plans.sql',
    'migrations/0002_plans_sessions.sql',
    'migrations/0003_plan_executions.sql',
    'migrations/0004_execution_price.sql',
    'migrations/0005_watchlist.sql',
    'migrations/0006_execution_nav_date.sql',
    'migrations/0007_execution_side_and_dip.sql',
    'migrations/0008_plan_notify_quote.sql',
    'migrations/0009_plan_portfolio.sql',
  ]) {
    sqlite.exec(fs.readFileSync(file, 'utf8'));
  }
  const db = {
    prepare(sql) {
      return {
        bind(...args) {
          const stmt = sqlite.prepare(sql);
          return {
            first: async () => stmt.get(...args),
            all: async () => ({ results: stmt.all(...args) }),
            run: async () => ({ meta: { changes: stmt.run(...args).changes } }),
          };
        },
      };
    },
  };
  return { sqlite, db };
}

function buildFiveYearBars() {
  const bars = [];
  const start = new Date('2021-11-15T00:00:00Z');
  const end = new Date('2026-12-02T00:00:00Z');
  let dayIdx = 0;
  for (let d = new Date(start); d <= end; d.setUTCDate(d.getUTCDate() + 1)) {
    const dow = d.getUTCDay();
    if (dow === 0 || dow === 6) continue;
    dayIdx++;
    const price = Math.max(40, Number((100 + dayIdx * 0.08 + Math.sin(dayIdx / 25) * 18).toFixed(2)));
    bars.push([d.toISOString().slice(0, 10), price - 1, price, price - 2, price + 3, 1_000_000]);
  }
  return bars;
}

test('end-to-end integration across real D1, Cron, 5y frequency, cloud watchlist, and PWA offline', async () => {
  const { sqlite, db } = createRealD1();
  const nvdaBars = buildFiveYearBars();
  const server = await preview({ preview: { host: '127.0.0.1', port: 0, open: false } });
  const origin = `http://127.0.0.1:${server.httpServer.address().port}`;
  const apiOrigin = 'https://q.131133.xyz';
  const env = {
    PLANS_ORIGIN: apiOrigin,
    GITHUB_CLIENT_ID: 'id',
    GITHUB_CLIENT_SECRET: 'secret',
    GITHUB_ALLOWED_USER_ID: '1',
    PLANS_DB: db,
  };

  let currentNow = Date.parse('2026-12-02T06:30:00Z');
  let eastmoneyNavs = [{ FSRQ: '2026-12-01', DWJZ: '2.0000', JZZZL: '0.50', SGZT: '限制大额申购' }];
  const mockEastmoneyFetch = async () => Response.json({ Data: { LSJZList: eastmoneyNavs }, ErrCode: 0 });
  const deps = { authenticate: async () => true, now: () => currentNow, fetcher: mockEastmoneyFetch };

  let browser;
  try {
    browser = await chromium.launch();
    const context = await browser.newContext({ viewport: { width: 1280, height: 840 }, acceptDownloads: true });
    const page = await context.newPage();
    page.setDefaultTimeout(8000);
    const pageErrors = [];
    page.on('pageerror', e => pageErrors.push(e.message));

    await context.route('**/*', async route => {
      const req = route.request();
      const url = new URL(req.url());
      if (url.origin !== origin) return route.abort();
      if (url.pathname.startsWith('/api/plans')) {
        const headers = new Headers(req.headers());
        headers.set('origin', apiOrigin);
        const init = { method: req.method(), headers };
        if (req.method() !== 'GET' && req.method() !== 'HEAD') init.body = req.postData() ?? '';
        const res = await handlePlans(new Request(`${apiOrigin}${url.pathname}${url.search}`, init), env, deps);
        return route.fulfill({ status: res.status, headers: Object.fromEntries(res.headers.entries()), body: await res.text() });
      }
      if (url.pathname === '/api/top100/indices') return route.fulfill({ json: [{ id: 'top100', name: '市值 Top100' }] });
      if (url.pathname === '/api/top100/stocks') return route.fulfill({ json: [
        { rank: 1, symbol: 'NVDA', name: 'NVIDIA', market_cap_b: 3200, sector: '半导体' },
        { rank: 2, symbol: 'AAPL', name: 'Apple', market_cap_b: 3350, sector: '科技' },
      ] });
      if (url.pathname === '/api/top100/rank') return route.fulfill({ json: [
        { rank: 1, symbol: 'NVDA', name: 'NVIDIA', chg_pct: 15.2, price: nvdaBars.at(-1)[2] },
        { rank: 2, symbol: 'AAPL', name: 'Apple', chg_pct: 6.4, price: 225 },
      ] });
      if (url.pathname === '/api/top100/stock/NVDA') return route.fulfill({ json: { ticker: 'NVDA', interval: '1d', bars: nvdaBars } });
      if (url.pathname === '/api/top100/stock/QQQ') return route.fulfill({ json: { ticker: 'QQQ', interval: '1d', bars: [['2026-12-01', 500, 500, 498, 505, 1], ['2026-12-02', 505, 520, 504, 522, 1]] } });
      if (url.pathname.startsWith('/api/top100/fundamentals/')) return route.fulfill({ json: { ticker: 'NVDA', name: 'NVIDIA Corp.', sector: '半导体', business_summary: '英伟达 GPU 领导者' } });
      if (url.pathname === '/api/top100/compare') return route.fulfill({ json: {
        series: {
          NVDA: { data: nvdaBars.slice(-30).map(b => [Date.parse(b[0]), b[2]]) },
          AAPL: { data: nvdaBars.slice(-30).map((b, i) => [Date.parse(b[0]), 200 + i]) },
        },
      } });
      return route.continue();
    });

    // Block 1A: Daily frequency & create/edit proportional conversion
    await page.goto(`${origin}/plans`);
    await page.getByLabel('标的代码').fill('QQQ');
    await page.getByLabel('每次金额').fill('1000');
    await page.getByLabel('频率').selectOption('weekly');
    assert.equal(await page.getByLabel('每次金额').inputValue(), '230.77');
    await page.getByLabel('频率').selectOption('daily');
    assert.equal(await page.getByLabel('每次金额').inputValue(), '47.62');
    await page.getByRole('button', { name: '创建计划' }).click();
    const qqqCard = page.getByRole('article', { name: 'QQQ' });
    await qqqCard.getByText(/每个交易日 09:00/).waitFor();
    await qqqCard.getByRole('button', { name: '编辑' }).click();
    await page.getByLabel('频率').selectOption('monthly');
    assert.equal(await page.getByLabel('每次金额').inputValue(), '1000.02');
    await page.getByLabel('频率').selectOption('daily');
    assert.equal(await page.getByLabel('每次金额').inputValue(), '47.62');
    await page.getByRole('button', { name: '取消' }).click();

    // Block 1B: Priced US ETF check-in + P&L + CSV download
    await qqqCard.getByRole('button', { name: '已买入打卡' }).click();
    await qqqCard.getByRole('button', { name: '取最新收盘价' }).click();
    await qqqCard.getByText('参考收盘价 520.00（Yahoo Finance · 日线日期 2026-12-02）').waitFor();
    await qqqCard.locator('input[type="number"]').nth(0).fill('400');
    await qqqCard.locator('input[type="number"]').nth(1).fill('400');
    await qqqCard.getByRole('button', { name: '确认打卡' }).click();
    await qqqCard.getByText(/持仓均价 400\.00 USD/).waitFor();
    await qqqCard.getByText(/估算市值 520 USD/).waitFor();
    await qqqCard.getByText(/\+120 \(\+30\.00%\)/).waitFor();
    await page.getByRole('button', { name: '实盘年化收益率（XIRR）说明' }).first().click();
    assert.match(await page.getByRole('dialog', { name: '实盘年化收益率（XIRR）' }).innerText(), /资金加权/);
    await page.keyboard.press('Escape');
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: '导出 CSV' }).click(),
    ]);
    const csv = fs.readFileSync(await download.path(), 'utf8');
    assert.match(csv, /计价日期,成交单价,折算份额/);
    assert.match(csv, /QQQ,400,USD,买入,,400,1/);

    // Verify portfolio P&L dashboard renders after priced checkin
    await page.getByRole('heading', { name: '实盘收益总览' }).waitFor();

    // Test CSV batch import & sell/take-profit check-in (advance clock slightly so sell is chronologically after buy)
    currentNow = Date.parse('2026-12-02T09:00:00Z');
    await page.getByRole('button', { name: '批量导入 CSV' }).click();
    await page.getByLabel('CSV 批量导入内容').fill('2026-12-02,QQQ,260,520,卖出,止盈一半');
    await page.getByRole('button', { name: '开始导入' }).click();
    await page.getByText(/成功导入 1 条打卡记录/).waitFor();
    await qqqCard.getByText(/已落袋盈亏 \+60 USD/).waitFor();

    // Block 1C: Domestic fund 15:00 cutoff + manual sync + Cron auto-backfill
    await page.getByLabel('常用基金').selectOption('021000');
    await page.getByLabel('频率').selectOption('daily');
    await page.getByLabel('每次金额').fill('200');
    await page.getByRole('button', { name: '创建计划' }).click();
    const cnCard = page.getByRole('article', { name: '021000' });
    await cnCard.waitFor();
    await cnCard.getByRole('button', { name: '已买入打卡' }).click();
    await cnCard.getByRole('button', { name: '15:00 前买入（当日净值）' }).click();
    await cnCard.getByRole('button', { name: '确认打卡' }).click();
    await cnCard.getByRole('button', { name: '已买入打卡' }).click();
    await cnCard.getByRole('button', { name: '15:00 后买入（次交易日净值）' }).click();
    await cnCard.getByRole('button', { name: '确认打卡' }).click();
    await page.getByRole('button', { name: '检查待补录净值 (2)' }).waitFor();

    const pendingRows = sqlite.prepare("SELECT id, nav_date FROM plan_executions WHERE symbol='021000' ORDER BY nav_date ASC").all();
    assert.equal(pendingRows.length, 2);
    const [d1, d2] = [pendingRows[0].nav_date, pendingRows[1].nav_date];
    assert.ok(d2 > d1);

    eastmoneyNavs = [{ FSRQ: d1, DWJZ: '2.0000', JZZZL: '0.50' }];
    currentNow = Date.parse(`${d1}T12:00:00Z`);
    await page.getByRole('button', { name: '检查待补录净值 (2)' }).click();
    await page.getByText('已自动补录 1 条确认净值。').waitFor();
    await page.getByRole('button', { name: '检查待补录净值 (1)' }).waitFor();

    eastmoneyNavs = [{ FSRQ: d2, DWJZ: '2.5000', JZZZL: '1.00' }, ...eastmoneyNavs];
    currentNow = Date.parse(`${d2}T12:00:00Z`);
    const cron = await sendDuePlans(env, currentNow, async () => {}, mockEastmoneyFetch);
    assert.equal(cron.navBackfilled, 1);

    await page.reload();
    await cnCard.getByText(/累计 180\.00 份/).waitFor();
    await cnCard.getByText(/持仓均价 2\.2222 CNY/).waitFor();
    await cnCard.getByText(/估算市值 450 CNY/).waitFor();
    assert.ok((await cnCard.innerText()).includes(`东方财富 · 净值日 ${d2}`));
    assert.ok((await page.locator('.plans-holdings').innerText()).includes(`东方财富 · 净值日 ${d2}`));

    // Block 2: Top100 risk metrics + compare table + theme + 5y frequency default & quick switches + /plans prefill
    await page.goto(`${origin}/top100`);
    await page.getByRole('heading', { name: 'NVIDIA Corp.' }).waitFor();
    await page.getByText('区间最高 / 最低').waitFor();
    await page.getByText('距区间高点回撤').waitFor();
    await page.getByText('区间最大回撤').waitFor();
    await page.getByText('年化波动率').waitFor();
    await page.getByRole('button', { name: '年化波动率说明' }).first().click();
    assert.match(await page.getByRole('dialog', { name: '年化波动率' }).innerText(), /标准差/);
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: '多股对比' }).click();
    await page.getByRole('button', { name: /NVDA NVIDIA/ }).click();
    await page.getByRole('button', { name: /AAPL Apple/ }).click();
    await page.getByRole('button', { name: '加载对比' }).click();
    const comparedRows = page.locator('.top100-compare-table tbody tr');
    await comparedRows.nth(1).waitFor();
    assert.equal(await comparedRows.count(), 2);
    await page.getByRole('button', { name: '个股走势' }).click();
    await page.getByRole('button', { name: '切换深色' }).click();
    assert.equal(await page.evaluate(() => document.documentElement.getAttribute('data-theme')), 'dark');

    await page.getByRole('link', { name: '测该股定投频率' }).click();
    await page.getByRole('heading', { name: 'NVDA 定投频率对比' }).waitFor();
    assert.equal(await page.evaluate(() => document.documentElement.getAttribute('data-theme')), 'dark');
    await page.getByRole('heading', { name: '回测结果' }).waitFor();
    const legend = page.locator('.chart-legend');
    await page.getByRole('button', { name: '盈亏／累计投入说明' }).first().click();
    assert.match(await page.getByRole('dialog', { name: '盈亏／累计投入' }).innerText(), /不是年化收益率/);
    await page.keyboard.press('Escape');
    await legend.getByText(/每个交易日/).waitFor();
    await legend.getByText(/每周/).waitFor();
    await legend.getByText(/每月/).waitFor();
    assert.equal(await page.getByLabel('起始月份').inputValue(), '2021-12');
    assert.equal(await page.getByLabel('结束月份').inputValue(), '2026-11');
    await page.getByRole('button', { name: '本月' }).click();
    assert.equal(await page.getByLabel('起始月份').inputValue(), '2026-12');
    assert.equal(await page.getByLabel('结束月份').inputValue(), '2026-12');
    await page.getByRole('button', { name: '近 3 月' }).click();
    assert.equal(await page.getByLabel('起始月份').inputValue(), '2026-09');
    await page.getByRole('button', { name: '近半年' }).click();
    assert.equal(await page.getByLabel('起始月份').inputValue(), '2026-06');
    await page.getByRole('button', { name: '近 1 年' }).click();
    assert.equal(await page.getByLabel('起始月份').inputValue(), '2025-12');
    await page.getByRole('button', { name: '近 3 年' }).click();
    assert.equal(await page.getByLabel('起始月份').inputValue(), '2023-12');
    await page.getByRole('button', { name: '近 5 年（全部）' }).click();
    assert.equal(await page.getByLabel('起始月份').inputValue(), '2021-12');
    await page.reload();
    await page.getByRole('heading', { name: 'NVDA 定投频率对比' }).waitFor();
    assert.equal(await page.getByLabel('起始月份').inputValue(), '2021-12');
    await page.getByRole('link', { name: /按 NVDA 设为定投提醒/ }).click();
    await page.getByLabel('标的代码').waitFor();
    assert.equal(await page.getByLabel('标的代码').inputValue(), 'NVDA');
    assert.equal(await page.getByLabel('币种').inputValue(), 'USD');
    assert.equal(await page.getByLabel('每次金额').inputValue(), '1000');

    // Block 3A: Top100 cloud watchlist sync backed by real D1 across cleared localStorage
    await page.goto(`${origin}/top100`);
    await page.getByRole('heading', { name: 'NVIDIA Corp.' }).waitFor();
    await page.getByRole('button', { name: '☆ 加自选' }).click();
    await page.getByRole('button', { name: '云同步' }).click();
    await page.getByText('已与云端同步（共 1 只自选）。').waitFor();
    await page.evaluate(() => { localStorage.removeItem('qd_top100_watchlist'); });
    await page.reload();
    await page.getByRole('button', { name: '自选 (1)' }).waitFor();
    await page.getByRole('button', { name: '★ 已自选' }).waitFor();

    // Block 3B: PWA manifest + Service Worker + offline calculator execution
    await page.goto(origin);
    await page.waitForFunction(() => document.getElementById('btgrid')?.children.length > 0);
    const manifest = await page.evaluate(async () => (await fetch('/manifest.webmanifest')).json());
    assert.equal(manifest.display, 'standalone');
    assert.equal(manifest.shortcuts.length, 3);
    await page.evaluate(async () => Boolean((await navigator.serviceWorker.ready).active));
    await page.reload();
    await page.waitForFunction(() => document.getElementById('btgrid')?.children.length > 0);
    await context.setOffline(true);
    await page.reload();
    await page.waitForFunction(() => document.getElementById('btgrid')?.children.length > 0);
    await page.locator('#n_mon').fill('5000');
    await page.locator('#n_mon').dispatchEvent('input');
    const heroText = await page.locator('#hero').innerText();
    assert.ok(heroText && heroText !== '—');
    // Test A/B plan lock comparison & crisis replay while offline too!
    await page.locator('#b_lock_a').click();
    await page.locator('#n_fee').fill('0.2');
    await page.locator('#n_fee').dispatchEvent('input');
    await page.locator('#ab_compare').getByText(/期末市值差/).waitFor();
    await page.locator('#btreplay_presets [data-replay="2000-03"]').click();
    await page.locator('#btreplay_grid').getByText(/最长水下回本耗时/).waitFor();
    await context.setOffline(false);

    assert.deepEqual(pageErrors, []);
  } finally {
    await browser?.close();
    await new Promise(resolve => server.httpServer.close(resolve));
  }
});
