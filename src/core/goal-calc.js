const GOAL_STORAGE_KEY = 'qd_goal_settings_v1';

export const DEFAULT_GOAL = Object.freeze({
  targetMonthlyIncome: 3000,
  swrPct: 4,
  expectedAnnualReturnPct: 10,
  feePct: 0.5,
  inflationPct: 0,
  ndxWeightPct: 60,
  spxWeightPct: 40,
  targetYears: 10,
  manualCapital: 0,
  manualMonthlyContribution: 4000,
  extraCapital: 0,
});

const NDX_SYMBOLS = new Set([
  'QQQ', 'QQQM', 'NDX', 'NDX100', 'TQQQ',
  '021000', '016452', '513100', '159941', '513300', '161130', '270042', '000834', '015299',
]);
const SPX_SYMBOLS = new Set([
  'SPY', 'VOO', 'IVV', 'SPLG', 'SPX', 'SP500',
  '513650', '513500', '050025', '161125', '017028', '017030', '019172', '003718', '007721',
]);

function clampNumber(raw, min, max, fallback) {
  const n = Number(raw);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

export function normalizeGoalConfig(raw = null) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const ndx = Math.round(clampNumber(src.ndxWeightPct, 0, 100, DEFAULT_GOAL.ndxWeightPct));
  const rawSpx = Math.round(clampNumber(src.spxWeightPct, 0, 100, DEFAULT_GOAL.spxWeightPct));
  const spx = ndx + rawSpx > 100 ? Math.max(0, 100 - ndx) : rawSpx;
  return {
    targetMonthlyIncome: Math.round(clampNumber(src.targetMonthlyIncome, 100, 1_000_000, DEFAULT_GOAL.targetMonthlyIncome)),
    swrPct: Math.round(clampNumber(src.swrPct, 1, 12, DEFAULT_GOAL.swrPct) * 100) / 100,
    expectedAnnualReturnPct: Math.round(clampNumber(src.expectedAnnualReturnPct, -5, 30, DEFAULT_GOAL.expectedAnnualReturnPct) * 100) / 100,
    feePct: Math.round(clampNumber(src.feePct, 0, 3, DEFAULT_GOAL.feePct) * 100) / 100,
    inflationPct: Math.round(clampNumber(src.inflationPct, 0, 10, DEFAULT_GOAL.inflationPct) * 100) / 100,
    ndxWeightPct: ndx,
    spxWeightPct: spx,
    targetYears: Math.round(clampNumber(src.targetYears, 1, 40, DEFAULT_GOAL.targetYears)),
    manualCapital: Math.round(clampNumber(src.manualCapital, 0, 1e9, DEFAULT_GOAL.manualCapital) * 100) / 100,
    manualMonthlyContribution: Math.round(clampNumber(src.manualMonthlyContribution, 0, 1e7, DEFAULT_GOAL.manualMonthlyContribution) * 100) / 100,
    extraCapital: Math.round(clampNumber(src.extraCapital, 0, 1e9, DEFAULT_GOAL.extraCapital) * 100) / 100,
  };
}

export function loadLocalGoal(storage = typeof localStorage !== 'undefined' ? localStorage : null) {
  if (!storage) return { ...DEFAULT_GOAL };
  try {
    const raw = storage.getItem(GOAL_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_GOAL };
    return normalizeGoalConfig(JSON.parse(raw));
  } catch {
    return { ...DEFAULT_GOAL };
  }
}

export function saveLocalGoal(goal, storage = typeof localStorage !== 'undefined' ? localStorage : null) {
  if (!storage) return;
  try {
    storage.setItem(GOAL_STORAGE_KEY, JSON.stringify(normalizeGoalConfig(goal)));
  } catch { /* ignore quota or private mode errors */ }
}

export function classifyIndexBucket(symbol, name = '') {
  const code = String(symbol || '').trim().toUpperCase();
  if (NDX_SYMBOLS.has(code)) return 'ndx';
  if (SPX_SYMBOLS.has(code)) return 'spx';
  const label = String(name || '');
  if (/纳斯达克|纳指|NDX|NASDAQ/i.test(label)) return 'ndx';
  if (/标普|SP500|S&P/i.test(label)) return 'spx';
  return 'other';
}

export function computeNetAnnualRate(goal) {
  const nominalNet = ((Number(goal?.expectedAnnualReturnPct) || 0) - (Number(goal?.feePct) || 0)) / 100;
  const inflation = Math.max(0, Number(goal?.inflationPct) || 0) / 100;
  const effective = inflation > 0 ? (1 + nominalNet) / (1 + inflation) - 1 : nominalNet;
  return {
    nominalNet,
    effective,
    effectivePct: Math.round(effective * 10000) / 100,
    monthlyRate: effective <= -1 ? -1 : Math.pow(1 + effective, 1 / 12) - 1,
  };
}

export function solveRequiredMonthly(currentCapital, targetCapital, monthlyRate, months) {
  const init = Math.max(0, Number(currentCapital) || 0);
  const target = Math.max(0, Number(targetCapital) || 0);
  const n = Math.max(1, Math.round(Number(months) || 12));
  if (target <= 0) return 0;
  const futureInit = monthlyRate === 0 ? init : init * Math.pow(1 + monthlyRate, n);
  if (futureInit >= target) return 0;
  const deficit = target - futureInit;
  if (Math.abs(monthlyRate) < 1e-9) return deficit / n;
  const factor = (Math.pow(1 + monthlyRate, n) - 1) / monthlyRate;
  return factor > 0 ? Math.max(0, deficit / factor) : deficit / n;
}

export function computeGoalSummary({
  goal: rawGoal,
  currentCapitalCny = 0,
  monthlyContributionCny = 0,
  nowMs = Date.now(),
  maxYears = 50,
  horizonMonths = null,
}) {
  const goal = normalizeGoalConfig(rawGoal);
  const capital = Math.max(0, Number(currentCapitalCny) || 0);
  const monthly = Math.max(0, Number(monthlyContributionCny) || 0);
  const swr = goal.swrPct / 100;
  const targetAnnualIncome = goal.targetMonthlyIncome * 12;
  const targetCapitalCny = swr > 0 ? targetAnnualIncome / swr : 0;
  const sustainableMonthlyIncome = (capital * swr) / 12;
  const monthlyIncomeGap = Math.max(0, goal.targetMonthlyIncome - sustainableMonthlyIncome);
  const capitalGap = Math.max(0, targetCapitalCny - capital);
  const rawProgressPct = targetCapitalCny > 0 ? (capital / targetCapitalCny) * 100 : 0;
  const progressPct = Math.min(100, Math.max(0, rawProgressPct));
  const reached = targetCapitalCny > 0 && capital >= targetCapitalCny;

  const { effectivePct, monthlyRate } = computeNetAnnualRate(goal);
  const maxMonths = Math.max(12, Math.round(maxYears * 12));

  let monthsToGoal = reached ? 0 : null;
  let bal = capital;
  let prin = capital;
  if (!reached && (monthly > 0 || (capital > 0 && monthlyRate > 0))) {
    for (let m = 1; m <= maxMonths; m++) {
      bal = Math.max(0, bal * (1 + monthlyRate) + monthly);
      prin += monthly;
      if (bal >= targetCapitalCny) {
        monthsToGoal = m;
        break;
      }
    }
  }

  const requiredMonthlyForTargetYears = solveRequiredMonthly(
    capital,
    targetCapitalCny,
    monthlyRate,
    goal.targetYears * 12,
  );
  const monthlyContributionGap = Math.max(0, requiredMonthlyForTargetYears - monthly);

  // Build projection points from month 0 to a sensible chart horizon (at least targetYears, up to 35y).
  const defaultChartMonths = monthsToGoal != null
    ? Math.min(420, Math.max(goal.targetYears * 12, Math.ceil((monthsToGoal + 12) / 12) * 12))
    : Math.min(360, Math.max(goal.targetYears * 12, 120));
  const chartMonths = Number.isFinite(horizonMonths) && horizonMonths > 0
    ? Math.min(420, Math.max(12, Math.round(horizonMonths)))
    : defaultChartMonths;
  const baseDate = new Date(nowMs);
  const projectionPoints = [];
  let projBal = capital;
  let projPrin = capital;
  const step = chartMonths > 180 ? 3 : 1;
  for (let m = 0; m <= chartMonths; m++) {
    if (m > 0) {
      projBal = Math.max(0, projBal * (1 + monthlyRate) + monthly);
      projPrin += monthly;
    }
    if (m === 0 || m === chartMonths || m % step === 0) {
      const dt = new Date(baseDate.getFullYear(), baseDate.getMonth() + m, 1);
      const label = `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}`;
      projectionPoints.push({
        monthOffset: m,
        label,
        time: dt.getTime(),
        value: Math.round(projBal),
        principal: Math.round(projPrin),
        target: Math.round(targetCapitalCny),
      });
    }
  }

  const estimatedGoalDate = monthsToGoal != null
    ? new Date(baseDate.getFullYear(), baseDate.getMonth() + monthsToGoal, 1)
    : null;
  const estimatedGoalYm = estimatedGoalDate
    ? `${estimatedGoalDate.getFullYear()}-${String(estimatedGoalDate.getMonth() + 1).padStart(2, '0')}`
    : null;

  return {
    goal,
    currentCapitalCny: capital,
    monthlyContributionCny: monthly,
    targetAnnualIncome,
    targetCapitalCny,
    sustainableMonthlyIncome,
    monthlyIncomeGap,
    capitalGap,
    rawProgressPct,
    progressPct,
    reached,
    effectiveNetRatePct: effectivePct,
    monthsToGoal,
    estimatedGoalYm,
    requiredMonthlyForTargetYears,
    monthlyContributionGap,
    chartMonths,
    projectionPoints,
  };
}

export function computeAllocationBreakdown({ holdings = [], fxRate = 7.2, goal = DEFAULT_GOAL, fundNameByCode = new Map() }) {
  const rate = Number.isFinite(fxRate) && fxRate > 0 ? fxRate : 7.2;
  const buckets = { ndx: 0, spx: 0, other: 0 };
  let totalCny = 0;
  for (const item of holdings) {
    const val = Number(item?.marketValue);
    if (!Number.isFinite(val) || val <= 0) continue;
    const valCny = item.currency === 'USD' ? val * rate : val;
    const bucket = classifyIndexBucket(item.symbol, fundNameByCode.get(item.symbol) || item.name || '');
    buckets[bucket] += valCny;
    totalCny += valCny;
  }
  const actualNdxPct = totalCny > 0 ? (buckets.ndx / totalCny) * 100 : 0;
  const actualSpxPct = totalCny > 0 ? (buckets.spx / totalCny) * 100 : 0;
  const actualOtherPct = totalCny > 0 ? (buckets.other / totalCny) * 100 : 0;
  const targetNdxPct = Number(goal?.ndxWeightPct) || 0;
  const targetSpxPct = Number(goal?.spxWeightPct) || 0;
  const targetOtherPct = Math.max(0, 100 - targetNdxPct - targetSpxPct);

  const ndxDiffPct = actualNdxPct - targetNdxPct;
  const spxDiffPct = actualSpxPct - targetSpxPct;
  let rebalanceHint = '';
  if (totalCny > 0) {
    if (ndxDiffPct <= -3 && spxDiffPct >= 3) rebalanceHint = '纳指 100 当前低配，下次定投可优先补充纳指 100。';
    else if (spxDiffPct <= -3 && ndxDiffPct >= 3) rebalanceHint = '标普 500 当前低配，下次定投可优先补充标普 500。';
    else if (ndxDiffPct <= -5) rebalanceHint = '纳指 100 低于目标配比，可适度提高纳指 100 投入比例。';
    else if (spxDiffPct <= -5) rebalanceHint = '标普 500 低于目标配比，可适度提高标普 500 投入比例。';
    else rebalanceHint = '当前实盘配比与目标接近，按计划定投即可。';
  }

  return {
    totalCny,
    buckets,
    actualNdxPct,
    actualSpxPct,
    actualOtherPct,
    targetNdxPct,
    targetSpxPct,
    targetOtherPct,
    ndxDiffPct,
    spxDiffPct,
    rebalanceHint,
  };
}

function monthKeyFromMs(ts) {
  const dt = new Date(ts);
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}`;
}

/**
 * Estimates monthly P&L from chronological executions (marking each month-end using the
 * latest recorded unit price up to that month, and the current month using live market value).
 */
export function computeMonthlyPnlStats({
  executions = [],
  plans = [],
  totalMarketValueCny = 0,
  totalPnlCny = 0,
  fxRate = 7.2,
  nowMs = Date.now(),
  maxMonths = 12,
}) {
  const rate = Number.isFinite(fxRate) && fxRate > 0 ? fxRate : 7.2;
  const toCny = (val, currency) => (currency === 'USD' ? val * rate : val);
  const currencyByPlan = new Map(plans.map(p => [p.id, p.currency || 'CNY']));

  const priced = executions
    .filter(row => Number.isFinite(row?.executedAt) && Number(row?.unitPrice) > 0 && Number(row?.shares) > 0)
    .sort((a, b) => a.executedAt - b.executedAt);

  if (!priced.length) {
    return {
      months: [],
      currentMonthPnlCny: null,
      avgMonthlyPnlCny: null,
      monthsHeld: 0,
    };
  }

  const currentYm = monthKeyFromMs(nowMs);
  const firstYm = monthKeyFromMs(priced[0].executedAt);
  const byMonth = new Map();
  for (const row of priced) {
    const ym = monthKeyFromMs(row.executedAt);
    if (!byMonth.has(ym)) byMonth.set(ym, []);
    byMonth.get(ym).push(row);
  }

  // Generate consecutive calendar months from firstYm to currentYm.
  const [startY, startM] = firstYm.split('-').map(Number);
  const [endY, endM] = currentYm.split('-').map(Number);
  const allMonths = [];
  for (let y = startY, m = startM; y < endY || (y === endY && m <= endM);) {
    allMonths.push(`${y}-${String(m).padStart(2, '0')}`);
    m += 1;
    if (m > 12) {
      m = 1;
      y += 1;
    }
  }

  const sharesByKey = new Map();
  const lastPriceByKey = new Map();
  const currencyByKey = new Map();
  let prevEndValueCny = 0;
  const monthlyRows = [];

  for (const ym of allMonths) {
    const rows = byMonth.get(ym) || [];
    let netInflowCny = 0;
    for (const row of rows) {
      const currency = row.currency || currencyByPlan.get(row.planId) || 'CNY';
      const assetKey = `${row.planId}:${row.symbol}`;
      currencyByKey.set(assetKey, currency);
      const isSell = row.side === 'sell';
      const amtCny = toCny(Number(row.amount) || 0, currency);
      netInflowCny += isSell ? -amtCny : amtCny;
      const prevShares = sharesByKey.get(assetKey) || 0;
      const nextShares = isSell ? Math.max(0, prevShares - Number(row.shares)) : prevShares + Number(row.shares);
      sharesByKey.set(assetKey, nextShares);
      lastPriceByKey.set(assetKey, Number(row.unitPrice));
    }

    let endValueCny = 0;
    if (ym === currentYm && totalMarketValueCny > 0) {
      endValueCny = totalMarketValueCny;
    } else {
      for (const [key, sh] of sharesByKey.entries()) {
        const px = lastPriceByKey.get(key);
        if (sh > 0 && px > 0) endValueCny += toCny(sh * px, currencyByKey.get(key) || 'CNY');
      }
    }

    const pnlCny = endValueCny - prevEndValueCny - netInflowCny;
    monthlyRows.push({
      month: ym,
      netInflowCny,
      endValueCny,
      pnlCny,
      isCurrent: ym === currentYm,
    });
    prevEndValueCny = endValueCny;
  }

  const monthsHeld = allMonths.length;
  const currentMonthPnlCny = monthlyRows.at(-1)?.pnlCny ?? null;
  const avgMonthlyPnlCny = Number.isFinite(totalPnlCny) && monthsHeld > 0
    ? totalPnlCny / monthsHeld
    : null;

  return {
    months: monthlyRows.slice(-Math.max(1, maxMonths)),
    currentMonthPnlCny,
    avgMonthlyPnlCny,
    monthsHeld,
  };
}
