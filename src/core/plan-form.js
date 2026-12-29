export function planFields({ mode, symbol, amount, currency, frequency, day, time, notifyQuote, dipEnabled, dipThreshold, dipMultiplier, portfolio, portfolioLegs }) {
  const isPortfolio = mode === 'portfolio' || Boolean(portfolio?.legs?.length);
  const out = {
    symbol: isPortfolio ? 'PORTFOLIO' : symbol,
    amount,
    currency,
    frequency,
    day: frequency === 'daily' ? 1 : day,
    time,
  };
  if (isPortfolio) {
    const rawLegs = Array.isArray(portfolio?.legs) ? portfolio.legs : (Array.isArray(portfolioLegs) ? portfolioLegs : []);
    const legs = rawLegs.map(leg => {
      const item = {
        symbol: String(leg.symbol || '').trim().toUpperCase(),
        weightPct: Math.round(Number(leg.weightPct) * 10) / 10,
      };
      if (typeof leg.label === 'string' && leg.label.trim()) item.label = leg.label.trim().slice(0, 24);
      return item;
    });
    const sum = legs.reduce((acc, leg) => acc + (Number.isFinite(leg.weightPct) ? leg.weightPct : 0), 0);
    out.portfolio = {
      legs,
      cashPct: Math.max(0, Math.round((100 - sum) * 10) / 10),
    };
  }
  if (notifyQuote === false) out.notifyQuote = false;
  const threshold = dipEnabled === false ? null : Number(dipThreshold);
  const multiplier = Number(dipMultiplier);
  if (Number.isFinite(threshold) && threshold >= 5) {
    out.dipThreshold = Math.round(threshold * 10) / 10;
    out.dipMultiplier = Number.isFinite(multiplier) && multiplier >= 1.1 ? Math.round(multiplier * 10) / 10 : 2;
  }
  return out;
}

export function validationError(plan, rawAmount, form) {
  if (plan.portfolio) {
    if (!Array.isArray(plan.portfolio.legs) || !plan.portfolio.legs.length || plan.portfolio.legs.length > 6) {
      return '组合需包含 1 至 6 只标的。';
    }
    const seen = new Set();
    let sum = 0;
    for (const leg of plan.portfolio.legs) {
      if (!/^[A-Z0-9.-]{1,15}$/.test(leg.symbol) || leg.symbol === 'PORTFOLIO') {
        return `请输入有效的组合标的代码（如 021000、513650 或 QQQ）。`;
      }
      if (seen.has(leg.symbol)) return `组合内标的代码不能重复：${leg.symbol}`;
      seen.add(leg.symbol);
      if (!Number.isFinite(leg.weightPct) || leg.weightPct <= 0 || leg.weightPct > 100) {
        return `${leg.symbol} 权重需在 0.1% 至 100% 之间。`;
      }
      sum = Math.round((sum + leg.weightPct) * 10) / 10;
    }
    if (sum <= 0 || sum > 100) return '组合股票权重之和需大于 0% 且不超过 100%。';
  } else if (!/^[A-Z0-9.-]{1,15}$/.test(plan.symbol)) {
    return '请输入 1–15 位标的代码，仅支持英文字母、数字、点和连字符。';
  }
  if (!/^(?:\d+(?:\.\d{1,2})?|\.\d{1,2})$/.test(rawAmount) || !(plan.amount > 0 && plan.amount <= 1e8)) {
    return '请输入大于 0 且不超过 100,000,000 的金额，最多两位小数。';
  }
  if (!['USD', 'CNY'].includes(plan.currency)) return '请选择美元或人民币。';
  const max = plan.frequency === 'daily' ? 1 : plan.frequency === 'weekly' ? 7 : plan.frequency === 'monthly' ? 31 : 0;
  if (!Number.isInteger(plan.day) || plan.day < 1 || plan.day > max) return '请选择有效的提醒日期。';
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(plan.time)) return '请选择有效的提醒时间。';
  if (form.dipEnabled) {
    const t = Number(form.dipThreshold);
    const m = Number(form.dipMultiplier);
    if (!Number.isFinite(t) || t < 5 || t > 80) return '回撤加仓阈值需在 5% 至 80% 之间。';
    if (!Number.isFinite(m) || m < 1.1 || m > 5) return '回撤加仓倍数需在 1.1 至 5 倍之间。';
  }
  return '';
}
