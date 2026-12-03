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

export function resolveFundNavDate(ms = Date.now(), timing = 'auto') {
  const bj = beijingDateParts(ms);
  const effectiveTiming = timing === 'before15' || timing === 'after15'
    ? timing
    : (bj.hour >= 15 ? 'after15' : 'before15');
  let cursor = Date.UTC(bj.year, bj.month - 1, bj.day);
  const dow = new Date(cursor).getUTCDay();
  if (effectiveTiming === 'after15' && dow >= 1 && dow <= 5) {
    cursor += DAY;
  }
  while (new Date(cursor).getUTCDay() === 0 || new Date(cursor).getUTCDay() === 6) {
    cursor += DAY;
  }
  const out = new Date(cursor);
  const pad = n => String(n).padStart(2, '0');
  return `${out.getUTCFullYear()}-${pad(out.getUTCMonth() + 1)}-${pad(out.getUTCDate())}`;
}

export async function fetchEastmoneyNavList(code, fetcher = fetch, pageSize = 30) {
  if (!isCnFundCode(code)) return [];
  const response = await fetcher(
    `https://api.fund.eastmoney.com/f10/lsjz?fundCode=${code}&pageIndex=1&pageSize=${pageSize}`,
    {
      headers: {
        Referer: 'https://fundf10.eastmoney.com/',
        'User-Agent': 'Mozilla/5.0',
      },
      signal: AbortSignal.timeout(6000),
    },
  );
  if (!response.ok) return [];
  const payload = await response.json();
  const rawList = Array.isArray(payload?.Data?.LSJZList) ? payload.Data.LSJZList : [];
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
  items.sort((a, b) => a.date.localeCompare(b.date));
  return items;
}

export function findNavForDate(list, targetDate = '') {
  if (!Array.isArray(list) || !list.length) return { matched: null, latest: null };
  const latest = list[list.length - 1];
  if (!targetDate) return { matched: latest, latest };
  const matched = list.find(item => item.date >= targetDate) || null;
  return { matched, latest };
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
      const { matched } = findNavForDate(list, row.nav_date);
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
