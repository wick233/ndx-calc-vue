const test = require('node:test');
const assert = require('node:assert/strict');

function createMockDb() {
  const store = new Map();
  return {
    store,
    prepare(sql) {
      let args = [];
      return {
        bind(...params) {
          args = params;
          return this;
        },
        async first() {
          if (sql.includes('SELECT payload FROM cache')) {
            const [key, now] = args;
            const entry = store.get(key);
            return entry && entry.expiresAt > now ? { payload: entry.payload } : null;
          }
          return null;
        },
        async run() {
          if (sql.includes('INSERT INTO cache')) {
            const [key, payload, expiresAt] = args;
            store.set(key, { payload, expiresAt });
          }
          return { success: true };
        },
      };
    },
  };
}

function buildTencentLine(sym, enName, price, pe, capYi, eps, h52, l52, pb, divYield) {
  const parts = Array(73).fill('');
  parts[0] = '200';
  parts[1] = sym;
  parts[2] = `${sym}.OQ`;
  parts[3] = String(price);
  parts[35] = 'USD';
  parts[39] = String(pe);
  parts[45] = String(capYi);
  parts[46] = enName;
  parts[47] = String(eps);
  parts[48] = String(h52);
  parts[49] = String(l52);
  parts[51] = String(pb);
  parts[52] = String(divYield);
  return `v_us${sym}="${parts.join('~')}";`;
}

test('toTencentSymbol/fromTencentSymbol convert share-class dashes and dots', async () => {
  const { toTencentSymbol, fromTencentSymbol } = await import('../server/top100/worker.js');
  assert.equal(toTencentSymbol('BRK-B'), 'usBRK.B');
  assert.equal(toTencentSymbol('lrcx'), 'usLRCX');
  assert.equal(fromTencentSymbol('BRK.B'), 'BRK-B');
  assert.equal(fromTencentSymbol('goog'), 'GOOG');
});

test('parseTencentQuotes parses market caps, metrics, share classes, and ignores missing matches', async () => {
  const { parseTencentQuotes } = await import('../server/top100/worker.js');
  const text = [
    buildTencentLine('LRCX', 'Lam Research Corporation', 179.05, 26.68, 2236.64068, 6.71, 437.32, 169.98, 16.08, 0.66),
    buildTencentLine('BRK.B', 'Berkshire Hathaway Inc.', 587.84, 16.45, 12488.77386, 35.73, 596.92, 464.01, 1.64, ''),
    'v_pv_none_match="1";',
  ].join('\n');
  const map = parseTencentQuotes(text);
  assert.equal(map.size, 2);
  const lrcx = map.get('LRCX');
  assert.equal(lrcx.name, 'Lam Research Corporation');
  assert.equal(lrcx.market_cap_b, 223.66);
  assert.equal(lrcx.market_cap, 223664068000);
  assert.equal(lrcx.trailing_pe, 26.68);
  assert.equal(lrcx.price_to_book, 16.08);
  assert.equal(lrcx.dividend_yield_pct, 0.66);
  const brk = map.get('BRK-B');
  assert.equal(brk.market_cap_b, 1248.88);
  assert.equal(brk.dividend_yield_pct, null);
});

test('fundamentals, quote, and stocks routes return live market cap from Tencent even when Yahoo fails with 401', async () => {
  const mod = await import('../server/top100/worker.js');
  const worker = mod.default;
  const origFetch = globalThis.fetch;
  const db = createMockDb();
  const samplePayload = [
    buildTencentLine('LRCX', 'Lam Research Corporation', 179.05, 26.68, 2236.64068, 6.71, 437.32, 169.98, 16.08, 0.66),
    buildTencentLine('INTC', 'Intel Corporation', 57.07, -24.39, 3033.27050, -2.34, 142.35, 35.82, 2.64, ''),
    buildTencentLine('GOOG', 'Alphabet Inc.', 289.20, 15.10, 35554.24800, 19.15, 403.66, 255.83, 5.39, 0.30),
  ].join('\n');

  globalThis.fetch = async (url) => {
    const target = String(url);
    if (target.startsWith('https://qt.gtimg.cn/q=')) {
      return new Response(samplePayload, { status: 200, headers: { 'content-type': 'text/plain; charset=gbk' } });
    }
    if (target.includes('slickcharts.com/nasdaq100')) {
      const html = [
        '<table><tr><th>#</th><th>Company</th><th>Symbol</th><th>Weight</th></tr>',
        '<tr><td>1</td><td>Alphabet Inc.</td><td>GOOG</td><td>5.20%</td></tr>',
        '<tr><td>2</td><td>Intel Corporation</td><td>INTC</td><td>1.10%</td></tr>',
        '<tr><td>3</td><td>Lam Research</td><td>LRCX</td><td>0.85%</td></tr>',
        '</table>',
      ].join('');
      return new Response(html, { status: 200, headers: { 'content-type': 'text/html' } });
    }
    if (target.includes('fc.yahoo.com')) {
      return new Response('', { status: 404, headers: { 'set-cookie': 'A1=test; Path=/' } });
    }
    if (target.includes('getcrumb')) {
      return new Response('crumb-test', { status: 200 });
    }
    if (target.includes('quoteSummary')) {
      return new Response(JSON.stringify({ finance: { error: { description: 'Invalid Crumb' } } }), { status: 401 });
    }
    return new Response('not found', { status: 404 });
  };

  try {
    const stocksRes = await worker.fetch(new Request('https://example.com/api/stocks?index=ndx100'), { DB: db });
    assert.equal(stocksRes.status, 200);
    const stocks = await stocksRes.json();
    assert.equal(stocks.length, 3);
    assert.equal(stocks[0].constituentSource, 'slickcharts');
    assert.equal(stocks[0].capSource, 'tencent');
    assert.equal(stocks.find(s => s.symbol === 'GOOG').market_cap_b, 3555.42);
    assert.equal(stocks.find(s => s.symbol === 'INTC').market_cap_b, 303.33);
    assert.equal(stocks.find(s => s.symbol === 'LRCX').market_cap_b, 223.66);
    assert.equal(stocks.find(s => s.symbol === 'LRCX').weight_pct, 0.85);
    assert.ok(db.store.has('constituents:v2:ndx100'));

    const fundRes = await worker.fetch(new Request('https://example.com/api/fundamentals/LRCX'), { DB: db });
    assert.equal(fundRes.status, 200);
    const fund = await fundRes.json();
    assert.equal(fund.source_error, undefined);
    assert.equal(fund.metrics.market_cap, 223664068000);
    assert.equal(fund.metrics.trailing_pe, 26.68);
    assert.equal(fund.metrics.price_to_book, 16.08);
    assert.equal(fund.metrics.dividend_yield_pct, 0.66);
    assert.ok(db.store.has('fundamentals:v3:LRCX'));

    const quoteRes = await worker.fetch(new Request('https://example.com/api/quote/LRCX'), { DB: db });
    assert.equal(quoteRes.status, 200);
    const quote = await quoteRes.json();
    assert.equal(quote.marketCap, 223.66);
    assert.ok(db.store.has('quote:v2:LRCX'));
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('bundled Top100 is intentional; index fallback survives cache without an invented date', async t => {
  const { default: worker } = await import('../server/top100/worker.js');
  t.mock.method(globalThis, 'fetch', async () => new Response('', { status: 503 }));
  const DB = createMockDb();
  for (const index of ['top100', 'sp500', 'sp500']) {
    const [row] = await (await worker.fetch(new Request(`https://example.com/api/stocks?index=${index}`), { DB })).json();
    assert.equal(row.constituentSource, 'bundled');
    assert.equal(row.constituentFallback, index !== 'top100');
    assert.equal(row.date, undefined);
  }
});

test('enrichMarketCaps leaves original rows intact when Tencent request fails', async () => {
  const { enrichMarketCaps } = await import('../server/top100/worker.js');
  const rows = [{ rank: 1, symbol: 'AAPL', name: 'Apple', market_cap_b: 3350 }];
  const failingFetch = async () => { throw new Error('network error'); };
  const result = await enrichMarketCaps(rows, failingFetch);
  assert.equal(result.enriched, false);
  assert.deepEqual(result.rows, rows);
});

test('bundled Chinese profiles cover newly added SP500/NDX100 tickers and suppress English industry', async () => {
  const mod = await import('../server/top100/worker.js');
  const { PROFILES } = await import('../server/top100/profiles.js');
  const worker = mod.default;
  const origFetch = globalThis.fetch;
  const db = createMockDb();
  for (const sym of ['ANT', 'MDLN', 'LNG', 'ROIV', 'SN', 'RKT']) {
    assert.ok(PROFILES[sym], `missing Chinese profile for ${sym}`);
    assert.match(PROFILES[sym][0], /[\u4e00-\u9fff]/);
    assert.match(PROFILES[sym][1], /[\u4e00-\u9fff]/);
  }
  globalThis.fetch = async (url) => {
    const target = String(url);
    if (target.includes('slickcharts.com/sp500')) {
      const html = [
        '<table><tr><th>#</th><th>Company</th><th>Symbol</th><th>Weight</th></tr>',
        '<tr><td>1</td><td>Cheniere Energy</td><td>LNG</td><td>0.12%</td></tr>',
        '<tr><td>2</td><td>Bad Row</td><td>5.79</td><td>1.00%</td></tr>',
        '</table>',
      ].join('');
      return new Response(html, { status: 200, headers: { 'content-type': 'text/html' } });
    }
    if (target.startsWith('https://qt.gtimg.cn/q=')) {
      return new Response(buildTencentLine('LNG', 'Cheniere Energy, Inc.', 220, 12.3, 490.5, 17.8, 250, 180, 4.1, 0.9), { status: 200 });
    }
    if (target.includes('fc.yahoo.com')) {
      return new Response('', { status: 404, headers: { 'set-cookie': 'A1=test; Path=/' } });
    }
    if (target.includes('getcrumb')) return new Response('crumb-test', { status: 200 });
    if (target.includes('quoteSummary')) {
      return new Response(JSON.stringify({
        quoteSummary: {
          result: [{
            price: { marketCap: { raw: 49050000000 }, currency: 'USD', longName: 'Cheniere Energy, Inc.' },
            assetProfile: { sector: 'Energy', industry: 'Oil & Gas Midstream', longBusinessSummary: 'English summary.' },
          }],
        },
      }), { status: 200 });
    }
    return new Response('not found', { status: 404 });
  };
  try {
    const spRows = await (await worker.fetch(new Request('https://example.com/api/stocks?index=sp500'), { DB: db })).json();
    assert.deepEqual(spRows.map(r => r.symbol), ['LNG']);
    const fund = await (await worker.fetch(new Request('https://example.com/api/fundamentals/LNG'), { DB: db })).json();
    assert.equal(fund.sector, '液化天然气基础设施');
    assert.equal(fund.industry, null);
    assert.match(fund.business_summary, /Cheniere Energy.*液化天然气/);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('rank route 1d uses Tencent batch quotes and falls back to Yahoo daily bars', async () => {
  const mod = await import('../server/top100/worker.js');
  const worker = mod.default;
  const origFetch = globalThis.fetch;
  const db = createMockDb();

  const buildDailyLine = (sym, enName, price, prevClose, dateStr, chg, chgPct) => {
    const parts = Array(73).fill('');
    parts[0] = '200';
    parts[1] = sym;
    parts[2] = `${sym}.OQ`;
    parts[3] = String(price);
    parts[4] = String(prevClose);
    parts[30] = dateStr;
    parts[31] = String(chg);
    parts[32] = String(chgPct);
    parts[35] = 'USD';
    parts[45] = '1000';
    parts[46] = enName;
    return `v_us${sym}="${parts.join('~')}";`;
  };

  let tencentCalls = 0;
  let yahooCalls = [];
  globalThis.fetch = async (url) => {
    const target = String(url);
    if (target.includes('slickcharts.com/nasdaq100')) {
      return new Response([
        '<table><tr><th>#</th><th>Company</th><th>Symbol</th><th>Weight</th></tr>',
        '<tr><td>1</td><td>Apple Inc.</td><td>AAPL</td><td>8.00%</td></tr>',
        '<tr><td>2</td><td>Microsoft Corp.</td><td>MSFT</td><td>7.00%</td></tr>',
        '</table>',
      ].join(''), { status: 200, headers: { 'content-type': 'text/html' } });
    }
    if (target.startsWith('https://qt.gtimg.cn/q=')) {
      tencentCalls += 1;
      // Only return AAPL; MSFT should fall back to Yahoo chart bars
      return new Response(buildDailyLine('AAPL', 'Apple Inc.', 204, 200, '2026-12-24 13:00:00', 4, 2), { status: 200 });
    }
    if (target.includes('query1.finance.yahoo.com/v8/finance/chart/MSFT')) {
      yahooCalls.push(target);
      return new Response(JSON.stringify({
        chart: {
          result: [{
            meta: {},
            timestamp: [Date.parse('2026-12-23T21:00:00Z') / 1000, Date.parse('2026-12-24T18:00:00Z') / 1000],
            indicators: { quote: [{ open: [400, 410], high: [405, 412], low: [398, 405], close: [400, 408], volume: [1, 1] }] },
          }],
        },
      }), { status: 200 });
    }
    return new Response('not found', { status: 404 });
  };

  try {
    const res = await worker.fetch(new Request('https://example.com/api/rank?index=ndx100&range=1d'), { DB: db });
    assert.equal(res.status, 200);
    const rows = await res.json();
    assert.equal(rows.length, 2);
    const aapl = rows.find(r => r.symbol === 'AAPL');
    const msft = rows.find(r => r.symbol === 'MSFT');
    assert.deepEqual(aapl, { symbol: 'AAPL', name: 'Apple Inc.', price: 204, prev_close: 200, chg_pct: 2, date: '2026-12-24', start_date: null });
    assert.deepEqual(msft, { symbol: 'MSFT', name: 'Microsoft Corp.', price: 408, prev_close: 400, chg_pct: 2, date: '2026-12-24', start_date: '2026-12-23' });
    const enriched = await (await worker.fetch(new Request(`https://example.com/api/rank?index=ndx100&range=1d&includeMeta=1`), { DB: db })).json();
    assert.deepEqual(enriched.map(row => [row.rankSource, row.rankFallback]), [['tencent', false], ['yahoo', true]]);
    assert.ok(tencentCalls >= 1);
    assert.equal(yahooCalls.length, 1);
  } finally {
    globalThis.fetch = origFetch;
  }
});
