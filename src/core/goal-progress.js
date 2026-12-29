import { compareAssets } from './goal-risk.js';
import { solveRequiredMonthly } from './goal-calc.js';

// Invert B(t) = initial + firstGain * ((1 + rate)^t - 1) / rate.
// Only an increasing baseline gives 'ahead' its usual meaning.
function equivalentMonth({ initial, monthly }, rate, actual, elapsed) {
  const firstGain = initial * rate + monthly;
  if (firstGain <= 0) return { months: null, reason: 'nonGrowing' };
  if (actual < initial) return { months: null, reason: 'before' };
  const units = (actual - initial) / firstGain;
  const month = rate === 0 ? units : Math.log1p(rate * units) / Math.log1p(rate);
  if (!Number.isSafeInteger(Math.round(month))) return { months: null, reason: 'unreachable' };
  return { months: month - elapsed };
}

export function goalProgress(log, targetYears) {
  if (!Number.isInteger(targetYears) || targetYears < 1 || targetYears > 40) return null;
  const rows = compareAssets(log);
  const elapsed = rows.length - 1;
  const latest = rows.at(-1);
  const horizon = targetYears * 12;
  const remaining = horizon - elapsed;
  const rate = (1 + log.annualPct / 100) ** (1 / 12) - 1;
  let target = rows[Math.min(horizon, elapsed)].planned;
  for (let i = 0; i < remaining; i++) target = target * (1 + rate) + log.monthly;
  const required = remaining > 0 ? solveRequiredMonthly(latest.actual, target, rate, remaining) : null;
  if (!Number.isFinite(target) || (remaining > 0 && !Number.isFinite(required))) return null;
  return {
    ...equivalentMonth(log, rate, latest.actual, elapsed),
    remaining, target, required, adjustment: required === null ? null : required - log.monthly,
  };
}
