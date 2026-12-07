const DAY = 86_400_000;
const BEIJING_OFFSET = 8 * 3_600_000;
const weekday = day => new Date(day).getUTCDay();
const date = (year, month, day) => Date.UTC(year, month - 1, day);

export function normalizePlan(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('计划格式无效');
  const symbol = typeof input.symbol === 'string' ? input.symbol.trim().toUpperCase() : '';
  const { amount, currency, frequency, day, time, active = true, dipThreshold, dipMultiplier, notifyQuote } = input;
  if (!/^[A-Z0-9.-]{1,15}$/.test(symbol)) throw new Error('请输入有效的美股代码');
  if (!Number.isFinite(amount) || amount < 0.01 || amount > 1e8 || Number(amount.toFixed(2)) !== amount) throw new Error('金额无效，最多两位小数');
  if (currency !== 'USD' && currency !== 'CNY') throw new Error('币种无效');
  if (frequency !== 'daily' && frequency !== 'weekly' && frequency !== 'monthly') throw new Error('频率无效');
  const normalizedDay = frequency === 'daily' && day == null ? 1 : day;
  const maxDay = frequency === 'daily' ? 1 : frequency === 'weekly' ? 7 : 31;
  if (!Number.isInteger(normalizedDay) || normalizedDay < 1 || normalizedDay > maxDay) throw new Error('提醒日期无效');
  if (typeof time !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) throw new Error('提醒时间无效');
  if (typeof active !== 'boolean') throw new Error('计划状态无效');
  if (notifyQuote !== undefined && typeof notifyQuote !== 'boolean') throw new Error('行情推送设置无效');
  const plan = { symbol, amount, currency, frequency, day: normalizedDay, time, active };
  if (notifyQuote === false) plan.notifyQuote = false;
  if (dipThreshold !== undefined && dipThreshold !== null && dipThreshold !== '') {
    const t = Number(dipThreshold);
    const m = dipMultiplier === undefined || dipMultiplier === null || dipMultiplier === '' ? 2 : Number(dipMultiplier);
    if (!Number.isFinite(t) || t < 5 || t > 80) throw new Error('回撤加仓阈值需在 5% 至 80% 之间');
    if (!Number.isFinite(m) || m < 1.1 || m > 5) throw new Error('回撤加仓倍数需在 1.1 至 5 倍之间');
    plan.dipThreshold = Math.round(t * 10) / 10;
    plan.dipMultiplier = Math.round(m * 10) / 10;
  }
  return plan;
}

function observed(day, skipSaturday = false) {
  if (weekday(day) === 0) return day + DAY;
  if (weekday(day) === 6 && !skipSaturday) return day - DAY;
  return day;
}

function nthWeekday(year, month, target, nth) {
  const first = date(year, month, 1);
  return first + ((target - weekday(first) + 7) % 7 + (nth - 1) * 7) * DAY;
}

function goodFriday(year) {
  // Gregorian computus: determine Easter Sunday, then subtract two days.
  const a = year % 19;
  const century = Math.floor(year / 100);
  const remainder = year % 100;
  const leapCentury = Math.floor(century / 4);
  const correction = Math.floor((century + 8) / 25);
  const h = (19 * a + century - leapCentury - Math.floor((century - correction + 1) / 3) + 15) % 30;
  const l = (32 + 2 * (century % 4) + 2 * Math.floor(remainder / 4) - h - remainder % 4) % 7;
  const base = h + l - 7 * Math.floor((a + 11 * h + 22 * l) / 451) + 114;
  return date(year, Math.floor(base / 31), base % 31 + 1) - 2 * DAY;
}

function isMarketDay(day) {
  const dow = weekday(day);
  if (dow === 0 || dow === 6) return false;
  const year = new Date(day).getUTCFullYear();
  const mayEnd = date(year, 5, 31);
  return ![
    observed(date(year, 1, 1), true), nthWeekday(year, 1, 1, 3), nthWeekday(year, 2, 1, 3),
    goodFriday(year), mayEnd - ((weekday(mayEnd) + 6) % 7) * DAY,
    observed(date(year, 6, 19)), observed(date(year, 7, 4)), nthWeekday(year, 9, 1, 1),
    nthWeekday(year, 11, 4, 4), observed(date(year, 12, 25)),
  ].includes(day);
}

export function nextReminder(plan, afterMs) {
  if (!plan.active) return null;
  const [hours, minutes] = plan.time.split(':').map(Number);
  const timeOffset = (hours * 60 + minutes) * 60_000 - BEIJING_OFFSET;
  const today = Math.floor((afterMs + BEIJING_OFFSET) / DAY) * DAY;
  const roll = day => {
    while (!isMarketDay(day)) day += DAY;
    return day + timeOffset;
  };
  if (plan.frequency === 'daily') {
    let day = today;
    while (roll(day) <= afterMs) day += DAY;
    return roll(day);
  }
  if (plan.frequency === 'weekly') {
    // Start one cycle back so a holiday-shifted reminder in the new week is considered.
    const monday = today - ((weekday(today) + 6) % 7) * DAY;
    let day = monday + (plan.day - 1 - 7) * DAY;
    while (roll(day) <= afterMs) day += 7 * DAY;
    return roll(day);
  }
  const todayDate = new Date(today);
  const year = todayDate.getUTCFullYear();
  for (let month = todayDate.getUTCMonth(); ; month++) {
    const monthEnd = new Date(date(year, month + 1, 0)).getUTCDate();
    const next = roll(date(year, month, Math.min(plan.day, monthEnd)));
    if (next > afterMs) return next;
  }
}
