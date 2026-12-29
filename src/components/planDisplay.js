import { fundPresets } from '../data/fund-disclosures.js';

export const weekdays = ['一', '二', '三', '四', '五', '六', '日'];

export const fundsByCode = new Map(fundPresets.map(fund => [fund.code, fund]));
export const dateFormat = new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});
export const amountFormat = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 2 });
export const priceFormat = new Intl.NumberFormat('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 4 });
export const sharesFormat = new Intl.NumberFormat('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 4 });
export function formatCompactMoney(value, currency) {
  const sign = value < 0 ? '-' : '';
  const abs = Math.abs(value);
  const sym = currency === 'USD' ? '$' : '¥';
  if (currency === 'CNY' && abs >= 1e8) return `${sign}${sym}${(abs / 1e8).toFixed(2)} 亿`;
  if (currency === 'CNY' && abs >= 1e4) return `${sign}${sym}${(abs / 1e4).toFixed(abs >= 1e6 ? 0 : 1)} 万`;
  return `${sign}${sym}${amountFormat.format(Math.round(abs))}`;
}
export const isUsTicker = symbol => /^[A-Z][A-Z0-9.-]{0,11}$/.test(symbol);
export const isCnFund = symbol => /^\d{6}$/.test(symbol);
export const isQuoteFetchable = symbol => isUsTicker(symbol) || isCnFund(symbol);
export function planDisplayTitle(plan) {
  if (!plan?.portfolio?.legs?.length) return plan?.symbol || '';
  const legs = plan.portfolio.legs.map(leg => `${leg.label || leg.symbol} ${leg.weightPct}%`).join(' · ');
  const cash = plan.portfolio.cashPct > 0 ? ` · 现金 ${plan.portfolio.cashPct}%` : '';
  return `组合定投（${legs}${cash}）`;
}

export function legAllocatedAmount(totalAmount, weightPct) {
  const amt = Number(totalAmount);
  const w = Number(weightPct);
  if (!Number.isFinite(amt) || amt <= 0 || !Number.isFinite(w) || w <= 0) return 0;
  return Math.round(amt * (w / 100) * 100) / 100;
}
export function frequencyLabel(plan) {
  if (plan.frequency === 'daily') return '每个交易日';
  if (plan.frequency === 'weekly') return `每周${weekdays[plan.day - 1]}`;
  return `每月 ${plan.day} 日`;
}
export function nextReminder(nextAt) {
  return Number.isFinite(nextAt) ? dateFormat.format(nextAt) : '暂无安排';
}
