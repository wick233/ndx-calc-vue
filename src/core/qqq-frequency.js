const monthPattern = /^\d{4}-(0[1-9]|1[0-2])$/;

export function shiftMonth(month, offset) {
  const date = new Date(`${month}-01T00:00:00Z`);
  date.setUTCMonth(date.getUTCMonth() + offset);
  return date.toISOString().slice(0, 7);
}

export function qqqCloseHistory(payload, expectedTicker = 'QQQ') {
  if (payload?.ticker !== expectedTicker || payload.interval !== '1d' || !Array.isArray(payload.bars) || !payload.bars.length) {
    throw new Error(`${expectedTicker} 日线格式无效。`);
  }
  let previous = '';
  const prices = payload.bars.map(([date, , close]) => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date <= previous || !Number.isFinite(close) || close <= 0) {
      throw new Error(`${expectedTicker} 日线有缺失或格式错误。`);
    }
    previous = date;
    return [date, close];
  });
  const minMonth = shiftMonth(prices[0][0].slice(0, 7), 1);
  const currentMonth = prices.at(-1)[0].slice(0, 7);
  const maxMonth = shiftMonth(currentMonth, -1);
  if (minMonth > maxMonth) throw new Error(`${expectedTicker} 日线尚未覆盖一个可用的完整月份。`);
  return { prices, minMonth, maxMonth, currentMonth, defaultStart: minMonth };
}

function weekStart(date) {
  const day = new Date(`${date}T00:00:00Z`);
  day.setUTCDate(day.getUTCDate() - (day.getUTCDay() + 6) % 7);
  return day.toISOString().slice(0, 10);
}

export function compareQqqFrequencies(prices, { start, end, budget, allowCurrentMonth = false }) {
  if (!Number.isFinite(budget) || budget < 0.01 || budget > 1_000_000 || Math.abs(budget * 100 - Math.round(budget * 100)) > 1e-6) {
    throw new RangeError('请输入 0.01 至 1,000,000 美元的月预算，最多两位小数。');
  }
  const firstMonth = prices[0][0].slice(0, 7);
  const lastMonth = prices.at(-1)[0].slice(0, 7);
  const invalidEnd = allowCurrentMonth ? end > lastMonth : end >= lastMonth;
  if (!monthPattern.test(start) || !monthPattern.test(end) || start > end ||
      start <= firstMonth || invalidEnd) {
    throw new RangeError('请选择数据覆盖范围内的有效月份，起始月份须早于或等于结束月份。');
  }
  const months = new Map();
  for (const bar of prices) {
    const month = bar[0].slice(0, 7);
    if (month < start || month > end) continue;
    if (!months.has(month)) months.set(month, []);
    months.get(month).push(bar);
  }
  const strategies = ['daily', 'weekly', 'monthly'].map(id => ({ id, count: 0, shares: 0, cash: 0, invested: 0, points: [] }));
  let previousWeek = '';
  for (let month = start; month <= end; month = shiftMonth(month, 1)) {
    const daily = months.get(month);
    if (!daily?.length) throw new RangeError(`${month} 缺少日线数据。`);
    const weekly = daily.filter(([date]) => {
      const week = weekStart(date);
      if (week === previousWeek) return false;
      previousWeek = week;
      return true;
    });
    const weeklyDates = new Set(weekly.map(([date]) => date));
    const monthlyDate = daily[0][0];
    const perBuy = [budget / daily.length, weekly.length ? budget / weekly.length : 0, budget];
    strategies.forEach(s => { s.cash += budget; });
    for (const [date, price] of daily) {
      const time = Date.parse(date);
      const activeBuys = [true, weeklyDates.has(date), date === monthlyDate];
      strategies.forEach((strategy, index) => {
        if (activeBuys[index]) {
          strategy.count += 1;
          strategy.shares += perBuy[index] / price;
          strategy.cash -= perBuy[index];
          strategy.invested += perBuy[index];
        }
        strategy.points.push({ time, value: strategy.shares * price + strategy.cash });
      });
    }
  }
  const contributed = budget * months.size;
  const [endDate, endClose] = months.get(end).at(-1);
  return {
    startDate: months.get(start)[0][0], endDate, endClose, contributed,
    isPartialEnd: end === lastMonth,
    strategies: strategies.map(strategy => {
      const value = strategy.shares * endClose + strategy.cash;
      const gain = value - contributed;
      return { ...strategy, value, gain, returnPct: gain / contributed * 100, averageCost: strategy.invested / strategy.shares };
    }),
  };
}
