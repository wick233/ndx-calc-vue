const storageKey = 'qd_market_plan';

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
