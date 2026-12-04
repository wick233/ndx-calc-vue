export const PERIODS_PER_YEAR = {
  monthly: 12,
  weekly: 52,
  daily: 252,
};

export function toMonthlyEquivalent(amount, frequency = 'monthly') {
  const n = Number(amount);
  if (!Number.isFinite(n) || n <= 0) return 0;
  const periods = PERIODS_PER_YEAR[frequency] || 12;
  return Math.round(n * (periods / 12) * 100) / 100;
}

export function fromMonthlyEquivalent(monthlyAmount, frequency = 'monthly') {
  const n = Number(monthlyAmount);
  if (!Number.isFinite(n) || n <= 0) return 0;
  const periods = PERIODS_PER_YEAR[frequency] || 12;
  return Math.round(n * (12 / periods) * 100) / 100;
}

export function extractFundDailyLimit(fund) {
  const text = fund?.limit?.text;
  if (typeof text !== 'string') return null;
  const match = text.match(/单日每个基金账户累计\s*(\d+(?:\.\d+)?)\s*元/);
  if (!match) return null;
  const limit = Number(match[1]);
  return Number.isFinite(limit) && limit > 0 ? limit : null;
}

export function resolvePlanFeePct(symbol, fundPresets = [], fallbackFee = 1) {
  const code = String(symbol || '').trim().toUpperCase();
  if (code === 'QQQ') return 0.18;
  const fund = fundPresets.find(item => item.code === code);
  if (fund?.fees) {
    const parsePct = raw => {
      const n = parseFloat(String(raw || '').replace('%', ''));
      return Number.isFinite(n) ? n : 0;
    };
    const total = parsePct(fund.fees.management) + parsePct(fund.fees.custody) + parsePct(fund.fees.sales);
    if (total > 0) return Math.round(total * 100) / 100;
  }
  return Number.isFinite(Number(fallbackFee)) ? Number(fallbackFee) : 1;
}

export function loadCalculatorDefaults(storage = typeof localStorage !== 'undefined' ? localStorage : null) {
  const defaults = { rate: 12, fee: 1, yrs: 10 };
  if (!storage) return defaults;
  try {
    const raw = JSON.parse(storage.getItem('qd_calc_state_v1') || 'null');
    const rate = Number(raw?.f?.rate);
    const fee = Number(raw?.f?.fee);
    const yrs = Math.round(Number(raw?.f?.yrs));
    return {
      rate: Number.isFinite(rate) && rate >= -10 && rate <= 30 ? rate : defaults.rate,
      fee: Number.isFinite(fee) && fee >= 0 && fee <= 3 ? fee : defaults.fee,
      yrs: Number.isFinite(yrs) && yrs >= 1 && yrs <= 40 ? yrs : defaults.yrs,
    };
  } catch {
    return defaults;
  }
}

/**
 * Matches src/calculator.js exact monthly compounding:
 * effective annual net rate -> monthly rate r = (1 + (rate - fee)/100)^(1/12) - 1,
 * deposit added at end of each month.
 */
export function projectPlanCompounding({
  lump = 0,
  monthly = 0,
  annualRatePct = 12,
  feePct = 1,
  years = 10,
}) {
  const init = Math.max(0, Number(lump) || 0);
  const mon = Math.max(0, Number(monthly) || 0);
  const yrs = Math.max(1, Math.min(40, Math.round(Number(years) || 10)));
  const net = ((Number(annualRatePct) || 0) - (Number(feePct) || 0)) / 100;
  const r = net <= -1 ? -1 : Math.pow(1 + net, 1 / 12) - 1;
  let bal = init;
  let prin = init;
  for (let m = 0; m < yrs * 12; m++) {
    bal = Math.max(0, bal * (1 + r) + mon);
    prin += mon;
  }
  const gain = bal - prin;
  return {
    years: yrs,
    netRatePct: Math.round(net * 10000) / 100,
    principal: prin,
    value: bal,
    gain,
    multiple: prin > 0 ? bal / prin : 0,
  };
}

export function mapSymbolToCalcIdx(symbol) {
  const code = String(symbol || '').trim().toUpperCase();
  if (code === 'QQQ') return 'qqq';
  if (['513650', '513500', 'SPY', 'VOO', 'IVV', 'SPX'].includes(code)) return 'spx';
  return 'ndx';
}
