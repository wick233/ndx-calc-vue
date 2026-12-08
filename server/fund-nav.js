const DAY = 86_400_000;
const BEIJING_OFFSET = 8 * 3_600_000;
const YMD_RE = /^\d{4}-\d{2}-\d{2}$/;
const CN_FUND_RE = /^\d{6}$/;

export function isCnFundCode(symbol) {
  return typeof symbol === 'string' && CN_FUND_RE.test(symbol);
}

export function isValidYmd(value) {
  if (typeof value !== 'string' || !YMD_RE.test(value)) return false;
  const [y, m, d] = value.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

export function beijingDateParts(ms = Date.now()) {
  const shifted = new Date(ms + BEIJING_OFFSET);
  const year = shifted.getUTCFullYear();
  const month = shifted.getUTCMonth() + 1;
  const day = shifted.getUTCDate();
  const dow = shifted.getUTCDay();
  const hour = shifted.getUTCHours();
  const minute = shifted.getUTCMinutes();
  const pad = n => String(n).padStart(2, '0');
  return { year, month, day, dow, hour, minute, ymd: `${year}-${pad(month)}-${pad(day)}` };
}

export function shiftYmd(ymd, days) {
  const [y, m, d] = ymd.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  const pad = n => String(n).padStart(2, '0');
  return `${dt.getUTCFullYear()}-${pad(dt.getUTCMonth() + 1)}-${pad(dt.getUTCDate())}`;
}

export function resolveNavDateFromYmd(ymd, timing = 'before15') {
  if (!isValidYmd(ymd)) return null;
  const [y, m, d] = ymd.split('-').map(Number);
  let cursor = Date.UTC(y, m - 1, d);
  const dow = new Date(cursor).getUTCDay();
  if (timing === 'after15' && dow >= 1 && dow <= 5) {
    cursor += DAY;
  }
  while (new Date(cursor).getUTCDay() === 0 || new Date(cursor).getUTCDay() === 6) {
    cursor += DAY;
  }
  const out = new Date(cursor);
  const pad = n => String(n).padStart(2, '0');
  return `${out.getUTCFullYear()}-${pad(out.getUTCMonth() + 1)}-${pad(out.getUTCDate())}`;
}

export function beijingDateToMs(ymd, hour = 14, minute = 0) {
  if (!isValidYmd(ymd)) return null;
  const [y, m, d] = ymd.split('-').map(Number);
  return Date.UTC(y, m - 1, d, hour, minute, 0, 0) - BEIJING_OFFSET;
}

export function resolveFundNavDate(ms = Date.now(), timing = 'auto') {
  const bj = beijingDateParts(ms);
  const effectiveTiming = timing === 'before15' || timing === 'after15'
    ? timing
    : (bj.hour >= 15 ? 'after15' : 'before15');
  return resolveNavDateFromYmd(bj.ymd, effectiveTiming);
}

function parseEastmoneyNavRows(rawList) {
  const items = [];
  for (const row of rawList) {
    const price = Number(row?.DWJZ);
    const date = typeof row?.FSRQ === 'string' ? row.FSRQ.trim() : '';
    if (!Number.isFinite(price) || price <= 0 || !isValidYmd(date)) continue;
    const changePct = row?.JZZZL !== '' && row?.JZZZL != null && Number.isFinite(Number(row.JZZZL))
      ? Number(row.JZZZL)
      : null;
    const purchaseStatus = typeof row?.SGZT === 'string' ? row.SGZT.trim() : '';
    items.push({ date, price, changePct, purchaseStatus });
  }
  return items;
}

async function fetchEastmoneyNavPage(code, fetcher = fetch, { pageIndex = 1, pageSize = 20, range = null } = {}) {
  if (!isCnFundCode(code)) return { items: [], totalCount: 0 };
  // Eastmoney's lsjz endpoint returns Data:null for pageSize > 200 and caps each page at 20 rows.
  const safeSize = Math.min(20, Math.max(1, Math.trunc(Number(pageSize) || 20)));
  const safePage = Math.max(1, Math.trunc(Number(pageIndex) || 1));
  let url = `https://api.fund.eastmoney.com/f10/lsjz?fundCode=${code}&pageIndex=${safePage}&pageSize=${safeSize}`;
  if (range?.startDate && isValidYmd(range.startDate)) url += `&startDate=${range.startDate}`;
  if (range?.endDate && isValidYmd(range.endDate)) url += `&endDate=${range.endDate}`;
  const response = await fetcher(
    url,
    {
      headers: {
        Referer: 'https://fundf10.eastmoney.com/',
        'User-Agent': 'Mozilla/5.0',
      },
      signal: AbortSignal.timeout(5000),
    },
  );
  if (!response.ok) return { items: [], totalCount: 0 };
  const payload = await response.json();
  const rawList = Array.isArray(payload?.Data?.LSJZList) ? payload.Data.LSJZList : [];
  const totalCount = Number.isFinite(Number(payload?.TotalCount)) ? Number(payload.TotalCount) : rawList.length;
  return { items: parseEastmoneyNavRows(rawList), totalCount };
}

export async function fetchEastmoneyNavList(code, fetcher = fetch, pageSize = 20, range = null) {
  const { items } = await fetchEastmoneyNavPage(code, fetcher, { pageIndex: 1, pageSize, range });
  items.sort((a, b) => a.date.localeCompare(b.date));
  return items;
}

export async function fetchEastmoneyNavForDate(code, targetDate, fetcher = fetch) {
  const recent = await fetchEastmoneyNavList(code, fetcher, targetDate ? 30 : 1);
  if (!targetDate) return findNavForDate(recent, '');
  const latest = recent.at(-1) || null;
  if (recent.length && targetDate >= recent[0].date) {
    return findNavForDate(recent, targetDate);
  }
  // Historical date older than the latest 30 trading days: query a targeted 20-day window.
  const historic = await fetchEastmoneyNavList(code, fetcher, 20, {
    startDate: targetDate,
    endDate: shiftYmd(targetDate, 20),
  });
  const { matched } = findNavForDate(historic, targetDate);
  return { matched, latest: latest || historic.at(-1) || null };
}

export function findNavForDate(list, targetDate = '') {
  if (!Array.isArray(list) || !list.length) return { matched: null, latest: null };
  const latest = list[list.length - 1];
  if (!targetDate) return { matched: latest, latest };
  const matched = list.find(item => item.date >= targetDate) || null;
  return { matched, latest };
}

const FUND_SIGNAL_META = {
  '021000': { name: '南方纳指100 I', benchmarkSymbol: 'QQQ', benchmarkName: '纳指100 (QQQ)' },
  '016452': { name: '南方纳指100 A', benchmarkSymbol: 'QQQ', benchmarkName: '纳指100 (QQQ)' },
  '513650': { name: '标普500ETF南方', benchmarkSymbol: 'SPY', benchmarkName: '标普500 (SPY)' },
  QQQ: { name: 'Invesco QQQ' },
  SPY: { name: 'SPDR S&P 500' },
};

export function lookupFundSignalMeta(symbol) {
  return typeof symbol === 'string' ? (FUND_SIGNAL_META[symbol.trim().toUpperCase()] || null) : null;
}

function computeSignalSeriesMetrics(prices, explicitChangePct = null, fallbackPrev = null) {
  if (!Array.isArray(prices) || !prices.length) return null;
  const latestPrice = prices[prices.length - 1];
  const highPrice = Math.max(...prices);
  const lowPrice = Math.min(...prices);
  if (!(highPrice > 0) || !(latestPrice > 0)) return null;
  const prevPrice = prices.length >= 2 ? prices[prices.length - 2] : fallbackPrev;
  const changePct = Number.isFinite(explicitChangePct)
    ? explicitChangePct
    : (Number.isFinite(prevPrice) && prevPrice > 0 ? (latestPrice / prevPrice - 1) * 100 : null);
  const change5dPct = prices.length >= 6 && prices[prices.length - 6] > 0
    ? (latestPrice / prices[prices.length - 6] - 1) * 100
    : null;
  const change20dPct = prices.length >= 21 && prices[prices.length - 21] > 0
    ? (latestPrice / prices[prices.length - 21] - 1) * 100
    : null;
  let ma20 = null;
  let ma20DiffPct = null;
  if (prices.length >= 20) {
    const sum = prices.slice(-20).reduce((acc, v) => acc + v, 0);
    ma20 = sum / 20;
    if (ma20 > 0) ma20DiffPct = (latestPrice / ma20 - 1) * 100;
  }
  return {
    drawdownPct: prices.length >= 2 ? (latestPrice / highPrice - 1) * 100 : null,
    changePct,
    change5dPct,
    change20dPct,
    ma20,
    ma20DiffPct,
    latestPrice,
    highPrice,
    lowPrice,
  };
}

export async function fetchDrawdownSignal(symbol, fetcher = fetch) {
  if (typeof symbol !== 'string' || !symbol) return null;
  try {
    if (isCnFundCode(symbol)) {
      const first = await fetchEastmoneyNavPage(symbol, fetcher, { pageIndex: 1, pageSize: 20 });
      if (!first.items.length) return null;
      const byDate = new Map(first.items.map(item => [item.date, item]));
      const pagesNeeded = Math.min(13, Math.ceil(first.totalCount / 20));
      if (first.items.length >= 20 && pagesNeeded > 1) {
        const extra = await Promise.allSettled(
          Array.from({ length: pagesNeeded - 1 }, (_, i) =>
            fetchEastmoneyNavPage(symbol, fetcher, { pageIndex: i + 2, pageSize: 20 }),
          ),
        );
        for (const res of extra) {
          if (res.status !== 'fulfilled') continue;
          for (const item of res.value.items) {
            if (!byDate.has(item.date)) byDate.set(item.date, item);
          }
        }
      }
      const list = [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date));
      const latest = list[list.length - 1];
      const metrics = computeSignalSeriesMetrics(list.map(item => item.price), latest.changePct);
      if (!metrics) return null;
      return {
        ...metrics,
        date: latest.date,
        purchaseStatus: latest.purchaseStatus || '',
        priceKind: 'nav',
      };
    }
    if (/^[A-Z][A-Z0-9.-]{0,11}$/.test(symbol)) {
      const response = await fetcher(
        `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?range=1y&interval=1d`,
        {
          headers: { 'user-agent': 'Mozilla/5.0 Top100Dashboard/1.0' },
          signal: AbortSignal.timeout(3500),
        },
      );
      if (!response.ok) return null;
      const payload = await response.json();
      const result = payload?.chart?.result?.[0];
      const rawCloses = result?.indicators?.quote?.[0]?.close || [];
      const rawTimestamps = result?.timestamp || [];
      const points = [];
      for (let i = 0; i < rawCloses.length; i++) {
        const close = rawCloses[i];
        if (!Number.isFinite(close) || close <= 0) continue;
        points.push({ close, ts: rawTimestamps[i] });
      }
      if (!points.length) return null;
      const latest = points[points.length - 1];
      const metaPrev = Number(result?.meta?.chartPreviousClose);
      const metrics = computeSignalSeriesMetrics(
        points.map(item => item.close),
        null,
        Number.isFinite(metaPrev) && metaPrev > 0 ? metaPrev : null,
      );
      if (!metrics) return null;
      const date = Number.isFinite(latest.ts) ? new Date(latest.ts * 1000).toISOString().slice(0, 10) : '';
      return {
        ...metrics,
        date,
        name: typeof result?.meta?.shortName === 'string' ? result.meta.shortName.trim() : '',
        priceKind: 'quote',
      };
    }
    return null;
  } catch {
    return null;
  }
}

export async function backfillPendingNavs(db, nowMs = Date.now(), fetcher = fetch) {
  if (!db) return { updated: 0, checked: 0 };
  const today = beijingDateParts(nowMs).ymd;
  let rows;
  try {
    const res = await db.prepare(
      `SELECT id, symbol, amount, nav_date FROM plan_executions WHERE unit_price IS NULL AND nav_date IS NOT NULL AND nav_date <= ? ORDER BY nav_date ASC LIMIT 20`,
    ).bind(today).all();
    rows = res.results || [];
  } catch {
    return { updated: 0, checked: 0 };
  }
  if (!rows.length) return { updated: 0, checked: 0 };

  const bySymbol = new Map();
  for (const row of rows) {
    if (!isCnFundCode(row.symbol) || !isValidYmd(row.nav_date)) continue;
    if (!bySymbol.has(row.symbol)) {
      if (bySymbol.size >= 5) continue;
      bySymbol.set(row.symbol, []);
    }
    bySymbol.get(row.symbol).push(row);
  }

  let updated = 0;
  for (const [symbol, pendingRows] of bySymbol.entries()) {
    let list;
    try {
      list = await fetchEastmoneyNavList(symbol, fetcher, 30);
    } catch {
      continue;
    }
    if (!list.length) continue;
    for (const row of pendingRows) {
      let { matched } = findNavForDate(list, row.nav_date);
      if (!matched && row.nav_date < list[0].date) {
        try {
          const historic = await fetchEastmoneyNavList(symbol, fetcher, 20, {
            startDate: row.nav_date,
            endDate: shiftYmd(row.nav_date, 20),
          });
          matched = findNavForDate(historic, row.nav_date).matched;
        } catch {
          matched = null;
        }
      }
      if (!matched) continue;
      const unitPrice = Math.round(matched.price * 1e6) / 1e6;
      const shares = Math.round((Number(row.amount) / unitPrice) * 1e6) / 1e6;
      if (!(shares > 0)) continue;
      try {
        const result = await db.prepare(
          `UPDATE plan_executions SET unit_price=?, shares=?, nav_date=? WHERE id=? AND unit_price IS NULL`,
        ).bind(unitPrice, shares, matched.date, row.id).run();
        if (result.meta?.changes) updated += 1;
      } catch {
        // Ignore single-row failure so remaining rows still process.
      }
    }
  }
  return { updated, checked: rows.length };
}
