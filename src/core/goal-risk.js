import { computeNetAnnualRate, solveRequiredMonthly } from './goal-calc.js';

export function stressScenarios({ goal, currentCapitalCny, monthlyContributionCny, targetCapitalCny }) {
  const horizon = goal.targetYears * 12;
  function simulate(label, { drop = 0, pause = 0, returnDelta = 0, inflation = 0, retirementDrop = 0, lossMonths = 0 } = {}) {
    const { monthlyRate, effectivePct } = computeNetAnnualRate({
      ...goal, expectedAnnualReturnPct: goal.expectedAnnualReturnPct + returnDelta,
      inflationPct: goal.inflationPct + inflation,
    });
    const factor = 1 + monthlyRate;
    const initial = currentCapitalCny * (1 - drop);
    const required = solveRequiredMonthly(initial * factor ** pause, targetCapitalCny, monthlyRate, horizon - pause);
    let balance = initial;
    let assets;
    let firstMonth = initial >= targetCapitalCny ? 0 : null;
    for (let m = 1; m <= 600; m++) {
      balance = balance * factor + (m > pause ? monthlyContributionCny : 0);
      if (firstMonth === null && balance >= targetCapitalCny) firstMonth = m;
      if (m === horizon) assets = balance;
      if (m >= horizon && firstMonth !== null) break;
    }
    // Retire at the specified horizon, not at a potentially transient first hit.
    balance = assets * (1 - retirementDrop);
    const lossFactor = 0.9 ** (1 / 12);
    let shortfallMonth = null;
    for (let m = 1; m <= 360; m++) {
      balance = balance * (m <= lossMonths ? lossFactor : factor) - goal.targetMonthlyIncome;
      if (balance < -1e-6) { shortfallMonth = m; break; }
    }
    return { label, ratePct: effectivePct, assets, firstMonth, required, shortfallMonth };
  }
  return {
    base: simulate('当前假设'),
    optimistic: simulate('乐观：年收益率升 3 个百分点', { returnDelta: 3 }),
    low: simulate('年收益率降 3 个百分点', { returnDelta: -3 }),
    inflation: simulate('通胀升 2 个百分点', { inflation: 2 }),
    pause: simulate('前 6 个月停投', { pause: 6 }),
    crash: simulate('当前资产下跌 30%', { drop: 0.3 }),
    consecutive: simulate('退休后连续亏损：前两年实际净年化 −10%', { lossMonths: 24 }),
    retirement: simulate('退休时下跌 30%', { retirementDrop: 0.3 }),
  };
}
function validDay(day) {
  return typeof day === 'string' && /^20\d{2}-\d{2}-\d{2}$/.test(day) &&
    Number.isFinite(Date.parse(day)) && new Date(day).toISOString().startsWith(day);
}
const positive = n => Number.isFinite(n) && n > 0;

// The baseline never changes on a same-month refresh or a goal configuration edit.
export function recordObservation(log, day, value, monthly, annualPct, source = '') {
  const next = log ?? { start: day, initial: value, monthly, annualPct, observations: [] };
  if (log) compareAssets(log);
  if (!validDay(day) || day < next.observations.at(-1)?.day) throw new Error('记录日期无效');
  const observations = next.observations.filter(row => !row.day.startsWith(day.slice(0, 7)));
  observations.push({ day, value, source });
  const result = { ...next, observations };
  compareAssets(result);
  return result;
}

export function compareAssets({ start, initial, monthly, annualPct, observations }, summary = null, today = null) {
  if (!validDay(start) || !positive(initial) || !Number.isFinite(monthly) || monthly < 0 ||
      !Number.isFinite(annualPct) || annualPct < -8 || annualPct > 30 || !Array.isArray(observations) ||
      !observations[0]?.day?.startsWith(start.slice(0, 7))) throw new Error('计划基线无效');
  const byMonth = new Map();
  let lastMonth = '';
  for (const row of observations) {
    if (!validDay(row.day) || row.day < start || row.day.slice(0, 7) <= lastMonth || !positive(row.value) ||
        typeof row.source !== 'string') throw new Error('资产记录无效');
    lastMonth = row.day.slice(0, 7);
    byMonth.set(lastMonth, row);
  }
  // Only the comparison chart extends through the plan horizon. Snapshot consumers
  // (including progress and backup validation) still end at the last observation.
  const horizon = summary ? summary.goal.targetYears * 12 : 0;
  if (summary && (!validDay(today) || !Number.isInteger(horizon) || horizon < 12 || horizon > 480)) {
    throw new Error('目标日期无效');
  }
  const date = new Date(start.slice(0, 7) + '-01');
  const factor = (1 + annualPct / 100) ** (1 / 12);
  const rows = [];
  let planned = initial;
  while (rows.length <= horizon || date.toISOString().slice(0, 7) <= lastMonth) {
    const month = date.toISOString().slice(0, 7);
    const row = byMonth.get(month);
    rows.push({ month, planned, actual: row?.value ?? null, diff: row ? row.value - planned : null,
      day: row?.day, source: row?.source });
    if (summary) {
      const months = (date.getUTCFullYear() - Number(today.slice(0, 4))) * 12
        + date.getUTCMonth() + 1 - Number(today.slice(5, 7));
      rows.at(-1).target = summary.targetCapitalCny * (1 + summary.goal.inflationPct / 100) ** (months / 12);
    }
    planned = planned * factor + monthly;
    date.setUTCMonth(date.getUTCMonth() + 1);
  }
  return rows;
}