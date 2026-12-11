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

export function buildMixPlanDraft(totalAmount, frequency, weights) {
  const amount = Number.isFinite(totalAmount) && totalAmount > 0 ? Math.round(totalAmount * 100) / 100 : 1000;
  const freq = frequency === 'daily' ? 'daily' : frequency === 'weekly' ? 'weekly' : 'monthly';
  const [wNdx = 0.6, wSpx = 0.3, wCash = 0.1] = Array.isArray(weights) ? weights : [0.6, 0.3, 0.1];
  const legs = [
    { key: 'ndx', label: '纳指 100', symbol: '021000', ratio: wNdx },
    { key: 'spx', label: '标普 500', symbol: '513650', ratio: wSpx },
  ];
  const items = [];
  for (const leg of legs) {
    const legAmount = Math.round(amount * leg.ratio * 100) / 100;
    if (leg.ratio > 0 && legAmount > 0) {
      items.push({
        key: leg.key,
        label: leg.label,
        symbol: leg.symbol,
        weightPct: Math.round(leg.ratio * 1000) / 10,
        amount: legAmount,
        currency: 'CNY',
      });
    }
  }
  const cashWeightPct = Math.max(0, Math.round(wCash * 1000) / 10);
  const cashAmount = Math.max(0, Math.round(amount * wCash * 100) / 100);
  const primary = items[0] || { symbol: '021000', amount, currency: 'CNY' };
  return {
    symbol: primary.symbol,
    amount: primary.amount,
    currency: primary.currency,
    frequency: freq,
    mixBreakdown: {
      totalAmount: amount,
      frequency: freq,
      items,
      cashWeightPct,
      cashAmount,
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
