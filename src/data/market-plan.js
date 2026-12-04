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
