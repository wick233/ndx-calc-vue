import { findMarketInstrument } from './market.js';

const storageKey = 'qd_market_plan';
const draftKey = 'qd_calc_plan_draft';
const calcDraftKey = 'qd_plan_to_calc_draft';
const validSymbol = /^[A-Z0-9.-]{1,15}$/;

export function parsePlanSymbol(raw) {
  if (typeof raw !== 'string') return null;
  const symbol = raw.trim().toUpperCase();
  if (!validSymbol.test(symbol)) return null;
  const known = findMarketInstrument(symbol);
  if (known) return { symbol: known.code, currency: known.currency };
  return { symbol, currency: /^\d{6}$/.test(symbol) ? 'CNY' : 'USD' };
}

export function storePlanSelection(code) {
  const parsed = parsePlanSymbol(code);
  if (!parsed) return;
  try { sessionStorage.setItem(storageKey, parsed.symbol); } catch { /* The URL still carries the selection. */ }
}

export function consumePlanSelection() {
  try {
    const code = sessionStorage.getItem(storageKey);
    sessionStorage.removeItem(storageKey);
    return code;
  } catch {
    return null;
  }
}

export function storePlanDraft(draft) {
  try { sessionStorage.setItem(draftKey, JSON.stringify(draft)); } catch { /* ignore */ }
}

export function consumePlanDraft() {
  try {
    const raw = sessionStorage.getItem(draftKey);
    sessionStorage.removeItem(draftKey);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

export function buildMixPlanDraft(totalAmount, frequency, weights, extras = {}) {
  const amount = Number.isFinite(totalAmount) && totalAmount > 0 ? Math.round(totalAmount * 100) / 100 : 1000;
  const freq = frequency === 'daily' ? 'daily' : frequency === 'weekly' ? 'weekly' : 'monthly';
  const [wNdx = 0.6, wSpx = 0.3, wCash = 0.1] = Array.isArray(weights) ? weights : [0.6, 0.3, 0.1];
  const rawLegs = [
    { symbol: '021000', label: '纳指 100', ratio: wNdx },
    { symbol: '513650', label: '标普 500', ratio: wSpx },
  ];
  const legs = [];
  for (const leg of rawLegs) {
    const weightPct = Math.round(leg.ratio * 1000) / 10;
    if (weightPct > 0) {
      legs.push({
        symbol: leg.symbol,
        weightPct,
        label: leg.label,
      });
    }
  }
  const cashPct = Math.max(0, Math.round(wCash * 1000) / 10);
  const extraFields = {};
  if (Number.isFinite(extras?.lump) && extras.lump > 0) extraFields.lump = Math.round(extras.lump * 100) / 100;
  if (Number.isFinite(extras?.rate) && extras.rate >= -10 && extras.rate <= 30) extraFields.rate = extras.rate;
  if (Number.isInteger(extras?.yrs) && extras.yrs >= 1 && extras.yrs <= 40) extraFields.yrs = extras.yrs;
  if (!legs.length) {
    return {
      mode: 'single',
      symbol: '021000',
      amount,
      currency: 'CNY',
      frequency: freq,
      ...extraFields,
    };
  }
  return {
    mode: 'portfolio',
    symbol: 'PORTFOLIO',
    amount,
    currency: 'CNY',
    frequency: freq,
    ...extraFields,
    portfolio: {
      legs,
      cashPct,
    },
  };
}

export function storeCalcDraft(draft) {
  try { sessionStorage.setItem(calcDraftKey, JSON.stringify(draft)); } catch { /* ignore */ }
}

export function consumeCalcDraft() {
  try {
    const raw = sessionStorage.getItem(calcDraftKey);
    sessionStorage.removeItem(calcDraftKey);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}
