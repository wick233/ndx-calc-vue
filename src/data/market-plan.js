const storageKey = 'qd_market_plan';
const draftKey = 'qd_calc_plan_draft';

export function storePlanSelection(code) {
  try { sessionStorage.setItem(storageKey, code); } catch { /* The URL still carries the selection. */ }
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
