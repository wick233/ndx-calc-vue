// Dates below describe the observation, not the date the page fetched it.
export function fxObservation(data) {
  const closes = Array.isArray(data?.closes) ? data.closes : [];
  for (let i = closes.length - 1; i >= 0; i--) {
    const rate = closes[i];
    if (!(Number.isFinite(rate) && rate > 1 && rate < 20)) continue;
    let date = '';
    if (/^\d{4}-(0[1-9]|1[0-2])$/.test(data.end)) {
      const month = new Date(data.end + '-01T00:00:00Z');
      month.setUTCMonth(month.getUTCMonth() - (closes.length - 1 - i));
      date = month.toISOString().slice(0,7);
    }
    return { rate, date, kind: 'snapshot', label: `${date || '日期未知'} 月末快照 · ${data.source || '本地数据'}` };
  }
  return { rate: 7.2, date: '', kind: 'estimate', label: '固定估算值，非市场报价' };
}

// The Top100 history route uses Yahoo chart bars; fund NAV uses Eastmoney FSRQ.
export function quoteObservation(quote) {
  if (!quote) return '报价不可用，未计入估值';
  const provider = { eastmoney: '东方财富 · 净值日', top100: 'Yahoo Finance · 日线日期' }[quote.source];
  return `${provider || '来源未知 · 观察日'} ${quote.date || '未知'}`;
}

async function requestJson(path) {
  const response = await fetch(path, { cache: 'no-store', signal: AbortSignal.timeout(15000) });
  if (!response.ok) throw new Error(`行情请求失败 (${response.status})`);
  return response.json();
}
export function stockHistory(symbol, range, interval) {
  return requestJson(`/api/top100/stock/${encodeURIComponent(symbol)}?range=${encodeURIComponent(range)}&interval=${encodeURIComponent(interval)}`);
}
export async function latestQuote(symbol, domestic) {
  if (domestic) {
    const row = await requestJson(`/api/plans/fund-nav/${encodeURIComponent(symbol)}`);
    const price = Number(row.price);
    if (!(Number.isFinite(price) && price > 0)) return null;
    return { price, date: row.date || '', source: 'eastmoney', changePct: row.changePct != null && Number.isFinite(+row.changePct) ? +row.changePct : null };
  }
  const { bars } = await stockHistory(symbol, '1wk', '1d');
  const valid = (bars || []).filter(b => Number.isFinite(Number(b?.[2])) && Number(b[2]) > 0);
  const last = valid.at(-1);
  return last ? { price: +last[2], prevClose: valid.length > 1 ? +valid.at(-2)[2] : null, date: last[0], source:'top100' } : null;
}
