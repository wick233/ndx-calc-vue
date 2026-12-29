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
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, timezoneId: 'America/Los_Angeles' });
    page.setDefaultTimeout(5000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const requests = [];
    let api = route => route.fulfill({ status: 200, json: { plans: [], barkConfigured: false } });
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

test('the public calculator never fetches plans; its link opens only the reminders view', () => withPage(async ({ page, origin, requests }) => {
  await page.goto(origin);
  await page.waitForFunction(() => document.getElementById('btgrid')?.children.length > 0);
  assert.deepEqual(requests, []);
  await page.getByRole('link', { name: '定投提醒', exact: true }).click();
  await page.getByRole('heading', { name: '定投提醒', exact: true }).waitFor();
  assert.equal(new URL(page.url()).pathname, '/plans');
  await page.getByText('暂无定投计划。').waitFor();
  assert.equal(await page.locator('#n_mon, #btgrid').count(), 0);
  assert.deepEqual(requests, [{ method: 'GET', path: '/api/plans', body: null }]);
  assert.equal(await page.getByRole('button', { name: '发送 Bark 测试通知' }).isDisabled(), true);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);
  await page.getByRole('link', { name: '返回计算器' }).click();
  await page.waitForFunction(() => document.getElementById('btgrid')?.children.length > 0);
  assert.equal(requests.length, 1);
}));

test('QQQ frequency comparison retries history and recomputes all three strategies', () => withPage(async ({ page, origin, requests, mockApi }) => {
  mockApi(route => route.fulfill({ status: 502, json: {} }));
  await page.goto(`${origin}/market`);
  await page.getByRole('link', { name: 'QQQ 定投频率对比' }).click();
  await page.getByText('暂时无法加载 QQQ 日线。', { exact: true }).waitFor();
  const closes = [['2024-02-29', 100], ['2024-03-01', 100], ['2024-03-04', 200],
    ['2024-03-05', 100], ['2024-03-28', 200], ['2024-04-01', 200]];
  mockApi(route => route.fulfill({ json: {
    ticker: 'QQQ', interval: '1d', bars: closes.map(([date, close]) => [date, close, close, close, close, 1]),
  } }));
  await page.getByRole('button', { name: '重新加载' }).click();
  await page.getByRole('heading', { name: '回测结果' }).waitFor();
  assert.match(await page.locator('#frequency-coverage').innerText(), /最近观测日 2024-04-01.*Yahoo Finance/);
  await page.getByLabel('每月预算（美元）').fill('120');
  await page.getByRole('button', { name: '计算对比' }).click();
  const cards = page.getByRole('article');
  assert.equal(await cards.count(), 3);
  await cards.nth(0).getByText('$180.00', { exact: true }).waitFor();
  await cards.nth(1).getByText('$160.00', { exact: true }).waitFor();
  await cards.nth(2).getByText('$240.00', { exact: true }).waitFor();
  assert.equal(await page.locator('#n_mon').count(), 0);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);
  const histories = requests.filter(({ path }) => path.startsWith('/api/top100/stock/'));
  assert.deepEqual(histories.map(({ path }) => path), Array(2).fill('/api/top100/stock/QQQ?range=5y&interval=1d'));
}));

test('finds public instrument charts and carries a selection through login', () => withPage(async ({ page, origin, requests, mockApi }) => {
  await page.goto(origin);
  await page.getByRole('link', { name: '行情' }).click();
  await page.getByRole('img', { name: /QQQ 月末收盘价/ }).waitFor();
  await page.getByRole('button', { name: '近一年' }).click();
  await page.getByRole('button', { name: /含分红复权/ }).click();
  await page.getByRole('img', { name: /QQQ 月末复权价/ }).waitFor();
  const search = page.getByRole('searchbox');
  await search.fill('008163');
  await page.getByText('没有匹配的标的').waitFor();
  await search.fill('标普 500');
  await page.getByRole('button', { name: /513650/ }).click();
  assert.match(await page.getByRole('link', { name: '在 TradingView 查看' }).getAttribute('href'), /SSE-513650/);
  await page.getByRole('button', { name: '加载场内行情' }).click();
  assert.equal(await page.locator('iframe[title="513650 场内行情"]').count(), 1);
  await search.fill('016452');
  await page.getByRole('img', { name: /016452 季末单位净值/ }).waitFor();
  await page.getByText('2.3425', { exact: true }).waitFor();
  await search.fill('021000');
  await page.getByRole('button', { name: /021000/ }).click();
  await page.getByRole('img', { name: /021000 季末单位净值/ }).waitFor();
  await page.getByText('2.3427', { exact: true }).waitFor();
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);
  assert.deepEqual(requests.filter(r => !r.path.startsWith('/api/top100/index-history/')), []);

  mockApi(route => route.fulfill({ status: 401, json: { loginUrl: '/api/plans/login' } }));
  await page.getByRole('link', { name: '新建定投提醒' }).click();
  await page.getByRole('link', { name: '用 GitHub 登录' }).waitFor();
  mockApi(route => route.fulfill({ status: 200, json: { plans: [], barkConfigured: false } }));
  await page.goto(`${origin}/plans`); // Same-tab return from the OAuth callback.
  await page.locator('#plan-fund').waitFor();
  assert.equal(await page.locator('#plan-fund').inputValue(), '021000');
  assert.equal(await page.locator('#plan-currency').inputValue(), 'CNY');
  assert.ok(requests.every(request => request.method === 'GET'));
  await page.reload();
  await page.locator('#plan-fund').waitFor();
  assert.equal(await page.locator('#plan-fund').inputValue(), '');
}));

test('market charts show responsive date axes and accurate monthly and quarterly readouts', () => withPage(async ({ page, origin }) => {
  await page.goto(`${origin}/market`);
  await page.getByRole('button', { name: '近一年' }).click();
  const monthly = page.getByRole('img', { name: /QQQ 月末收盘价/ });
  assert.equal(await monthly.getByText('月末收盘价 (USD)', { exact: true }).count(), 1);
  assert.ok(await monthly.locator('.chart-y-tick').count() >= 4);
  const mobileTicks = await monthly.locator('.chart-x-tick').allTextContents();
  assert.ok(mobileTicks.length >= 3);
  assert.ok(mobileTicks.every(date => /^\d{4}-\d{2}$/.test(date)));
  await monthly.focus();
  await monthly.press('End');
  const close = await page.evaluate(() => ({ date: window.QQQ_DATA.end, value: window.QQQ_DATA.closes.at(-1).toFixed(2), adjusted: window.QQQ_DATA.adjusted.at(-1).toFixed(2) }));
  await page.getByText(`${close.date} · QQQ ${close.value} USD`, { exact: true }).waitFor();
  await page.getByRole('button', { name: '含分红复权' }).click();
  const adjusted = page.getByRole('img', { name: /QQQ 月末复权价/ });
  await adjusted.focus();
  await adjusted.press('End');
  await page.getByText(`${close.date} · QQQ ${close.adjusted} USD`, { exact: true }).waitFor();
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.waitForFunction(count => document.querySelectorAll('.chart-x-tick').length > count, mobileTicks.length);

  await page.getByRole('searchbox').fill('021000');
  const quarterly = page.getByRole('img', { name: /021000 季末单位净值/ });
  assert.equal(await quarterly.getByText('季末单位净值 (CNY)', { exact: true }).count(), 1);
  assert.equal(await quarterly.locator('.chart-point').count(), 4);
  await quarterly.focus();
  await quarterly.press('ArrowRight');
  await page.getByText('2026-03-31 · 021000 1.9022 CNY', { exact: true }).waitFor();
  await quarterly.locator('.chart-point').last().hover();
  await page.getByText('2026-09-30 · 021000 2.3427 CNY', { exact: true }).waitFor();
  await quarterly.locator('.chart-x-active').getByText('2026-09-30', { exact: true }).waitFor();
  await quarterly.locator('.chart-y-active').getByText('2.3427', { exact: true }).waitFor();
  await page.getByRole('searchbox').hover();
  await quarterly.locator('.chart-x-active, .chart-y-active').first().waitFor({ state: 'hidden' });
}));

test('public market covers exchange symbols and links to off-exchange NAV', () => withPage(async ({ page, origin, requests }) => {
  await page.goto(`${origin}/market`);
  const region = page.getByRole('region', { name: '场内公开行情' });
  assert.equal(await region.locator('iframe').count(), 0);
  const search = page.getByRole('searchbox', { name: '搜索标的' });
  await search.fill('110022');
  const hint = page.locator('#market-search-hint');
  assert.equal(await search.getAttribute('aria-describedby'), 'market-search-hint');
  assert.equal(await hint.isVisible(), true);
  assert.match(await hint.innerText(), /NASDAQ:AAPL/);
  assert.match(await hint.innerText(), /六位代码.*110022/);
  assert.equal(await page.getByRole('link', { name: '查看 110022 净值' }).getAttribute('href'), 'https://fund.eastmoney.com/110022.html');
  await search.fill('NASDAQ:AAPL');
  await region.getByRole('button', { name: '加载公开行情' }).click();
  const chart = region.getByTitle('TradingView 场内公开行情');
  const url = new URL(await chart.getAttribute('src'));
  assert.equal(url.origin, 'https://www.tradingview-widget.com');
  const settings = JSON.parse(decodeURIComponent(url.hash.slice(1)));
  assert.equal(settings.symbol, 'NASDAQ:AAPL');
  assert.equal(settings.allow_symbol_change, true);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);
  assert.deepEqual(requests.filter(r => !r.path.startsWith('/api/top100/index-history/')), []);
}));

test('market page displays overall NDX and SPX index charts with K-line, MA overlays, comparison, and fallback', () => withPage(async ({ page, origin, mockApi }) => {
  const ndxBars = [
    ['2026-11-30', 20000, 20200, 19950, 20250, 100],
    ['2026-12-01', 20200, 20500, 20100, 20550, 120],
    ['2026-12-02', 20500, 20400, 20300, 20600, 110],
  ];
  const spxBars = [
    ['2026-11-30', 5900, 5950, 5880, 5960, 100],
    ['2026-12-01', 5950, 6000, 5940, 6020, 120],
    ['2026-12-02', 6000, 6060, 5990, 6070, 110],
  ];
  mockApi(route => {
    const url = new URL(route.request().url());
    if (url.pathname === '/api/top100/index-history/ndx100') {
      return route.fulfill({ json: { ticker: '^NDX', name: '纳指100指数', bars: ndxBars } });
    }
    if (url.pathname === '/api/top100/index-history/sp500') {
      return route.fulfill({ json: { ticker: '^GSPC', name: '标普500指数', bars: spxBars } });
    }
    return route.fulfill({ status: 404, json: {} });
  });
  await page.goto(`${origin}/market`);
  const indexSection = page.getByRole('region', { name: '指数整体行情 · 纳指 100 & 标普 500' });
  await indexSection.getByRole('img', { name: /纳指 100 \^NDX 指数走势/ }).waitFor();
  await indexSection.getByText('20400.00').waitFor();
  await indexSection.getByRole('button', { name: '标普 500 (SPX)' }).click();
  await indexSection.getByRole('img', { name: /标普 500 \^GSPC 指数走势/ }).waitFor();
  await indexSection.locator('.index-stats > div').filter({ hasText: '最新点位' }).getByText('6060.00').waitFor();
  await indexSection.getByRole('button', { name: '收盘线' }).click();
  await indexSection.getByRole('button', { name: '双指数对比 (%)' }).click();
  await indexSection.getByRole('img', { name: /纳指 100 与标普 500 区间涨跌幅对比/ }).waitFor();
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);
}));

test('Top100 route loads independently and keeps its API under a dedicated prefix', () => withPage(async ({ page, origin, requests, mockApi }) => {
  const days = ['2026-11-02', '2026-11-05', '2026-11-10', '2026-11-16', '2026-11-20', '2026-11-25', '2026-12-01'];
  const symbols = [
    { rank: 1, symbol: 'AAPL', name: 'Apple', market_cap_b: 3350, sector: '科技' },
    { rank: 2, symbol: 'MSFT', name: 'Microsoft', market_cap_b: 3120, sector: '科技' },
  ];
  mockApi(route => {
    const url = new URL(route.request().url());
    if (url.pathname === '/api/top100/indices') return route.fulfill({ json: [{ id: 'top100', name: '市值 Top100' }, { id: 'sp500', name: '标普500' }, { id: 'ndx100', name: '纳指100' }] });
    if (url.pathname === '/api/top100/stocks') return route.fulfill({ json: symbols });
    if (url.pathname === '/api/top100/rank') return route.fulfill({ json: symbols.map(row => ({ ...row, chg_pct: 2.1, price: 200 })) });
    if (url.pathname === '/api/top100/stock/AAPL') return route.fulfill({ json: { bars: days.map((day, i) => [day, 200, 200 + i]) } });
    if (url.pathname === '/api/top100/fundamentals/AAPL') return route.fulfill({ json: { ticker: 'AAPL', name: 'Apple Inc.', sector: '科技', business_summary: '苹果公司简介' } });
    if (url.pathname === '/api/top100/compare') return route.fulfill({ json: {
      series: {
        AAPL: { data: [[Date.parse(days[0]), 200], [Date.parse(days.at(-1)), 220]] },
        MSFT: { data: [[Date.parse(days[0]), 300], [Date.parse(days.at(-1)), 270]] },
      }, comparisonReturns: { AAPL: 10, MSFT: -10 },
    } });
    return route.fulfill({ status: 404, json: { detail: 'unexpected route' } });
  });
  await page.goto(`${origin}/top100`);
  await page.getByRole('heading', { name: '美国市场 · 精选公司' }).waitFor();
  await page.getByRole('heading', { name: 'Apple Inc.' }).waitFor();
  await page.getByText('苹果公司简介').waitFor();
  assert.deepEqual(requests.map(request => request.path), [
    '/api/top100/indices', '/api/top100/stocks?index=top100', '/api/top100/rank?index=top100&range=1mo&includeMeta=1', '/api/top100/stock/AAPL?range=1mo&interval=1d', '/api/top100/fundamentals/AAPL',
  ]);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);
  assert.equal(await page.locator('#n_mon, #btgrid').count(), 0);
  const chart = page.getByRole('img', { name: 'AAPL 价格走势' });
  assert.ok(await chart.locator('.chart-y-tick').count() >= 4);
  assert.ok(await chart.locator('.chart-x-tick').count() >= 3);
  await chart.focus();
  await chart.press('ArrowRight');
  await page.getByText('2026-11-05 · AAPL 201.00 USD').waitFor();
  await chart.locator('.chart-x-active').getByText('2026-11-05', { exact: true }).waitFor();
  await chart.locator('.chart-y-active').getByText('201.00', { exact: true }).waitFor();
  const mobileTicks = await chart.locator('.chart-x-tick').count();
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.waitForFunction(count => document.querySelectorAll('.chart-x-tick').length > count, mobileTicks);
  await chart.hover({ position: { x: 120, y: 60 } });
  await page.getByText(/AAPL \d+\.\d{2} USD/).waitFor();

  await page.getByRole('button', { name: '多股对比' }).click();
  await page.getByRole('button', { name: /AAPL Apple/ }).click();
  await page.getByRole('button', { name: /MSFT Microsoft/ }).click();
  await page.getByRole('button', { name: '加载对比' }).click();
  const compare = page.getByRole('img', { name: '多家公司相对走势' });
  await compare.waitFor();
  assert.ok((await compare.locator('.chart-y-tick').allTextContents()).some(label => label === '0%'));
  const lines = await compare.locator('polyline').evaluateAll(items => items.map(item => ({ points: item.getAttribute('points'), color: getComputedStyle(item).stroke })));
  assert.equal(lines.length, 2);
  assert.equal(lines[0].points.split(' ')[0], lines[1].points.split(' ')[0]);
  assert.notEqual(lines[0].points.split(' ').at(-1), lines[1].points.split(' ').at(-1));
  assert.notEqual(lines[0].color, lines[1].color);
}));

test('creates, edits, pauses, and resumes a plan using the API contract', () => withPage(async ({ page, origin, requests, mockApi }) => {
  const nextAt = Date.parse('2027-01-31T01:30:00Z');
  mockApi(route => {
    const req = route.request();
    if (req.method() === 'GET') return route.fulfill({ json: { plans: [], barkConfigured: true } });
    const body = req.postDataJSON();
    const active = body.active ?? true;
    const plan = { id: 'p1', ...body, active, nextAt: active ? nextAt : null };
    return route.fulfill({ json: { plan } });
  });
  await page.goto(`${origin}/plans`);
  const symbol = page.getByLabel('标的代码');
  const amount = page.getByLabel('每次金额');
  const currency = page.getByLabel('币种');
  const frequency = page.getByLabel('频率');
  const time = page.getByLabel('提醒时间');
  await symbol.fill('brk.b');
  await amount.fill('125.255');
  await page.getByRole('button', { name: '创建计划' }).click();
  await page.getByRole('alert').filter({ hasText: '最多两位小数' }).waitFor();
  assert.equal(requests.length, 1);
  await amount.fill('125.25');
  await page.getByLabel('每月日期').selectOption('31');
  await page.getByText('当月没有所选日期时，将在月末提醒。').waitFor();
  await time.fill('09:30');
  await page.getByRole('button', { name: '创建计划' }).click();
  const card = page.getByRole('article', { name: 'BRK.B' });
  await card.waitFor();
  assert.match(await card.innerText(), /2027\/01\/31 09:30/);
  const created = { symbol: 'BRK.B', amount: 125.25, currency: 'USD', frequency: 'monthly', day: 31, time: '09:30' };
  assert.deepEqual(requests[1], { method: 'POST', path: '/api/plans', body: created });
  await card.getByRole('button', { name: '编辑' }).click();
  assert.equal(await symbol.inputValue(), 'BRK.B');
  assert.equal(await amount.inputValue(), '125.25');
  await currency.selectOption('CNY');
  await frequency.selectOption('weekly');
  assert.equal(await amount.inputValue(), '28.9');
  await frequency.selectOption('daily');
  assert.equal(await amount.inputValue(), '5.96');
  await frequency.selectOption('weekly');
  assert.equal(await amount.inputValue(), '28.88');
  await page.getByLabel('每周星期').selectOption('7');
  await page.getByRole('button', { name: '保存修改' }).click();
  await card.getByText(/每周日/).waitFor();
  const updated = { ...created, amount: 28.88, currency: 'CNY', frequency: 'weekly', day: 7, active: true };
  assert.deepEqual(requests[2], { method: 'PUT', path: '/api/plans/p1', body: updated });
  await card.getByRole('button', { name: '暂停' }).click();
  await card.getByText('已暂停', { exact: true }).waitFor();
  assert.equal(await card.getByText('暂无安排').count(), 1);
  assert.deepEqual(requests[3], { method: 'PUT', path: '/api/plans/p1', body: { ...updated, active: false } });
  await card.getByRole('button', { name: '恢复' }).click();
  await card.getByText('已启用', { exact: true }).waitFor();
  assert.deepEqual(requests[4], { method: 'PUT', path: '/api/plans/p1', body: updated });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);
}));

test('fund presets show channel-specific limits, fees, and index rules in plans and on mobile', () => withPage(async ({ page, origin, requests, mockApi }) => {
  mockApi(route => {
    const request = route.request();
    if (request.method() === 'GET') return route.fulfill({ json: { plans: [], barkConfigured: false } });
    return route.fulfill({ json: { plan: { id: 'p1', ...request.postDataJSON(), active: true, nextAt: null } } });
  });
  await page.goto(`${origin}/plans`);
  const preset = page.getByLabel('常用基金');
  const code = page.getByLabel('标的代码');
  const amount = page.getByLabel('每次金额');
  await amount.fill('100');
  const disclosure = '基金限额、费率与持仓';
  const symbols = ['021000', '016452', '513650'];
  assert.deepEqual(await preset.locator('option').evaluateAll(options => options.map(option => option.value)), ['', ...symbols]);
  for (const symbol of [...symbols].reverse()) {
    await preset.selectOption(symbol);
    assert.equal(await code.inputValue(), symbol);
    assert.equal(await page.getByLabel('币种').inputValue(), 'CNY');
    await page.locator('.fund-presets > p').filter({ hasText: symbol === '513650' ? /券商账户/ : /免申购费/ }).waitFor();
    const details = page.getByRole('region', { name: '新建计划' }).locator('details');
    await details.getByText(disclosure, { exact: true }).click();
    const rate = symbol === '513650' ? '0.60%' : '0.50%';
    await details.getByText(rate, { exact: true }).waitFor();
    await details.getByText(symbol === '513650' ? '8.25%' : '7.60%', { exact: true }).waitFor();
    if (symbol === '513650') {
      await details.getByText(/买入以 100 份为一手/).waitFor();
      await details.getByText(/支持 T\+0/).waitFor();
      await details.getByText(/佣金及最低收费以券商/).waitFor();
      await details.getByRole('link', { name: '场内溢价风险公告' }).waitFor();
    } else {
      const limit = symbol === '021000' ? '200' : '10';
      await details.getByText(new RegExp(`单日每个基金账户累计 ${limit} 元`)).waitFor();
      await details.getByText(/申购、定投和转换转入合并计算/).waitFor();
      if (symbol === '021000') await details.getByText(/直销优惠为 0.01%/).waitFor();
      if (symbol === '016452') await details.getByText(/标准申购费.*1.20%/).waitFor();
    }
    await details.getByRole('link', { name: '指数编制方法' }).waitFor();
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);
  }
  assert.equal(requests.length, 1);
  assert.equal(await amount.inputValue(), '100');
  await page.getByRole('button', { name: '创建计划' }).click();
  const card = page.getByRole('article', { name: '021000' });
  await card.getByText('南方纳斯达克100指数发起（QDII）I', { exact: true }).waitFor();
  await card.getByText(disclosure, { exact: true }).click();
  await card.getByRole('link', { name: '限额公告' }).waitFor();
  await card.getByText('0.50%', { exact: true }).waitFor();
  await card.getByText('2026-09-30', { exact: true }).waitFor();
  assert.equal(requests[1].body.symbol, '021000');
  assert.equal(requests[1].body.currency, 'CNY');
  assert.equal(await preset.inputValue(), '');
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);
}));

test('deletes only after confirmation and keeps the plan on request failure', () => withPage(async ({ page, origin, requests, mockApi }) => {
  const plan = { id: 'p1', symbol: '008163', amount: 100, currency: 'CNY', frequency: 'monthly', day: 1, time: '09:00', active: false, nextAt: null };
  let fail = true;
  let plans = [plan];
  mockApi(route => {
    if (route.request().method() === 'GET') return route.fulfill({ json: { plans, barkConfigured: false } });
    if (fail) return route.fulfill({ status: 500, json: { error: 'fixture' } });
    plans = [];
    return route.fulfill({ json: { ok: true } });
  });
  await page.goto(`${origin}/plans`);
  const card = page.getByRole('article', { name: plan.symbol });
  const remove = card.getByRole('button', { name: '删除', exact: true });
  await card.getByRole('button', { name: '编辑' }).click();
  const dialog = page.getByRole('alertdialog');
  await remove.click();
  await dialog.getByRole('button', { name: '取消', exact: true }).click();
  assert.equal(requests.length, 1);
  await remove.click();
  await dialog.getByRole('button', { name: '确认删除' }).click();
  await page.getByRole('alert').filter({ hasText: '无法删除计划' }).waitFor();
  assert.equal(await card.count(), 1);
  fail = false;
  await remove.click();
  await dialog.getByRole('button', { name: '确认删除' }).click();
  await page.getByText('计划已删除。').waitFor();
  await page.getByRole('heading', { name: '新建计划' }).waitFor();
  assert.equal(await card.count(), 0);
  assert.deepEqual(requests.slice(1), Array(2).fill({ method: 'DELETE', path: '/api/plans/p1', body: null }));
  await page.reload();
  await page.getByText('暂无定投计划。').waitFor();
}));

test('sends a Bark test without credentials and handles a failed delivery', () => withPage(async ({ page, origin, requests, mockApi }) => {
  let success = false;
  mockApi(route => route.request().method() === 'GET'
    ? route.fulfill({ json: { plans: [], barkConfigured: true } })
    : route.fulfill(success ? { json: { ok: true } } : { status: 502, json: { error: 'private-provider-detail' } }));
  await page.goto(`${origin}/plans`);
  const button = page.getByRole('button', { name: '发送 Bark 测试通知' });
  await button.click();
  await page.getByRole('alert').filter({ hasText: '无法发送 Bark 测试通知' }).waitFor();
  assert.equal(await page.getByText('private-provider-detail').count(), 0);
  success = true;
  await button.click();
  await page.getByRole('status').filter({ hasText: 'Bark 测试通知已发送。' }).waitFor();
  assert.deepEqual(requests.slice(1), Array(2).fill({ method: 'POST', path: '/api/plans/test', body: null }));
}));

test('handles missing configuration, denied access, and safe login links', () => withPage(async ({ page, origin, mockApi }) => {
  const login = page.getByRole('link', { name: '用 GitHub 登录' });
  const alert = page.getByRole('alert');
  let status = 503;
  let loginUrl;
  mockApi(route => route.fulfill({ status, json: { error: 'fixture error', loginUrl } }));
  await page.goto(`${origin}/plans`);
  await alert.filter({ hasText: '尚未配置' }).waitFor();
  assert.equal(await page.getByLabel('标的代码').count(), 0);
  const retry = page.getByRole('button', { name: '重新加载' });
  status = 403;
  loginUrl = 'https://private.example/plans';
  await retry.click();
  await alert.filter({ hasText: '请从正式域名打开' }).waitFor();
  assert.equal(await login.count(), 0);
  status = 401;
  loginUrl = 'http://private.example/plans';
  await retry.click();
  await alert.filter({ hasText: '请登录' }).waitFor();
  assert.equal(await login.count(), 0);
  loginUrl = '/api/plans/login';
  await retry.click();
  await login.waitFor();
  assert.equal(await login.getAttribute('href'), loginUrl);
  assert.equal(await page.getByRole('button', { name: '发送 Bark 测试通知' }).count(), 0);
}));

test('starts login via top-level navigation, shows denial, and clears private UI on logout', () => withPage(async ({ page, origin, mockApi, requests }) => {
  let authorized = false;
  mockApi(route => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith('/login')) return route.fulfill({ status: 303, headers: { Location: '/plans?login=denied' } });
    if (path.endsWith('/logout')) {
      authorized = false;
      return route.fulfill({ json: { ok: true } });
    }
    return route.fulfill(authorized ? { json: { plans: [], barkConfigured: true } } : { status: 401, json: { loginUrl: '/api/plans/login' } });
  });
  await page.goto(`${origin}/plans`);
  const login = page.getByRole('link', { name: '用 GitHub 登录' });
  await login.click();
  await page.getByRole('alert').filter({ hasText: '这个 GitHub 账号没有权限' }).waitFor();
  assert.equal(new URL(page.url()).search, '');
  authorized = true;
  await page.reload();
  await page.getByRole('button', { name: '退出登录' }).click();
  await login.waitFor();
  assert.equal(await page.getByLabel('标的代码').count(), 0);
  assert.deepEqual(requests.slice(-2), [{ method: 'POST', path: '/api/plans/logout', body: null }, { method: 'GET', path: '/api/plans', body: null }]);
}));

test('converts draft amount proportionally when switching frequency in plans', () => withPage(async ({ page, origin, mockApi }) => {
  mockApi(route => route.fulfill({ json: { plans: [], barkConfigured: false } }));
  await page.goto(origin);
  await page.locator('#b_to_plan').click();
  await page.waitForURL(`${origin}/plans`);
  const amount = page.getByLabel('每次金额');
  const frequency = page.getByLabel('频率');
  await page.getByLabel('标的代码').waitFor();
  const initialAmount = await amount.inputValue();
  assert.equal(initialAmount, '4167');
  await frequency.selectOption('weekly');
  assert.equal(await amount.inputValue(), '961.62');
  await frequency.selectOption('monthly');
  assert.equal(await amount.inputValue(), '4167.02');
  await frequency.selectOption('daily');
  assert.equal(await amount.inputValue(), '198.43');
  await page.getByText(/将在每个美股交易日按北京时间提醒/).waitFor();
  assert.equal(await page.locator('#plan-weekday, #plan-monthday').count(), 0);
}));

test('creates a single portfolio plan when transferred from mix calculator with 60/30/10 weights', () => withPage(async ({ page, origin, requests, mockApi }) => {
  mockApi(route => {
    const req = route.request();
    const url = new URL(req.url());
    if (req.method() === 'GET') return route.fulfill({ json: { plans: [], barkConfigured: false } });
    if (url.pathname.endsWith('/checkins')) {
      const items = req.postDataJSON().items || [];
      return route.fulfill({
        status: 201,
        json: {
          execution: { id: 'e-1', planId: 'mix-1', symbol: items[0].symbol, amount: items[0].amount, currency: 'CNY', executedAt: Date.now() },
          executions: items.map((item, i) => ({ id: `e-${i + 1}`, planId: 'mix-1', symbol: item.symbol, amount: item.amount, currency: 'CNY', executedAt: Date.now() })),
        },
      });
    }
    return route.fulfill({ status: 201, json: { plan: { id: 'mix-1', ...req.postDataJSON(), active: true, nextAt: null } } });
  });
  await page.goto(origin);
  await page.locator('#idxseg button[data-idx="mix"]').click();
  await page.locator('#b_to_plan').click();
  await page.waitForURL(`${origin}/plans`);
  await page.getByLabel('组合每次总投入').waitFor();
  assert.equal(await page.getByLabel('组合每次总投入').inputValue(), '4167');
  assert.equal(await page.getByLabel('初始本金（试算/建仓参考）').inputValue(), '100000');
  const mixConfig = page.getByRole('region', { name: '组合标的与权重配置' });
  await mixConfig.getByText(/→ CNY 2,500\.2/).waitFor();
  await mixConfig.getByText(/→ CNY 1,250\.1/).waitFor();
  await mixConfig.getByText(/现金留存 10%（CNY 416\.7/).waitFor();
  await page.getByText(/含初始本金 100,000 CNY\s*（纳指 100 60,000 · 标普 500 30,000 · 现金 10,000）/).waitFor();
  await page.getByRole('button', { name: '创建计划' }).click();
  await page.getByRole('status').filter({ hasText: '计划已创建。' }).waitFor();
  const created = requests.filter(r => r.method === 'POST' && r.path === '/api/plans').map(r => r.body);
  assert.equal(created.length, 1);
  assert.equal(created[0].symbol, 'PORTFOLIO');
  assert.equal(created[0].amount, 4167);
  assert.deepEqual(created[0].portfolio, {
    legs: [
      { symbol: '021000', weightPct: 60, label: '纳指 100' },
      { symbol: '513650', weightPct: 30, label: '标普 500' },
    ],
    cashPct: 10,
  });
  await page.getByRole('article', { name: /组合定投（纳指 100 60% · 标普 500 30% · 现金 10%）/ }).waitFor();
  const initPrompt = page.getByRole('region', { name: '首笔建仓打卡提示' });
  await initPrompt.waitFor();
  await initPrompt.getByRole('button', { name: '记入首笔实盘建仓' }).click();
  const checkinReq = requests.find(r => r.path === '/api/plans/mix-1/checkins');
  assert.deepEqual(
    checkinReq.body.items.map(item => ({ symbol: item.symbol, amount: item.amount })),
    [{ symbol: '021000', amount: 60000 }, { symbol: '513650', amount: 30000 }],
  );
}));

test('records priced check-ins with latest close, computes ledger P&L, and supports daily plans', () => withPage(async ({ page, origin, requests, mockApi }) => {
  const planId = '11111111-1111-4111-8111-111111111111';
  let plans = [{ id: planId, symbol: 'QQQ', amount: 500, currency: 'USD', frequency: 'daily', day: 1, time: '09:00', active: true, nextAt: Date.parse('2026-12-03T01:00:00Z') }];
  let executions = [];
  let executionSummary = [];
  mockApi(route => {
    const req = route.request();
    const url = new URL(req.url());
    if (url.pathname === '/api/top100/stock/QQQ') {
      return route.fulfill({ json: { ticker: 'QQQ', bars: [['2026-12-01', 240, 250], ['2026-12-02', 250, 250]] } });
    }
    if (url.pathname === '/api/plans' && req.method() === 'GET') {
      return route.fulfill({ json: { plans, executions, executionSummary, barkConfigured: false } });
    }
    if (url.pathname === `/api/plans/${planId}/checkins` && req.method() === 'POST') {
      const body = req.postDataJSON();
      const shares = body.unitPrice ? Math.round((body.amount / body.unitPrice) * 1e6) / 1e6 : null;
      const exec = { id: '22222222-2222-4222-8222-222222222222', planId, symbol: 'QQQ', amount: body.amount, currency: 'USD', unitPrice: body.unitPrice ?? null, shares, note: body.note || '', executedAt: Date.parse('2026-12-02T01:05:00Z') };
      executions = [exec, ...executions];
      executionSummary = [{ planId, count: 1, totalAmount: body.amount, pricedCount: 1, pricedAmount: body.amount, totalShares: shares, avgCost: body.unitPrice }];
      return route.fulfill({ status: 201, json: { execution: exec, executionSummary } });
    }
    return route.fulfill({ status: 404, json: {} });
  });

  await page.goto(`${origin}/plans`);
  const card = page.getByRole('article', { name: 'QQQ' });
  await card.getByText(/每个交易日 09:00/).waitFor();
  await card.getByRole('button', { name: '已买入打卡' }).click();
  await card.getByRole('button', { name: '取最新收盘价' }).click();
  await card.getByText('预计折算 2.00 份').waitFor();
  const priceInput = card.locator(`#checkin-price-${planId}`);
  assert.equal(await priceInput.inputValue(), '250');
  await priceInput.fill('200');
  await card.getByText('预计折算 2.50 份').waitFor();
  await card.getByRole('button', { name: '确认打卡' }).click();
  await card.getByText(/持仓均价 200\.00 USD/).waitFor();
  await card.getByText(/累计 2\.50 份/).waitFor();
  await card.getByText(/估算市值 625 USD/).waitFor();
  await card.getByText(/\+125 \(\+25\.00%\)/).waitFor();
  await page.getByRole('button', { name: '导出 CSV' }).waitFor();
  const postReq = requests.find(r => r.method === 'POST' && r.path.endsWith('/checkins'));
  assert.equal(postReq.body.unitPrice, 200);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);
}));

test('links Top100, frequency comparison, plans symbol prefill, and subpage theme toggle', () => withPage(async ({ page, origin, requests, mockApi }) => {
  const days = ['2026-02-27', '2026-03-02', '2026-03-03', '2026-03-04', '2026-03-05', '2026-03-31', '2026-04-01'];
  const prices = [100, 120, 90, 108, 108, 110, 112];
  mockApi(route => {
    const url = new URL(route.request().url());
    if (url.pathname === '/api/top100/indices') return route.fulfill({ json: [{ id: 'top100', name: '市值 Top100' }] });
    if (url.pathname === '/api/top100/stocks') return route.fulfill({ json: [{ rank: 1, symbol: 'NVDA', name: 'NVIDIA', market_cap_b: 3200, sector: '科技' }] });
    if (url.pathname === '/api/top100/rank') return route.fulfill({ json: [{ rank: 1, symbol: 'NVDA', name: 'NVIDIA', chg_pct: 12, price: 112 }] });
    if (url.pathname === '/api/top100/stock/NVDA') {
      return route.fulfill({ json: { ticker: 'NVDA', interval: '1d', bars: days.map((d, i) => [d, prices[i], prices[i], prices[i], prices[i], 1]) } });
    }
    if (url.pathname === '/api/top100/fundamentals/NVDA') return route.fulfill({ json: { ticker: 'NVDA', name: 'NVIDIA Corp.', sector: '科技' } });
    if (url.pathname === '/api/plans') return route.fulfill({ json: { plans: [], barkConfigured: false } });
    return route.fulfill({ status: 404, json: {} });
  });

  await page.goto(`${origin}/top100`);
  await page.getByRole('heading', { name: 'NVIDIA Corp.' }).waitFor();
  await page.getByText('-25.00%', { exact: true }).waitFor();
  const themeBtn = page.getByRole('button', { name: /切换[深浅]色/ });
  await themeBtn.click();
  assert.equal(await page.evaluate(() => document.documentElement.getAttribute('data-theme')), 'dark');
  await page.getByRole('link', { name: '测该股定投频率' }).click();
  await page.getByRole('heading', { name: 'NVDA 定投频率对比' }).waitFor();
  assert.equal(await page.evaluate(() => document.documentElement.getAttribute('data-theme')), 'dark');
  await page.getByRole('heading', { name: '回测结果' }).waitFor();
  await page.getByRole('link', { name: /按 NVDA 设为定投提醒/ }).click();
  await page.getByLabel('标的代码').waitFor();
  assert.equal(await page.getByLabel('标的代码').inputValue(), 'NVDA');
  assert.equal(await page.getByLabel('币种').inputValue(), 'USD');
  assert.equal(await page.getByLabel('每次金额').inputValue(), '1000');
  assert.ok(requests.some(r => r.path === '/api/top100/stock/NVDA?range=5y&interval=1d'));
}));

test('Top100 cloud watchlist sync prompts login when unauthorized and merges + persists when logged in', () => withPage(async ({ page, origin, requests, mockApi }) => {
  const symbols = [
    { rank: 1, symbol: 'AAPL', name: 'Apple', market_cap_b: 3350, sector: '科技' },
    { rank: 2, symbol: 'NVDA', name: 'NVIDIA', market_cap_b: 3200, sector: '科技' },
  ];
  let authorized = false;
  let cloudSymbols = ['NVDA'];
  mockApi(route => {
    const req = route.request();
    const url = new URL(req.url());
    if (url.pathname === '/api/top100/indices') return route.fulfill({ json: [{ id: 'top100', name: '市值 Top100' }] });
    if (url.pathname === '/api/top100/stocks') return route.fulfill({ json: symbols });
    if (url.pathname === '/api/top100/rank') return route.fulfill({ json: symbols.map(r => ({ ...r, chg_pct: 1.5, price: 200 })) });
    if (url.pathname.startsWith('/api/top100/stock/')) return route.fulfill({ json: { bars: [['2026-11-28', 195, 200], ['2026-12-01', 200, 205]] } });
    if (url.pathname.startsWith('/api/top100/fundamentals/')) return route.fulfill({ json: { ticker: 'AAPL', name: 'Apple Inc.', sector: '科技' } });
    if (url.pathname === '/api/plans/watchlist') {
      if (!authorized) return route.fulfill({ status: 401, json: { error: '请先登录', loginUrl: '/api/plans/login' } });
      if (req.method() === 'GET') return route.fulfill({ json: { symbols: cloudSymbols, migrated: true } });
      if (req.method() === 'PUT') {
        cloudSymbols = req.postDataJSON().symbols;
        return route.fulfill({ json: { symbols: cloudSymbols } });
      }
    }
    return route.fulfill({ status: 404, json: {} });
  });

  await page.goto(`${origin}/top100`);
  await page.getByRole('heading', { name: 'Apple Inc.' }).waitFor();
  // Add AAPL locally first; no /api/plans request should have fired yet.
  await page.getByRole('button', { name: '☆ 加自选' }).click();
  assert.ok(!requests.some(r => r.path.startsWith('/api/plans/')));

  // Click cloud sync while unauthenticated -> shows login hint.
  await page.getByRole('button', { name: '云同步' }).click();
  await page.getByText(/请先登录「定投提醒」后再开启云端自选同步/).waitFor();
  await page.getByRole('link', { name: '前往登录 →' }).waitFor();

  // Now simulate logged-in session -> merges cloud [NVDA] + local [AAPL] and pushes merged list.
  authorized = true;
  await page.getByRole('button', { name: '云同步' }).click();
  await page.getByText('已与云端同步（共 2 只自选）。').waitFor();
  assert.deepEqual(cloudSymbols, ['NVDA', 'AAPL']);
  await page.getByRole('button', { name: '自选 (2)' }).waitFor();

  // Removing AAPL while cloud sync is enabled immediately updates cloud.
  await page.getByRole('button', { name: '★ 已自选' }).click();
  await page.getByText('已同步云端（1 只自选）').waitFor();
  assert.deepEqual(cloudSymbols, ['NVDA']);
}));

test('domestic fund plans fetch latest NAV via Eastmoney proxy and compute P&L', () => withPage(async ({ page, origin, mockApi }) => {
  const planId = '33333333-3333-4333-8333-333333333333';
  const plans = [{ id: planId, symbol: '021000', amount: 200, currency: 'CNY', frequency: 'daily', day: 1, time: '14:30', active: true, nextAt: Date.parse('2026-12-03T06:30:00Z') }];
  let executions = [];
  let executionSummary = [];
  mockApi(route => {
    const req = route.request();
    const url = new URL(req.url());
    if (url.pathname === '/api/plans' && req.method() === 'GET') {
      return route.fulfill({ json: { plans, executions, executionSummary, barkConfigured: false } });
    }
    if (url.pathname === '/api/plans/fund-nav/021000' && req.method() === 'GET') {
      return route.fulfill({ json: { code: '021000', price: 2.5, date: '2026-12-01', changePct: 1.2, source: 'eastmoney' } });
    }
    if (url.pathname === `/api/plans/${planId}/checkins` && req.method() === 'POST') {
      const body = req.postDataJSON();
      const shares = Math.round((body.amount / body.unitPrice) * 1e6) / 1e6;
      const exec = { id: '44444444-4444-4444-8444-444444444444', planId, symbol: '021000', amount: body.amount, currency: 'CNY', unitPrice: body.unitPrice, shares, note: body.note || '', executedAt: Date.parse('2026-12-02T06:30:00Z') };
      executions = [exec];
      executionSummary = [{ planId, count: 1, totalAmount: body.amount, pricedCount: 1, pricedAmount: body.amount, totalShares: shares, avgCost: body.unitPrice }];
      return route.fulfill({ status: 201, json: { execution: exec, executionSummary } });
    }
    return route.fulfill({ status: 404, json: {} });
  });

  await page.goto(`${origin}/plans`);
  const card = page.getByRole('article', { name: '021000' });
  await card.getByRole('button', { name: '已买入打卡' }).click();
  await card.getByRole('button', { name: '取最新净值' }).click();
  await card.getByText('参考单位净值 2.50（东方财富 · 净值日 2026-12-01）').waitFor();
  await card.getByText('预计折算 80.00 份').waitFor();
  await card.locator(`#checkin-price-${planId}`).fill('2');
  await card.getByRole('button', { name: '确认打卡' }).click();
  await card.getByText(/持仓均价 2\.00 CNY/).waitFor();
  await card.getByText(/估算市值 250 CNY/).waitFor();
  await card.getByText(/\+50 \(\+25\.00%\)/).waitFor();
}));

test('domestic fund check-in supports before/after 15:00 cutoff, pending auto-backfill, and manual price edit', () => withPage(async ({ page, origin, requests, mockApi }) => {
  const planId = '55555555-5555-4555-8555-555555555555';
  const execId = '66666666-6666-4666-8666-666666666666';
  const plans = [{ id: planId, symbol: '021000', amount: 200, currency: 'CNY', frequency: 'daily', day: 1, time: '14:30', active: true, nextAt: Date.parse('2026-12-03T06:30:00Z') }];
  let executions = [];
  let executionSummary = [];
  mockApi(route => {
    const req = route.request();
    const url = new URL(req.url());
    if (url.pathname === '/api/plans' && req.method() === 'GET') {
      return route.fulfill({ json: { plans, executions, executionSummary, barkConfigured: false } });
    }
    if (url.pathname === '/api/plans/fund-nav/021000' && req.method() === 'GET') {
      return route.fulfill({ json: { code: '021000', matched: true, price: 2.5, date: '2026-12-03', source: 'eastmoney' } });
    }
    if (url.pathname === `/api/plans/${planId}/checkins` && req.method() === 'POST') {
      const body = req.postDataJSON();
      const exec = { id: execId, planId, symbol: '021000', amount: body.amount, currency: 'CNY', unitPrice: null, shares: null, navDate: body.navDate, note: body.note || '', executedAt: Date.parse('2026-12-02T07:30:00Z') };
      executions = [exec];
      executionSummary = [{ planId, count: 1, totalAmount: body.amount, pricedCount: 0, pricedAmount: 0, totalShares: 0, avgCost: null }];
      return route.fulfill({ status: 201, json: { execution: exec, executionSummary } });
    }
    if (url.pathname === '/api/plans/checkins/sync-nav' && req.method() === 'POST') {
      executions = executions.map(r => ({ ...r, unitPrice: 2, shares: 100 }));
      executionSummary = [{ planId, count: 1, totalAmount: 200, pricedCount: 1, pricedAmount: 200, totalShares: 100, avgCost: 2 }];
      return route.fulfill({ json: { updated: 1, checked: 1, executions, executionSummary } });
    }
    if (url.pathname === `/api/plans/checkins/${execId}` && req.method() === 'PATCH') {
      const { unitPrice } = req.postDataJSON();
      const shares = Math.round((200 / unitPrice) * 1e6) / 1e6;
      executions = executions.map(r => ({ ...r, unitPrice, shares }));
      executionSummary = [{ planId, count: 1, totalAmount: 200, pricedCount: 1, pricedAmount: 200, totalShares: shares, avgCost: unitPrice }];
      return route.fulfill({ json: { execution: executions[0], executionSummary } });
    }
    return route.fulfill({ status: 404, json: {} });
  });

  await page.goto(`${origin}/plans`);
  const card = page.getByRole('article', { name: '021000' });
  await card.getByRole('button', { name: '已买入打卡' }).click();
  await card.getByRole('button', { name: '15:00 后买入（次交易日净值）' }).click();
  await card.getByRole('button', { name: '确认打卡' }).click();
  const postReq = requests.find(r => r.method === 'POST' && r.path.endsWith('/checkins'));
  assert.equal(postReq.body.tradeTiming, 'after15');
  assert.match(postReq.body.navDate, /^\d{4}-\d{2}-\d{2}$/);
  await page.getByText(/待自动补录 \d{4}-\d{2}-\d{2} 净值/).waitFor();

  await page.getByRole('button', { name: '检查待补录净值 (1)' }).click();
  await page.getByText('已自动补录 1 条确认净值。').waitFor();
  await card.getByText(/持仓均价 2\.00 CNY/).waitFor();

  await page.getByRole('button', { name: '改净值' }).click();
  await page.getByLabel('补录成交单价或净值').fill('2.5');
  await page.getByRole('button', { name: '保存', exact: true }).click();
  await card.getByText(/持仓均价 2\.50 CNY/).waitFor();
}));

test('supports back-entering historical buys for domestic funds and US ETFs with date-matched prices', () => withPage(async ({ page, origin, requests, mockApi }) => {
  const cnId = '77777777-7777-4777-8777-777777777777';
  const usId = '88888888-8888-4888-8888-888888888888';
  const plans = [
    { id: cnId, symbol: '021000', amount: 200, currency: 'CNY', frequency: 'monthly', day: 1, time: '14:30', active: true, nextAt: Date.parse('2027-01-01T06:30:00Z') },
    { id: usId, symbol: 'QQQ', amount: 500, currency: 'USD', frequency: 'monthly', day: 1, time: '09:00', active: true, nextAt: Date.parse('2027-01-01T01:00:00Z') },
  ];
  let executions = [];
  let executionSummary = [];
  mockApi(route => {
    const req = route.request();
    const url = new URL(req.url());
    if (url.pathname === '/api/plans' && req.method() === 'GET') {
      return route.fulfill({ json: { plans, executions, executionSummary, barkConfigured: false } });
    }
    if (url.pathname === '/api/plans/fund-nav/021000') {
      if (url.searchParams.get('date') === '2026-10-15') {
        return route.fulfill({ json: { code: '021000', matched: true, price: 2, date: '2026-10-15', source: 'eastmoney' } });
      }
      return route.fulfill({ json: { code: '021000', matched: true, price: 2.4, date: '2026-12-03', source: 'eastmoney' } });
    }
    if (url.pathname === '/api/top100/stock/QQQ') {
      if (url.searchParams.get('start') === '2026-10-15') {
        return route.fulfill({ json: { ticker: 'QQQ', bars: [['2026-10-15', 495, 500, 490, 502, 1]] } });
      }
      return route.fulfill({ json: { ticker: 'QQQ', bars: [['2026-12-03', 540, 550, 538, 552, 1]] } });
    }
    if (req.method() === 'POST' && url.pathname.endsWith('/checkins')) {
      const plan = plans.find(p => url.pathname.includes(p.id));
      const body = req.postDataJSON();
      const shares = body.unitPrice ? Math.round((body.amount / body.unitPrice) * 1e6) / 1e6 : null;
      const executedAt = body.executedDate ? Date.parse(`${body.executedDate}T06:00:00Z`) : Date.now();
      const exec = { id: `e-${executions.length + 1}`, planId: plan.id, symbol: plan.symbol, amount: body.amount, currency: plan.currency, unitPrice: body.unitPrice ?? null, shares, navDate: body.navDate ?? null, note: body.note || '', executedAt };
      executions = [exec, ...executions];
      executionSummary = [
        ...executionSummary.filter(s => s.planId !== plan.id),
        { planId: plan.id, count: 1, totalAmount: body.amount, pricedCount: 1, pricedAmount: body.amount, totalShares: shares, avgCost: body.unitPrice },
      ];
      return route.fulfill({ status: 201, json: { execution: exec, executionSummary } });
    }
    return route.fulfill({ status: 404, json: {} });
  });

  await page.goto(`${origin}/plans`);
  // 1. Historical domestic fund buy
  const cnCard = page.getByRole('article', { name: '021000' });
  await cnCard.getByRole('button', { name: '已买入打卡' }).click();
  await cnCard.getByLabel(/买入日期/).fill('2026-10-15');
  await cnCard.getByRole('button', { name: '15:00 前买入（当日净值）' }).click();
  await cnCard.getByRole('button', { name: '取该日净值' }).click();
  await cnCard.getByText('已匹配单位净值 2.00（东方财富 · 净值日 2026-10-15）').waitFor();
  await cnCard.getByRole('button', { name: '确认打卡' }).click();
  // Latest live NAV (2.4) should NOT have been overwritten by historical 2.0 -> 100 shares * 2.4 = 240 (+20%)
  await cnCard.getByText(/持仓均价 2\.00 CNY/).waitFor();
  await cnCard.getByText(/估算市值 240 CNY/).waitFor();
  await cnCard.getByText(/\+40 \(\+20\.00%\)/).waitFor();

  // 2. Historical US ETF buy
  const usCard = page.getByRole('article', { name: 'QQQ' });
  await usCard.getByRole('button', { name: '已买入打卡' }).click();
  await usCard.getByLabel(/买入日期/).fill('2026-10-15');
  await usCard.getByRole('button', { name: '取该日收盘价' }).click();
  await usCard.getByText('已匹配收盘价 500.00（Yahoo Finance · 日线日期 2026-10-15）').waitFor();
  await usCard.getByRole('button', { name: '确认打卡' }).click();
  await usCard.getByText(/持仓均价 500\.00 USD/).waitFor();
  await usCard.getByText(/估算市值 550 USD/).waitFor();
  await usCard.getByText(/\+50 \(\+10\.00%\)/).waitFor();

  const cnPost = requests.find(r => r.method === 'POST' && r.path.includes(cnId));
  assert.equal(cnPost.body.executedDate, '2026-10-15');
  assert.equal(cnPost.body.unitPrice, 2);
  const usPost = requests.find(r => r.method === 'POST' && r.path.includes(usId));
  assert.equal(usPost.body.executedDate, '2026-10-15');
  assert.equal(usPost.body.unitPrice, 500);
}));

test('supports editing monthly budget bidirectionally, QDII limit warning, live projection, and jumping back to calculator', () => withPage(async ({ page, origin, mockApi }) => {
  const planId = '99999999-9999-4999-8999-999999999999';
  const plans = [{ id: planId, symbol: '021000', amount: 200, currency: 'CNY', frequency: 'daily', day: 1, time: '14:30', active: true, nextAt: Date.parse('2027-01-01T06:30:00Z') }];
  const executionSummary = [{ planId, count: 10, totalAmount: 2000, pricedCount: 10, pricedAmount: 2000, totalShares: 1000, avgCost: 2, realizedPnl: 0 }];
  mockApi(route => {
    const url = new URL(route.request().url());
    if (url.pathname === '/api/plans') return route.fulfill({ json: { plans, executions: [], executionSummary, barkConfigured: false } });
    if (url.pathname === '/api/plans/fund-nav/021000') return route.fulfill({ json: { code: '021000', matched: true, price: 2.5, date: '2026-12-03', source: 'eastmoney' } });
    return route.fulfill({ status: 404, json: {} });
  });

  await page.goto(`${origin}/plans`);
  // Top overview shows 10-year long-term projection for all active plans
  await page.getByText('坚持 10 年预计总资产').waitFor();

  const card = page.getByRole('article', { name: '021000' });
  await card.getByRole('button', { name: '编辑' }).click();
  const monthlyInput = page.getByLabel('等效月定投预算');
  const amountInput = page.getByLabel('每次金额');
  assert.equal(await monthlyInput.inputValue(), '4200');

  // Raise monthly budget above 021000 daily limit (200 * 21 = 4200) -> triggers QDII limit warning!
  await monthlyInput.fill('5000');
  assert.equal(await amountInput.inputValue(), '238.1');
  await page.getByText(/已超过 021000 单日限额（200 元）/).waitFor();

  // Lower back to 3150/month -> daily 150, warning disappears
  await monthlyInput.fill('3150');
  assert.equal(await amountInput.inputValue(), '150');
  assert.equal(await page.getByText(/已超过 021000 单日限额/).count(), 0);

  // Switch preview horizon to 15 then 20 years and jump to calculator
  await page.getByRole('button', { name: '15年' }).click();
  await page.getByText('15 年后预计市值').waitFor();
  await page.getByRole('button', { name: '20年' }).click();
  await page.getByText('20 年后预计市值').waitFor();
  await page.getByRole('link', { name: /带入计算器看完整历史回测/ }).click();
  await page.waitForFunction(() => document.getElementById('btgrid')?.children.length > 0);
  assert.equal(await page.locator('#s_frequency').inputValue(), 'daily');
  assert.equal(await page.locator('#n_mon').inputValue(), '150');
  assert.equal(await page.locator('#n_fee').inputValue(), '0.75');
  assert.equal(await page.locator('#n_yrs').inputValue(), '20');
  assert.equal(await page.locator('#n_lump').inputValue(), '2500'); // 1000 shares * 2.5 NAV!
}));

test('Top100 ndx100 shows index weights instead of dashes and backfills live market cap', () => withPage(async ({ page, origin, mockApi }) => {
  const days = ['2026-11-28', '2026-12-01'];
  const datasets = {
    top100: [
      { rank: 1, symbol: 'AAPL', name: 'Apple', weight_pct: null, market_cap_b: 3350, sector: '科技' },
    ],
    ndx100: [
      { rank: 1, symbol: 'NVDA', name: 'NVIDIA', weight_pct: 8.61, market_cap_b: 3000, sector: '半导体' },
      { rank: 2, symbol: 'LRCX', name: 'Lam Research', weight_pct: 0.85, market_cap_b: null, sector: '半导体' },
    ],
    sp500: [
      { rank: 1, symbol: 'AAPL', name: 'Apple', weight_pct: null, market_cap_b: 3350, sector: '科技' },
      { rank: 2, symbol: 'INTC', name: 'Intel', weight_pct: null, market_cap_b: null, sector: '半导体' },
    ],
  };
  const liveCaps = {
    LRCX: 215e9,
    INTC: 112e9,
  };
  mockApi(route => {
    const url = new URL(route.request().url());
    if (url.pathname === '/api/top100/indices') {
      return route.fulfill({ json: [{ id: 'top100', name: '市值 Top100' }, { id: 'sp500', name: '标普500' }, { id: 'ndx100', name: '纳指100' }] });
    }
    if (url.pathname === '/api/top100/stocks') {
      const idx = url.searchParams.get('index') || 'top100';
      return route.fulfill({ json: datasets[idx] || [] });
    }
    if (url.pathname === '/api/top100/rank') {
      const idx = url.searchParams.get('index') || 'top100';
      return route.fulfill({ json: (datasets[idx] || []).map(row => ({ symbol: row.symbol, name: row.name, chg_pct: 1.2, price: 100 })) });
    }
    if (url.pathname.startsWith('/api/top100/stock/')) {
      return route.fulfill({ json: { bars: days.map((d, i) => [d, 100 + i, 101 + i]) } });
    }
    if (url.pathname.startsWith('/api/top100/fundamentals/')) {
      const sym = url.pathname.split('/').at(-1);
      return route.fulfill({ json: { ticker: sym, name: sym, sector: '半导体', metrics: liveCaps[sym] ? { market_cap: liveCaps[sym] } : {} } });
    }
    return route.fulfill({ status: 404, json: {} });
  });

  await page.goto(`${origin}/top100`);
  await page.getByRole('button', { name: '市值顺序' }).waitFor();
  assert.equal(await page.locator('.top100-stock .top100-size').first().textContent(), '$3.35T');

  await page.getByRole('button', { name: '纳指100' }).click();
  await page.getByRole('button', { name: '权重顺序' }).waitFor();
  const ndxSizes = await page.locator('.top100-stock .top100-size').allTextContents();
  assert.deepEqual(ndxSizes, ['8.61%', '0.85%']);
  await page.getByRole('button', { name: /LRCX/ }).click();
  await page.locator('.top100-metrics').getByText('0.85%').waitFor();
  await page.locator('.top100-metrics').getByText('$215B').waitFor();

  await page.getByRole('button', { name: '标普500' }).click();
  await page.getByRole('button', { name: '指数顺序' }).waitFor();
  assert.equal(await page.locator('.top100-stock .top100-size').nth(1).textContent(), '—');
  await page.getByRole('button', { name: /INTC/ }).click();
  await page.locator('.top100-metrics').getByText('$112B').waitFor();
  assert.equal(await page.locator('.top100-stock .top100-size').nth(1).textContent(), '$112B');
}));

test('Top100 rank view updates movers on range changes without race cancellation and handles 5y cleanly', () => withPage(async ({ page, origin, requests, mockApi }) => {
  const rankByRange = {
    '1d': [
      { symbol: 'AAPL', name: 'Apple', chg_pct: 1.5, price: 203, date: '2026-12-24' },
      { symbol: 'NVDA', name: 'NVIDIA', chg_pct: -2.4, price: 117, date: '2026-12-24' },
    ],
    '1mo': [
      { symbol: 'AAPL', name: 'Apple', chg_pct: 2.5, price: 205 },
      { symbol: 'NVDA', name: 'NVIDIA', chg_pct: -1.2, price: 118 },
    ],
    '3mo': [
      { symbol: 'AAPL', name: 'Apple', chg_pct: -4.1, price: 192 },
      { symbol: 'NVDA', name: 'NVIDIA', chg_pct: 18.6, price: 142 },
    ],
    '1y': [
      { symbol: 'AAPL', name: 'Apple', chg_pct: 25.0, price: 250 },
      { symbol: 'NVDA', name: 'NVIDIA', chg_pct: 82.3, price: 218 },
    ],
  };
  mockApi(route => {
    const url = new URL(route.request().url());
    if (url.pathname === '/api/top100/indices') return route.fulfill({ json: [{ id: 'top100', name: '市值 Top100' }] });
    if (url.pathname === '/api/top100/stocks') {
      return route.fulfill({ json: [
        { rank: 1, symbol: 'AAPL', name: 'Apple', market_cap_b: 3350, sector: '科技' },
        { rank: 2, symbol: 'NVDA', name: 'NVIDIA', market_cap_b: 3200, sector: '半导体' },
      ] });
    }
    if (url.pathname === '/api/top100/rank') {
      const range = url.searchParams.get('range');
      if (!(range in rankByRange)) return route.fulfill({ status: 400, json: { detail: 'unsupported range' } });
      return route.fulfill({ json: rankByRange[range] });
    }
    if (url.pathname.startsWith('/api/top100/stock/')) {
      const range = url.searchParams.get('range');
      const endClose = range === '3mo' ? 192 : range === '5y' ? 300 : 205;
      return route.fulfill({ json: { bars: [['2026-01-02', 200, 200], ['2026-12-01', endClose, endClose]] } });
    }
    if (url.pathname.startsWith('/api/top100/fundamentals/')) {
      return route.fulfill({ json: { ticker: 'AAPL', name: 'Apple Inc.', sector: '科技' } });
    }
    return route.fulfill({ status: 404, json: {} });
  });

  await page.goto(`${origin}/top100`);
  await page.getByRole('heading', { name: 'Apple Inc.' }).waitFor();

  // Switching range in chart mode must update selectedStock.chg_pct (not get cancelled by loadDetail)
  await page.getByRole('group', { name: '视图和时间范围' }).getByRole('button', { name: '3月' }).click();
  await page.locator('.top100-metrics').getByText('-4.10%').waitFor();

  // Switch to 涨跌榜 and change ranges
  await page.getByRole('group', { name: '视图和时间范围' }).getByRole('button', { name: '涨跌榜' }).click();
  const moverGrid = page.locator('.top100-mover-grid');
  const gainers = moverGrid.locator('div').first();
  const losers = moverGrid.locator('div').nth(1);
  await gainers.getByText('+18.60%').waitFor();
  assert.match(await gainers.locator('button').first().innerText(), /NVDA\s+\+18.60%\s+来源未知 · 日期未知/);

  const stockRequestsBefore = requests.filter(r => r.path.startsWith('/api/top100/stock/')).length;
  await page.getByRole('group', { name: '视图和时间范围' }).getByRole('button', { name: '当日' }).click();
  await gainers.getByText('+1.50%').waitFor();
  await losers.getByText('-2.40%').waitFor();
  await gainers.getByText(/来源未知 · 2026-12-24/).first().waitFor();
  assert.equal(requests.filter(r => r.path.startsWith('/api/top100/stock/')).length, stockRequestsBefore);

  // Switching back to 个股走势 from 当日 must fall back to 1月 cleanly (no 1d request to /stock/)
  await page.getByRole('group', { name: '视图和时间范围' }).getByRole('button', { name: '个股走势' }).click();
  await page.locator('.top100-metrics').getByText('+2.50%').waitFor();
  assert.equal(requests.some(r => r.path.includes('/stock/') && r.path.includes('range=1d')), false);

  await page.getByRole('group', { name: '视图和时间范围' }).getByRole('button', { name: '涨跌榜' }).click();
  await page.getByRole('group', { name: '视图和时间范围' }).getByRole('button', { name: '1年' }).click();
  await gainers.getByText('+82.30%').waitFor();
  await losers.getByText('+25.00%').waitFor();

  await page.getByRole('group', { name: '视图和时间范围' }).getByRole('button', { name: '5年' }).click();
  await page.getByRole('alert').filter({ hasText: '涨跌榜仅支持当日、近5日、1月、3月、6月、1年区间' }).waitFor();
  assert.equal(requests.some(r => r.path.includes('/rank?') && r.path.includes('range=5y')), false);

  await page.getByRole('group', { name: '视图和时间范围' }).getByRole('button', { name: '个股走势' }).click();
  await page.locator('.top100-metrics').getByText('+50.00%').waitFor();

  await page.getByRole('group', { name: '视图和时间范围' }).getByRole('button', { name: '涨跌榜' }).click();
  await page.getByRole('group', { name: '视图和时间范围' }).getByRole('button', { name: '1月' }).click();
  await gainers.getByText('+2.50%').waitFor();
  await losers.getByText('-1.20%').waitFor();
}));
