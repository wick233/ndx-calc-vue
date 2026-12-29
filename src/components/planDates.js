export function beijingNowParts(ms = Date.now()) {
  const shifted = new Date(ms + 8 * 3_600_000);
  const pad = n => String(n).padStart(2, '0');
  const year = shifted.getUTCFullYear();
  const month = shifted.getUTCMonth() + 1;
  const day = shifted.getUTCDate();
  return {
    year,
    month,
    day,
    dow: shifted.getUTCDay(),
    hour: shifted.getUTCHours(),
    ymd: `${year}-${pad(month)}-${pad(day)}`,
  };
}

export function todayBeijingYmd() {
  return beijingNowParts().ymd;
}

export function shiftYmd(ymd, days) {
  const [y, m, d] = ymd.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  const pad = n => String(n).padStart(2, '0');
  return `${dt.getUTCFullYear()}-${pad(dt.getUTCMonth() + 1)}-${pad(dt.getUTCDate())}`;
}

export function defaultTradeTiming(ms = Date.now()) {
  return beijingNowParts(ms).hour >= 15 ? 'after15' : 'before15';
}
export function computeExpectedNavDate(timing, baseYmd) {
  const ymd = /^\d{4}-\d{2}-\d{2}$/.test(baseYmd || '') ? baseYmd : todayBeijingYmd();
  const [y, m, d] = ymd.split('-').map(Number);
  let cursor = Date.UTC(y, m - 1, d);
  const dow = new Date(cursor).getUTCDay();
  if (timing === 'after15' && dow >= 1 && dow <= 5) cursor += 86_400_000;
  while (new Date(cursor).getUTCDay() === 0 || new Date(cursor).getUTCDay() === 6) cursor += 86_400_000;
  const out = new Date(cursor);
  const pad = n => String(n).padStart(2, '0');
  return `${out.getUTCFullYear()}-${pad(out.getUTCMonth() + 1)}-${pad(out.getUTCDate())}`;
}
