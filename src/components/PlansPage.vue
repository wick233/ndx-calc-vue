<script setup>
import { computed, nextTick, onMounted, ref } from 'vue';
import FundDisclosure from './FundDisclosure.vue';
import QuoteChart from './QuoteChart.vue';
import {
  extractFundDailyLimit,
  fromMonthlyEquivalent,
  loadCalculatorDefaults,
  mapSymbolToCalcIdx,
  projectPlanCompounding,
  resolvePlanFeePct,
  toMonthlyEquivalent,
} from '../core/plan-projection.js';
import { computePortfolioDashboard, latestUsdCnyRate, parseCheckinsCsv } from '../core/portfolio-stats.js';
import { useTheme } from '../core/theme.js';
import { fundPresets } from '../data/fund-disclosures.js';
import { consumePlanDraft, consumePlanSelection, parsePlanSymbol, storeCalcDraft, storePlanSelection } from '../data/market-plan.js';

const { toggleLabel, toggleTheme } = useTheme();
const endpoint = '/api/plans';
const loginPath = `${endpoint}/login`;
const weekdays = ['一', '二', '三', '四', '五', '六', '日'];
const periodsPerYear = { monthly: 12, weekly: 52, daily: 252 };
const fundsByCode = new Map(fundPresets.map(fund => [fund.code, fund]));
const dateFormat = new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});
const amountFormat = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 2 });
const priceFormat = new Intl.NumberFormat('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 4 });
const sharesFormat = new Intl.NumberFormat('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 4 });

const plans = ref(null);
const executions = ref([]);
const executionSummary = ref(null);
const executionCashflows = ref(null);
const hasMoreExecutions = ref(false);
const visibleLimit = ref(20);
const checkinFilter = ref('all');
const quotesBySymbol = ref({});
const fetchingPrice = ref(false);
const exportingCsv = ref(false);
const barkConfigured = ref(false);
const webhookConfigured = ref(false);
const loading = ref(true);
const pending = ref(false);
const error = ref('');
const status = ref('');
const feedbackArea = ref('form');
const loginUrl = ref('');
const editing = ref(null);
const checkinPlanId = ref(null);
const checkinSide = ref('buy');
const checkinSymbol = ref('');
const checkinPortfolioAll = ref(false);
const checkinAmount = ref('');
const checkinDate = ref('');
const checkinPrice = ref('');
const checkinTiming = ref('before15');
const checkinNote = ref('');
const checkinFetchedQuote = ref(null);
const editingExecId = ref(null);
const editingExecPrice = ref('');
const syncingPendingNav = ref(false);
const showCsvImport = ref(false);
const csvImportText = ref('');
const importingCsv = ref(false);
const symbolField = ref(null);
const deleteDialog = ref(null);
const deleting = ref(null);
const listHeading = ref(null);
const defaultPortfolioLegs = () => [
  { symbol: '021000', weightPct: '60', label: '纳指 100' },
  { symbol: '513650', weightPct: '30', label: '标普 500' },
];
const newPlan = () => ({
  mode: 'single',
  symbol: '',
  amount: '',
  currency: 'USD',
  frequency: 'monthly',
  day: 1,
  time: '09:00',
  notifyQuote: true,
  dipEnabled: false,
  dipThreshold: '15',
  dipMultiplier: '2',
  portfolioLegs: defaultPortfolioLegs(),
});
const form = ref(newPlan());
const previousFrequency = ref('monthly');
const monthlyBudgetInput = ref('');
const initialPrincipalInput = ref('');
const pendingInitialCheckin = ref(null);
const initialCheckinTiming = ref(defaultTradeTiming());
const initialCheckinPrice = ref('');
const calcDefaults = loadCalculatorDefaults();
const previewRate = ref(String(calcDefaults.rate));
const previewHorizonYears = [5, 10, 15, 20];
const previewYears = ref(10);
const includeCurrentHolding = ref(true);

const parsedInitialPrincipal = computed(() => {
  const n = Number(String(initialPrincipalInput.value ?? '').trim());
  return Number.isFinite(n) && n > 0 ? Math.round(n * 100) / 100 : 0;
});

const isPortfolioForm = computed(() => form.value.mode === 'portfolio');
const portfolioWeightSum = computed(() => {
  const sum = form.value.portfolioLegs.reduce((acc, leg) => {
    const w = Number(leg.weightPct);
    return acc + (Number.isFinite(w) && w > 0 ? w : 0);
  }, 0);
  return Math.round(sum * 10) / 10;
});
const portfolioCashPct = computed(() => Math.max(0, Math.round((100 - portfolioWeightSum.value) * 10) / 10));
const selectedFund = computed(() => (isPortfolioForm.value ? null : fundsByCode.get(form.value.symbol.trim())));
const anyNotifyConfigured = computed(() => barkConfigured.value || webhookConfigured.value);

function syncMonthlyBudgetFromAmount() {
  const amt = Number(String(form.value.amount ?? '').trim());
  if (!Number.isFinite(amt) || amt <= 0) {
    monthlyBudgetInput.value = '';
    return;
  }
  monthlyBudgetInput.value = String(toMonthlyEquivalent(amt, form.value.frequency));
}

function onAmountInput() {
  syncMonthlyBudgetFromAmount();
}

function onMonthlyBudgetInput(event) {
  const raw = String(event?.target?.value ?? monthlyBudgetInput.value ?? '').trim();
  monthlyBudgetInput.value = raw;
  const monthly = Number(raw);
  if (!Number.isFinite(monthly) || monthly <= 0) {
    form.value.amount = '';
    return;
  }
  const perPeriod = fromMonthlyEquivalent(monthly, form.value.frequency);
  form.value.amount = perPeriod > 0 ? String(perPeriod) : '';
}

function formatCompactMoney(value, currency) {
  const sign = value < 0 ? '-' : '';
  const abs = Math.abs(value);
  const sym = currency === 'USD' ? '$' : '¥';
  if (currency === 'CNY' && abs >= 1e8) return `${sign}${sym}${(abs / 1e8).toFixed(2)} 亿`;
  if (currency === 'CNY' && abs >= 1e4) return `${sign}${sym}${(abs / 1e4).toFixed(abs >= 1e6 ? 0 : 1)} 万`;
  return `${sign}${sym}${amountFormat.format(Math.round(abs))}`;
}
const isUsTicker = symbol => /^[A-Z][A-Z0-9.-]{0,11}$/.test(symbol);
const isCnFund = symbol => /^\d{6}$/.test(symbol);
const isQuoteFetchable = symbol => isUsTicker(symbol) || isCnFund(symbol);
const pendingNavCount = computed(() => executions.value.filter(row => !row.unitPrice && row.navDate).length);

function beijingNowParts(ms = Date.now()) {
  const shifted = new Date(ms + 8 * 3_600_000);
  const pad = n => String(n).padStart(2, '0');
  const year = shifted.getUTCFullYear();
  const month = shifted.getUTCMonth() + 1;
  const day = shifted.getUTCDate();
  return {
    year,
    month,
    day,
    dow: shifted.getUTCDay(),
    hour: shifted.getUTCHours(),
    ymd: `${year}-${pad(month)}-${pad(day)}`,
  };
}

function todayBeijingYmd() {
  return beijingNowParts().ymd;
}

function shiftYmd(ymd, days) {
  const [y, m, d] = ymd.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  const pad = n => String(n).padStart(2, '0');
  return `${dt.getUTCFullYear()}-${pad(dt.getUTCMonth() + 1)}-${pad(dt.getUTCDate())}`;
}

function defaultTradeTiming(ms = Date.now()) {
  return beijingNowParts(ms).hour >= 15 ? 'after15' : 'before15';
}

const isHistoricalCheckin = computed(() => Boolean(checkinDate.value && checkinDate.value < todayBeijingYmd()));

function computeExpectedNavDate(timing, baseYmd = checkinDate.value) {
  const ymd = /^\d{4}-\d{2}-\d{2}$/.test(baseYmd || '') ? baseYmd : todayBeijingYmd();
  const [y, m, d] = ymd.split('-').map(Number);
  let cursor = Date.UTC(y, m - 1, d);
  const dow = new Date(cursor).getUTCDay();
  if (timing === 'after15' && dow >= 1 && dow <= 5) cursor += 86_400_000;
  while (new Date(cursor).getUTCDay() === 0 || new Date(cursor).getUTCDay() === 6) cursor += 86_400_000;
  const out = new Date(cursor);
  const pad = n => String(n).padStart(2, '0');
  return `${out.getUTCFullYear()}-${pad(out.getUTCMonth() + 1)}-${pad(out.getUTCDate())}`;
}

const previewShares = computed(() => {
  const amt = Number(checkinAmount.value);
  const price = Number(checkinPrice.value);
  if (!Number.isFinite(amt) || amt <= 0 || !Number.isFinite(price) || price <= 0) return null;
  return amt / price;
});

const executionStats = computed(() => {
  const map = new Map();
  if (Array.isArray(executionSummary.value)) {
    for (const row of executionSummary.value) {
      map.set(row.planId, {
        count: Number(row.count) || 0,
        buyCount: Number(row.buyCount ?? row.count) || 0,
        sellCount: Number(row.sellCount) || 0,
        total: Number(row.totalAmount) || 0,
        totalSold: Number(row.totalSold) || 0,
        pricedCount: Number(row.pricedCount) || 0,
        pricedAmount: Number(row.pricedAmount) || 0,
        totalShares: Number(row.totalShares) || 0,
        avgCost: Number.isFinite(row.avgCost) && row.avgCost > 0 ? row.avgCost : null,
        realizedPnl: Number(row.realizedPnl) || 0,
        bySymbol: row.bySymbol && typeof row.bySymbol === 'object' ? row.bySymbol : {},
      });
    }
    return map;
  }
  const ordered = [...executions.value].sort((a, b) => (a.executedAt || 0) - (b.executedAt || 0));
  for (const row of ordered) {
    const prev = map.get(row.planId) || { count: 0, buyCount: 0, sellCount: 0, total: 0, totalSold: 0, pricedCount: 0, pricedAmount: 0, totalShares: 0, avgCost: null, realizedPnl: 0, bySymbol: {} };
    const amt = Number(row.amount) || 0;
    const shares = Number(row.shares) || 0;
    const sym = String(row.symbol || '').trim().toUpperCase();
    const symBucket = sym ? (prev.bySymbol[sym] || { symbol: sym, count: 0, buyCount: 0, sellCount: 0, totalAmount: 0, totalSold: 0, pricedCount: 0, pricedAmount: 0, totalShares: 0, avgCost: null, realizedPnl: 0 }) : null;
    prev.count += 1;
    if (symBucket) symBucket.count += 1;
    if (row.side === 'sell') {
      prev.sellCount += 1;
      prev.totalSold += amt;
      if (symBucket) { symBucket.sellCount += 1; symBucket.totalSold += amt; }
      if (shares > 0 && prev.totalShares > 0) {
        const avg = prev.pricedAmount / prev.totalShares;
        const soldShares = Math.min(shares, prev.totalShares);
        const soldCost = avg * soldShares;
        prev.realizedPnl += amt - soldCost;
        prev.totalShares = Math.max(0, prev.totalShares - soldShares);
        prev.pricedAmount = Math.max(0, prev.pricedAmount - soldCost);
        prev.avgCost = prev.totalShares > 0 ? prev.pricedAmount / prev.totalShares : null;
      }
      if (symBucket && shares > 0 && symBucket.totalShares > 0) {
        const avg = symBucket.pricedAmount / symBucket.totalShares;
        const soldShares = Math.min(shares, symBucket.totalShares);
        const soldCost = avg * soldShares;
        symBucket.realizedPnl += amt - soldCost;
        symBucket.totalShares = Math.max(0, symBucket.totalShares - soldShares);
        symBucket.pricedAmount = Math.max(0, symBucket.pricedAmount - soldCost);
        symBucket.avgCost = symBucket.totalShares > 0 ? symBucket.pricedAmount / symBucket.totalShares : null;
      }
    } else {
      prev.buyCount += 1;
      prev.total += amt;
      if (shares > 0) {
        prev.pricedCount += 1;
        prev.pricedAmount += amt;
        prev.totalShares += shares;
        prev.avgCost = prev.pricedAmount / prev.totalShares;
      }
      if (symBucket) {
        symBucket.buyCount += 1;
        symBucket.totalAmount += amt;
        if (shares > 0) {
          symBucket.pricedCount += 1;
          symBucket.pricedAmount += amt;
          symBucket.totalShares += shares;
          symBucket.avgCost = symBucket.pricedAmount / symBucket.totalShares;
        }
      }
    }
    if (symBucket) prev.bySymbol[sym] = symBucket;
    map.set(row.planId, prev);
  }
  return map;
});

const portfolioDashboard = computed(() => computePortfolioDashboard({
  plans: plans.value || [],
  executions: executions.value,
  executionCashflows: executionCashflows.value,
  hasMoreExecutions: hasMoreExecutions.value,
  summaryMap: executionStats.value,
  quotesBySymbol: quotesBySymbol.value,
  fxRate: latestUsdCnyRate(typeof window !== 'undefined' ? window.FX_DATA : null),
}));

const portfolioLongTermProjection = computed(() => {
  if (!portfolioOverview.value) return null;
  const fx = portfolioDashboard.value.fxRate;
  const monthlyCny = portfolioOverview.value.monthlyByCurrency.CNY + portfolioOverview.value.monthlyByCurrency.USD * fx;
  const currentCny = portfolioDashboard.value.totalMarketValueCny || 0;
  if (!(monthlyCny > 0) && !(currentCny > 0)) return null;
  const rate = Number(previewRate.value);
  const validRate = Number.isFinite(rate) && rate >= -10 && rate <= 30 ? rate : 12;
  return projectPlanCompounding({
    lump: currentCny,
    monthly: monthlyCny,
    annualRatePct: validRate,
    feePct: calcDefaults.fee,
    years: 10,
  });
});

const editingHoldingValue = computed(() => {
  if (!editing.value) return 0;
  const val = planValuation(editing.value);
  if (val && val.value > 0) return val.value;
  const stat = executionStats.value.get(editing.value.id);
  return stat?.pricedAmount > 0 ? stat.pricedAmount : (stat?.total || 0);
});

function planDisplayTitle(plan) {
  if (!plan?.portfolio?.legs?.length) return plan?.symbol || '';
  const legs = plan.portfolio.legs.map(leg => `${leg.label || leg.symbol} ${leg.weightPct}%`).join(' · ');
  const cash = plan.portfolio.cashPct > 0 ? ` · 现金 ${plan.portfolio.cashPct}%` : '';
  return `组合定投（${legs}${cash}）`;
}

function legAllocatedAmount(totalAmount, weightPct) {
  const amt = Number(totalAmount);
  const w = Number(weightPct);
  if (!Number.isFinite(amt) || amt <= 0 || !Number.isFinite(w) || w <= 0) return 0;
  return Math.round(amt * (w / 100) * 100) / 100;
}

function addPortfolioLeg() {
  if (form.value.portfolioLegs.length >= 6) return;
  form.value.portfolioLegs = [...form.value.portfolioLegs, { symbol: '', weightPct: '10', label: '' }];
}

function removePortfolioLeg(index) {
  if (form.value.portfolioLegs.length <= 1) return;
  form.value.portfolioLegs = form.value.portfolioLegs.filter((_, i) => i !== index);
}

const formFeePct = computed(() => {
  if (!isPortfolioForm.value) return resolvePlanFeePct(form.value.symbol, fundPresets, calcDefaults.fee);
  let weighted = 0;
  let totalWeight = 0;
  for (const leg of form.value.portfolioLegs) {
    const w = Number(leg.weightPct);
    const sym = String(leg.symbol || '').trim().toUpperCase();
    if (!Number.isFinite(w) || w <= 0 || !sym) continue;
    weighted += w * resolvePlanFeePct(sym, fundPresets, calcDefaults.fee);
    totalWeight += w;
  }
  return totalWeight > 0 ? Math.round((weighted / totalWeight) * 100) / 100 : calcDefaults.fee;
});

const fundLimitWarning = computed(() => {
  const perBuy = Number(String(form.value.amount ?? '').trim());
  if (!Number.isFinite(perBuy) || perBuy <= 0) return '';
  if (isPortfolioForm.value) {
    const warnings = [];
    for (const leg of form.value.portfolioLegs) {
      const sym = String(leg.symbol || '').trim().toUpperCase();
      const fund = fundsByCode.get(sym);
      const dailyLimit = extractFundDailyLimit(fund);
      const legAmt = legAllocatedAmount(perBuy, leg.weightPct);
      if (dailyLimit && legAmt > dailyLimit) {
        warnings.push(`${fund.code} 分配金额 ${amountFormat.format(legAmt)} 元已超单日限额 ${amountFormat.format(dailyLimit)} 元`);
      }
    }
    return warnings.join('；');
  }
  const fund = selectedFund.value;
  if (!fund) return '';
  const dailyLimit = extractFundDailyLimit(fund);
  if (!dailyLimit || perBuy <= dailyLimit) return '';
  const maxMonthly = Math.round(dailyLimit * 21);
  return `单次定投 ${amountFormat.format(perBuy)} 元已超过 ${fund.code} 单日限额（${amountFormat.format(dailyLimit)} 元）；按每月约 21 个交易日计，单账户月上限约 ${amountFormat.format(maxMonthly)} 元，建议调低预算或拆分为每日定投/多只基金。`;
});

const formProjection = computed(() => {
  const perBuy = Number(String(form.value.amount ?? '').trim());
  const monthly = Number.isFinite(perBuy) && perBuy > 0 ? toMonthlyEquivalent(perBuy, form.value.frequency) : 0;
  const lump = editing.value ? (includeCurrentHolding.value ? editingHoldingValue.value : 0) : parsedInitialPrincipal.value;
  if (!(monthly > 0) && !(lump > 0)) return null;
  const rate = Number(previewRate.value);
  const annualRatePct = Number.isFinite(rate) && rate >= -10 && rate <= 30 ? rate : 12;
  const feePct = formFeePct.value;
  const main = projectPlanCompounding({ lump, monthly, annualRatePct, feePct, years: previewYears.value });
  const horizons = previewHorizonYears.map(years => projectPlanCompounding({ lump, monthly, annualRatePct, feePct, years }));
  return { lump, monthly, annualRatePct, feePct, main, horizons };
});

function sendFormToCalculator() {
  const perBuy = Number(String(form.value.amount ?? '').trim());
  const lump = editing.value ? (includeCurrentHolding.value ? editingHoldingValue.value : 0) : parsedInitialPrincipal.value;
  const rate = Number(previewRate.value);
  storeCalcDraft({
    lump: Math.round(lump),
    amount: Number.isFinite(perBuy) && perBuy > 0 ? perBuy : 1000,
    frequency: form.value.frequency,
    rate: Number.isFinite(rate) && rate >= -10 && rate <= 30 ? rate : 12,
    fee: formFeePct.value,
    yrs: previewYears.value,
    idx: isPortfolioForm.value ? 'mix' : mapSymbolToCalcIdx(form.value.symbol),
  });
}

function sendPlanToCalculator(plan) {
  const val = planValuation(plan);
  const stat = executionStats.value.get(plan.id);
  const lump = val?.value > 0 ? val.value : (stat?.pricedAmount > 0 ? stat.pricedAmount : (stat?.total || 0));
  const rate = Number(previewRate.value);
  storeCalcDraft({
    lump: Math.round(lump),
    amount: Number(plan.amount) || 1000,
    frequency: plan.frequency,
    rate: Number.isFinite(rate) && rate >= -10 && rate <= 30 ? rate : 12,
    fee: resolvePlanFeePct(plan.symbol, fundPresets, calcDefaults.fee),
    yrs: previewYears.value,
    idx: plan.portfolio ? 'mix' : mapSymbolToCalcIdx(plan.symbol),
  });
}

const portfolioOverview = computed(() => {
  if (!plans.value?.length) return null;
  let activeCount = 0;
  let pausedCount = 0;
  const monthlyByCurrency = { CNY: 0, USD: 0 };
  const investedByCurrency = { CNY: 0, USD: 0 };
  let totalCheckins = 0;

  for (const plan of plans.value) {
    if (plan.active) {
      activeCount += 1;
      const mult = (periodsPerYear[plan.frequency] || 12) / 12;
      if (plan.currency in monthlyByCurrency) monthlyByCurrency[plan.currency] += (Number(plan.amount) || 0) * mult;
    } else {
      pausedCount += 1;
    }
    const stat = executionStats.value.get(plan.id);
    if (stat) {
      totalCheckins += stat.count;
      if (plan.currency in investedByCurrency) investedByCurrency[plan.currency] += stat.total;
    }
  }
  return { activeCount, pausedCount, monthlyByCurrency, investedByCurrency, totalCheckins };
});

const filteredExecutions = computed(() => {
  if (checkinFilter.value === 'all') return executions.value;
  return executions.value.filter(row => row.planId === checkinFilter.value);
});

const displayedExecutions = computed(() => filteredExecutions.value.slice(0, visibleLimit.value));

const checkinFilterOptions = computed(() => {
  const seen = new Map();
  for (const plan of plans.value || []) {
    const stat = executionStats.value.get(plan.id);
    if (stat?.count) seen.set(plan.id, `${plan.portfolio ? '组合定投' : plan.symbol} (${stat.count})`);
  }
  for (const row of executions.value) {
    if (!seen.has(row.planId)) seen.set(row.planId, row.symbol);
  }
  return [...seen.entries()];
});

class RequestError extends Error {}

function resetForm() {
  form.value = newPlan();
  previousFrequency.value = form.value.frequency;
  monthlyBudgetInput.value = '';
  initialPrincipalInput.value = '';
  editing.value = null;
}

function frequencyLabel(plan) {
  if (plan.frequency === 'daily') return '每个交易日';
  if (plan.frequency === 'weekly') return `每周${weekdays[plan.day - 1]}`;
  return `每月 ${plan.day} 日`;
}

function planValuation(plan) {
  const stat = executionStats.value.get(plan.id);
  if (!stat) return null;
  if (plan.portfolio?.legs?.length && stat.bySymbol) {
    let totalValue = 0;
    let totalPriced = 0;
    let count = 0;
    for (const legStat of Object.values(stat.bySymbol)) {
      const quote = quotesBySymbol.value[legStat.symbol];
      if (legStat.totalShares > 0 && quote?.price > 0) {
        totalValue += legStat.totalShares * quote.price;
        totalPriced += Number(legStat.pricedAmount) || 0;
        count++;
      }
    }
    if (!count) return null;
    const pnl = totalValue - totalPriced;
    const pct = totalPriced > 0 ? (pnl / totalPriced) * 100 : 0;
    return { value: totalValue, pnl, pct };
  }
  const quote = quotesBySymbol.value[plan.symbol];
  if (!(stat.totalShares > 0) || !quote || !(quote.price > 0)) return null;
  const value = stat.totalShares * quote.price;
  const pnl = value - stat.pricedAmount;
  const pct = stat.pricedAmount > 0 ? (pnl / stat.pricedAmount) * 100 : 0;
  return { price: quote.price, date: quote.date, value, pnl, pct };
}

async function fetchLatestClose(symbol) {
  if (isCnFund(symbol)) {
    try {
      const response = await fetch(`${endpoint}/fund-nav/${encodeURIComponent(symbol)}`, {
        cache: 'no-store',
        signal: AbortSignal.timeout(10000),
      });
      if (!response.ok) return null;
      const data = await response.json();
      const price = Number(data?.price);
      if (!Number.isFinite(price) || price <= 0) return null;
      const changePct = Number.isFinite(Number(data?.changePct)) ? Number(data.changePct) : null;
      const quote = { price, date: data.date || '', changePct, source: 'eastmoney' };
      quotesBySymbol.value = { ...quotesBySymbol.value, [symbol]: quote };
      return quote;
    } catch {
      return null;
    }
  }
  if (!isUsTicker(symbol)) return null;
  try {
    const response = await fetch(`/api/top100/stock/${encodeURIComponent(symbol)}?range=1wk&interval=1d`, {
      signal: AbortSignal.timeout(10000),
    });
    if (!response.ok) return null;
    const data = await response.json();
    const bars = Array.isArray(data?.bars) ? data.bars : [];
    const valid = bars
      .map(bar => ({ date: bar?.[0] || '', close: Number(bar?.[2]) }))
      .filter(row => Number.isFinite(row.close) && row.close > 0);
    if (!valid.length) return null;
    const latest = valid[valid.length - 1];
    const prev = valid.length >= 2 ? valid[valid.length - 2].close : null;
    const quote = { price: latest.close, prevClose: prev, date: latest.date, source: 'top100' };
    quotesBySymbol.value = { ...quotesBySymbol.value, [symbol]: quote };
    return quote;
  } catch {
    return null;
  }
}

async function refreshQuotesForPricedHoldings() {
  if (!plans.value?.length) return;
  const needed = new Set();
  for (const plan of plans.value) {
    const stat = executionStats.value.get(plan.id);
    if (!stat || !(stat.totalShares > 0)) continue;
    if (plan.portfolio?.legs?.length && stat.bySymbol) {
      for (const legStat of Object.values(stat.bySymbol)) {
        if (legStat.totalShares > 0 && isQuoteFetchable(legStat.symbol) && !quotesBySymbol.value[legStat.symbol]) {
          needed.add(legStat.symbol);
        }
      }
    } else if (isQuoteFetchable(plan.symbol) && !quotesBySymbol.value[plan.symbol]) {
      needed.add(plan.symbol);
    }
  }
  await Promise.all([...needed].map(symbol => fetchLatestClose(symbol)));
}

async function request(path, options) {
  const response = await fetch(path, { redirect: 'manual', cache: 'no-store', ...options });
  if (response.status === 401 || response.status === 403) {
    plans.value = null;
    resetForm();
    const data = await response.json().catch(() => null);
    loginUrl.value = response.status === 401 && data?.loginUrl === loginPath ? loginPath : '';
    throw new RequestError(response.status === 403 ? '无法访问定投计划，请从正式域名打开。' : '请登录后查看定投计划。');
  }
  if (response.status === 503) {
    throw new RequestError(path === `${endpoint}/test` ? 'Bark 通知服务尚未配置。' : '定投提醒服务尚未配置。');
  }
  if (!response.ok) throw new Error();
  return response.json();
}

async function loadPlans(feedback = '') {
  loading.value = true;
  error.value = '';
  loginUrl.value = '';
  try {
    const data = await request(endpoint);
    if (!Array.isArray(data?.plans) || typeof data.barkConfigured !== 'boolean') throw new Error();
    plans.value = data.plans;
    executions.value = Array.isArray(data.executions) ? data.executions : [];
    executionSummary.value = Array.isArray(data.executionSummary) ? data.executionSummary : null;
    executionCashflows.value = Array.isArray(data.executionCashflows) ? data.executionCashflows : null;
    hasMoreExecutions.value = executions.value.length >= 100;
    barkConfigured.value = data.barkConfigured;
    webhookConfigured.value = Boolean(data.webhookConfigured);
    if (data.autoFilledNavCount > 0) {
      feedbackArea.value = 'checkins';
      status.value = `已自动补录 ${data.autoFilledNavCount} 条国内基金确认净值。`;
    }
    const pendingSymbol = consumePlanSelection();
    const draft = consumePlanDraft();
    const urlSelection = parsePlanSymbol(new URLSearchParams(window.location.search).get('symbol') ?? pendingSymbol);
    const draftSymbol = parsePlanSymbol(draft?.symbol);
    if (draft?.mode === 'portfolio' && Array.isArray(draft?.portfolio?.legs) && draft.portfolio.legs.length) {
      const nextFrequency = draft.frequency === 'daily' ? 'daily' : draft.frequency === 'weekly' ? 'weekly' : 'monthly';
      form.value = {
        ...newPlan(),
        mode: 'portfolio',
        symbol: 'PORTFOLIO',
        amount: draft.amount > 0 ? String(draft.amount) : '1000',
        currency: draft.currency === 'USD' ? 'USD' : 'CNY',
        frequency: nextFrequency,
        day: 1,
        portfolioLegs: draft.portfolio.legs.map(leg => ({
          symbol: String(leg.symbol || '').trim().toUpperCase(),
          weightPct: String(leg.weightPct ?? ''),
          label: String(leg.label || ''),
        })),
      };
      previousFrequency.value = nextFrequency;
      initialPrincipalInput.value = Number.isFinite(draft.lump) && draft.lump > 0 ? String(draft.lump) : '';
      if (Number.isFinite(draft.rate) && draft.rate >= -10 && draft.rate <= 30) previewRate.value = String(draft.rate);
      if (Number.isInteger(draft.yrs) && draft.yrs >= 1 && draft.yrs <= 40) previewYears.value = draft.yrs;
      syncMonthlyBudgetFromAmount();
      if (window.location.search) window.history.replaceState(null, '', '/plans');
    } else if (draftSymbol && (!urlSelection || draftSymbol.symbol === urlSelection.symbol)) {
      const nextFrequency = draft.frequency === 'daily' ? 'daily' : draft.frequency === 'weekly' ? 'weekly' : 'monthly';
      form.value = {
        ...newPlan(),
        symbol: draftSymbol.symbol,
        amount: draft.amount > 0 ? String(draft.amount) : '',
        currency: draft.currency === 'USD' ? 'USD' : draft.currency === 'CNY' ? draftSymbol.currency : draftSymbol.currency,
        frequency: nextFrequency,
        day: 1,
      };
      previousFrequency.value = nextFrequency;
      initialPrincipalInput.value = Number.isFinite(draft.lump) && draft.lump > 0 ? String(draft.lump) : '';
      if (Number.isFinite(draft.rate) && draft.rate >= -10 && draft.rate <= 30) previewRate.value = String(draft.rate);
      if (Number.isInteger(draft.yrs) && draft.yrs >= 1 && draft.yrs <= 40) previewYears.value = draft.yrs;
      syncMonthlyBudgetFromAmount();
      if (window.location.search) window.history.replaceState(null, '', '/plans');
      await nextTick();
      symbolField.value?.focus();
    } else if (urlSelection) {
      form.value = { ...newPlan(), symbol: urlSelection.symbol, currency: urlSelection.currency };
      previousFrequency.value = form.value.frequency;
      initialPrincipalInput.value = '';
      syncMonthlyBudgetFromAmount();
      window.history.replaceState(null, '', '/plans');
      await nextTick();
      symbolField.value?.focus();
    }
    refreshQuotesForPricedHoldings();
  } catch (cause) {
    error.value = loginUrl.value && feedback ? feedback : cause instanceof RequestError ? cause.message : '无法读取定投计划，请稍后重试。';
  } finally {
    loading.value = false;
  }
}

async function logout() {
  if (pending.value) return;
  pending.value = true;
  try {
    await request(`${endpoint}/logout`, { method: 'POST' });
    plans.value = null;
    executions.value = [];
    executionSummary.value = null;
    executionCashflows.value = null;
    resetForm();
    status.value = '';
    await loadPlans();
  } catch {
    error.value = '无法退出登录，请稍后重试。';
    feedbackArea.value = 'session';
  } finally {
    pending.value = false;
  }
}

function planFields({ mode, symbol, amount, currency, frequency, day, time, notifyQuote, dipEnabled, dipThreshold, dipMultiplier, portfolio, portfolioLegs }) {
  const isPortfolio = mode === 'portfolio' || Boolean(portfolio?.legs?.length);
  const out = {
    symbol: isPortfolio ? 'PORTFOLIO' : symbol,
    amount,
    currency,
    frequency,
    day: frequency === 'daily' ? 1 : day,
    time,
  };
  if (isPortfolio) {
    const rawLegs = Array.isArray(portfolio?.legs) ? portfolio.legs : (Array.isArray(portfolioLegs) ? portfolioLegs : []);
    const legs = rawLegs.map(leg => {
      const item = {
        symbol: String(leg.symbol || '').trim().toUpperCase(),
        weightPct: Math.round(Number(leg.weightPct) * 10) / 10,
      };
      if (typeof leg.label === 'string' && leg.label.trim()) item.label = leg.label.trim().slice(0, 24);
      return item;
    });
    const sum = legs.reduce((acc, leg) => acc + (Number.isFinite(leg.weightPct) ? leg.weightPct : 0), 0);
    out.portfolio = {
      legs,
      cashPct: Math.max(0, Math.round((100 - sum) * 10) / 10),
    };
  }
  if (notifyQuote === false) out.notifyQuote = false;
  const threshold = dipEnabled === false ? null : Number(dipThreshold);
  const multiplier = Number(dipMultiplier);
  if (Number.isFinite(threshold) && threshold >= 5) {
    out.dipThreshold = Math.round(threshold * 10) / 10;
    out.dipMultiplier = Number.isFinite(multiplier) && multiplier >= 1.1 ? Math.round(multiplier * 10) / 10 : 2;
  }
  return out;
}

async function editPlan(plan) {
  editing.value = plan;
  const isPf = Boolean(plan.portfolio?.legs?.length);
  form.value = {
    ...newPlan(),
    ...planFields(plan),
    mode: isPf ? 'portfolio' : 'single',
    amount: String(plan.amount),
    notifyQuote: plan.notifyQuote !== false,
    dipEnabled: Boolean(plan.dipThreshold >= 5),
    dipThreshold: plan.dipThreshold >= 5 ? String(plan.dipThreshold) : '15',
    dipMultiplier: plan.dipMultiplier >= 1.1 ? String(plan.dipMultiplier) : '2',
    portfolioLegs: isPf
      ? plan.portfolio.legs.map(leg => ({
          symbol: leg.symbol,
          weightPct: String(leg.weightPct),
          label: leg.label || '',
        }))
      : defaultPortfolioLegs(),
  };
  previousFrequency.value = form.value.frequency;
  syncMonthlyBudgetFromAmount();
  error.value = '';
  status.value = '';
  await nextTick();
  if (!isPf) symbolField.value?.focus();
}

function cancelEdit() {
  error.value = '';
  resetForm();
}

function changeFrequency() {
  const fromFreq = previousFrequency.value;
  const toFreq = form.value.frequency;
  previousFrequency.value = toFreq;
  form.value.day = 1;
  if (fromFreq === toFreq) return;
  const amount = Number(form.value.amount.trim());
  if (!Number.isFinite(amount) || amount <= 0) {
    syncMonthlyBudgetFromAmount();
    return;
  }
  const fromPeriods = periodsPerYear[fromFreq] || 12;
  const toPeriods = periodsPerYear[toFreq] || 12;
  const converted = Math.round(amount * (fromPeriods / toPeriods) * 100) / 100;
  if (converted > 0) form.value.amount = String(converted);
  syncMonthlyBudgetFromAmount();
}

function validationError(plan, rawAmount) {
  if (plan.portfolio) {
    if (!Array.isArray(plan.portfolio.legs) || !plan.portfolio.legs.length || plan.portfolio.legs.length > 6) {
      return '组合需包含 1 至 6 只标的。';
    }
    const seen = new Set();
    let sum = 0;
    for (const leg of plan.portfolio.legs) {
      if (!/^[A-Z0-9.-]{1,15}$/.test(leg.symbol) || leg.symbol === 'PORTFOLIO') {
        return `请输入有效的组合标的代码（如 021000、513650 或 QQQ）。`;
      }
      if (seen.has(leg.symbol)) return `组合内标的代码不能重复：${leg.symbol}`;
      seen.add(leg.symbol);
      if (!Number.isFinite(leg.weightPct) || leg.weightPct <= 0 || leg.weightPct > 100) {
        return `${leg.symbol} 权重需在 0.1% 至 100% 之间。`;
      }
      sum = Math.round((sum + leg.weightPct) * 10) / 10;
    }
    if (sum <= 0 || sum > 100) return '组合股票权重之和需大于 0% 且不超过 100%。';
  } else if (!/^[A-Z0-9.-]{1,15}$/.test(plan.symbol)) {
    return '请输入 1–15 位标的代码，仅支持英文字母、数字、点和连字符。';
  }
  if (!/^(?:\d+(?:\.\d{1,2})?|\.\d{1,2})$/.test(rawAmount) || !(plan.amount > 0 && plan.amount <= 1e8)) {
    return '请输入大于 0 且不超过 100,000,000 的金额，最多两位小数。';
  }
  if (!['USD', 'CNY'].includes(plan.currency)) return '请选择美元或人民币。';
  const max = plan.frequency === 'daily' ? 1 : plan.frequency === 'weekly' ? 7 : plan.frequency === 'monthly' ? 31 : 0;
  if (!Number.isInteger(plan.day) || plan.day < 1 || plan.day > max) return '请选择有效的提醒日期。';
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(plan.time)) return '请选择有效的提醒时间。';
  if (form.value.dipEnabled) {
    const t = Number(form.value.dipThreshold);
    const m = Number(form.value.dipMultiplier);
    if (!Number.isFinite(t) || t < 5 || t > 80) return '回撤加仓阈值需在 5% 至 80% 之间。';
    if (!Number.isFinite(m) || m < 1.1 || m > 5) return '回撤加仓倍数需在 1.1 至 5 倍之间。';
  }
  return '';
}

async function mutate(area, action, fallback) {
  if (pending.value || !plans.value) return;
  feedbackArea.value = area;
  pending.value = true;
  error.value = '';
  status.value = '';
  try {
    status.value = await action();
  } catch (cause) {
    error.value = cause instanceof RequestError ? cause.message : fallback;
  } finally {
    pending.value = false;
  }
}

async function savePlan(payload, existing) {
  const path = existing ? `${endpoint}/${encodeURIComponent(existing.id)}` : endpoint;
  const data = await request(path, {
    method: existing ? 'PUT' : 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(existing ? { ...payload, active: existing.active } : payload),
  });
  const plan = data?.plan;
  if (plan?.id == null || (existing && plan.id !== existing.id)) throw new Error();
  plans.value = existing ? plans.value.map(row => row.id === plan.id ? plan : row) : [...plans.value, plan];
  return plan;
}

function chooseFund(event) {
  const fund = fundsByCode.get(event.target.value);
  form.value.symbol = fund?.code ?? '';
  if (fund) form.value.currency = 'CNY';
}

async function postPlanCheckinEntries(planId, body) {
  const data = await request(`${endpoint}/${encodeURIComponent(planId)}/checkins`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const added = Array.isArray(data?.executions) ? data.executions : (data?.execution ? [data.execution] : []);
  if (!added.length) throw new Error();
  executions.value = [...added, ...executions.value].sort((a, b) => (b.executedAt || 0) - (a.executedAt || 0));
  if (Array.isArray(data.executionSummary)) executionSummary.value = data.executionSummary;
  if (Array.isArray(data.executionCashflows)) executionCashflows.value = data.executionCashflows;
  if (added.some(item => item.shares > 0)) refreshQuotesForPricedHoldings();
  return added;
}

function submitPlan() {
  if (pending.value) return;
  feedbackArea.value = 'form';
  status.value = '';
  const rawLump = String(initialPrincipalInput.value ?? '').trim();
  if (rawLump !== '') {
    const parsedLump = Number(rawLump);
    if (!Number.isFinite(parsedLump) || parsedLump < 0 || parsedLump > 10_000_000) {
      error.value = '初始本金需在 0 至 10,000,000 之间。';
      return;
    }
  }
  const rawAmount = form.value.amount.trim();
  const payload = {
    ...planFields(form.value),
    symbol: isPortfolioForm.value ? 'PORTFOLIO' : form.value.symbol.trim().toUpperCase(),
    amount: Number(rawAmount),
  };
  error.value = validationError(payload, rawAmount);
  if (error.value) return;
  const existing = editing.value;
  const initialAmt = !existing ? parsedInitialPrincipal.value : 0;
  return mutate('form', async () => {
    const saved = await savePlan(payload, existing);
    resetForm();
    if (!existing && initialAmt > 0) {
      pendingInitialCheckin.value = {
        planId: saved.id,
        symbol: saved.symbol,
        currency: saved.currency,
        amount: initialAmt,
        portfolio: saved.portfolio || null,
        label: planDisplayTitle(saved),
      };
      initialCheckinTiming.value = defaultTradeTiming();
      initialCheckinPrice.value = '';
    } else if (existing && pendingInitialCheckin.value?.planId === existing.id) {
      pendingInitialCheckin.value = null;
    }
    return existing ? '计划已更新。' : '计划已创建。';
  }, '无法保存计划，请稍后重试。');
}

function dismissInitialPrincipalCheckin() {
  pendingInitialCheckin.value = null;
  initialCheckinPrice.value = '';
}

function recordInitialPrincipalCheckin() {
  const item = pendingInitialCheckin.value;
  if (!item || pending.value) return;
  const today = todayBeijingYmd();
  if (item.portfolio?.legs?.length) {
    const entries = item.portfolio.legs
      .map(leg => {
        const legAmt = legAllocatedAmount(item.amount, leg.weightPct);
        if (!(legAmt > 0)) return null;
        const entry = { symbol: leg.symbol, amount: legAmt, note: '初始本金建仓' };
        if (isCnFund(leg.symbol)) {
          entry.tradeTiming = initialCheckinTiming.value;
          entry.navDate = computeExpectedNavDate(initialCheckinTiming.value, today);
        }
        return entry;
      })
      .filter(Boolean);
    if (!entries.length) {
      feedbackArea.value = 'form';
      error.value = '组合拆解后各标的金额无效，请手动在计划卡片打卡。';
      return;
    }
    return mutate('form', async () => {
      const added = await postPlanCheckinEntries(item.planId, { items: entries });
      dismissInitialPrincipalCheckin();
      return `已将初始本金按组合比例记入 ${added.length} 笔首笔建仓（${added.map(e => `${e.symbol} ${amountFormat.format(e.amount)}`).join('、')} ${item.currency}）。`;
    }, '无法记入首笔建仓，请稍后在计划卡片打卡。');
  }
  const rawPrice = String(initialCheckinPrice.value ?? '').trim();
  let unitPrice;
  if (rawPrice !== '') {
    const parsedPrice = Number(rawPrice);
    if (!Number.isFinite(parsedPrice) || parsedPrice <= 0 || parsedPrice > 1_000_000) {
      feedbackArea.value = 'form';
      error.value = '请输入大于 0 的有效建仓单价/净值。';
      return;
    }
    unitPrice = parsedPrice;
  }
  return mutate('form', async () => {
    const body = { amount: item.amount, note: '初始本金建仓' };
    if (unitPrice !== undefined) {
      body.unitPrice = unitPrice;
      if (isCnFund(item.symbol)) body.navDate = computeExpectedNavDate(initialCheckinTiming.value, today);
    } else if (isCnFund(item.symbol)) {
      body.tradeTiming = initialCheckinTiming.value;
      body.navDate = computeExpectedNavDate(initialCheckinTiming.value, today);
    }
    const [added] = await postPlanCheckinEntries(item.planId, body);
    dismissInitialPrincipalCheckin();
    return `已记入 ${added.symbol} 首笔实盘建仓 ${amountFormat.format(added.amount)} ${item.currency}。`;
  }, '无法记入首笔建仓，请稍后在计划卡片打卡。');
}

function togglePlan(plan) {
  return mutate('list', async () => {
    const updated = await savePlan(planFields(plan), { ...plan, active: !plan.active });
    if (editing.value?.id === updated.id) editing.value = updated;
    return updated.active ? '计划已恢复。' : '计划已暂停。';
  }, '无法更新计划状态，请稍后重试。');
}

function askToDelete(plan) {
  if (pending.value) return;
  deleting.value = plan;
  deleteDialog.value.showModal();
}

function cancelDelete() {
  deleteDialog.value.close();
  deleting.value = null;
}

function confirmDelete() {
  const plan = deleting.value;
  cancelDelete();
  if (!plan) return;
  return mutate('list', async () => {
    const data = await request(`${endpoint}/${encodeURIComponent(plan.id)}`, { method: 'DELETE' });
    if (data?.ok !== true) throw new Error();
    plans.value = plans.value.filter(row => row.id !== plan.id);
    executions.value = executions.value.filter(row => row.planId !== plan.id);
    if (Array.isArray(executionSummary.value)) {
      executionSummary.value = executionSummary.value.filter(row => row.planId !== plan.id);
    }
    if (Array.isArray(executionCashflows.value)) {
      executionCashflows.value = executionCashflows.value.filter(row => row.planId !== plan.id);
    }
    if (checkinFilter.value === plan.id) checkinFilter.value = 'all';
    if (editing.value?.id === plan.id) resetForm();
    if (checkinPlanId.value === plan.id) checkinPlanId.value = null;
    await nextTick();
    listHeading.value?.focus();
    return '计划已删除。';
  }, '无法删除计划，请稍后重试。');
}

function openCheckin(plan) {
  checkinPlanId.value = plan.id;
  checkinSide.value = 'buy';
  const isPf = Boolean(plan.portfolio?.legs?.length);
  checkinPortfolioAll.value = isPf;
  checkinSymbol.value = isPf ? plan.portfolio.legs[0].symbol : plan.symbol;
  checkinAmount.value = String(plan.amount);
  checkinDate.value = todayBeijingYmd();
  checkinTiming.value = defaultTradeTiming();
  checkinFetchedQuote.value = null;
  const targetSym = checkinSymbol.value;
  checkinPrice.value = !isPf && !isCnFund(targetSym) && quotesBySymbol.value[targetSym]?.price
    ? String(quotesBySymbol.value[targetSym].price)
    : '';
  checkinNote.value = '';
}

function switchCheckinLeg(plan, symbol) {
  checkinSymbol.value = symbol;
  checkinFetchedQuote.value = null;
  if (plan.portfolio?.legs?.length) {
    const leg = plan.portfolio.legs.find(item => item.symbol === symbol);
    if (leg && checkinSide.value === 'buy') {
      checkinAmount.value = String(legAllocatedAmount(plan.amount, leg.weightPct));
    }
  }
  checkinPrice.value = !isCnFund(symbol) && quotesBySymbol.value[symbol]?.price
    ? String(quotesBySymbol.value[symbol].price)
    : '';
}

function setCheckinPortfolioMode(plan, allMode) {
  checkinPortfolioAll.value = allMode;
  checkinFetchedQuote.value = null;
  if (allMode) {
    checkinSide.value = 'buy';
    checkinAmount.value = String(plan.amount);
    checkinPrice.value = '';
  } else {
    switchCheckinLeg(plan, checkinSymbol.value || plan.portfolio.legs[0].symbol);
  }
}

async function fetchHistoricalClose(symbol, ymd) {
  if (isCnFund(symbol)) {
    const response = await fetch(`${endpoint}/fund-nav/${encodeURIComponent(symbol)}?date=${encodeURIComponent(ymd)}`, {
      cache: 'no-store',
      signal: AbortSignal.timeout(10000),
    });
    if (!response.ok) return null;
    const data = await response.json();
    if (data?.matched === false) return { unmatched: true, requestedDate: data.requestedDate || ymd, latestDate: data.latestDate || '' };
    const price = Number(data?.price);
    return Number.isFinite(price) && price > 0 ? { price, date: data.date || ymd } : null;
  }
  if (!isUsTicker(symbol)) return null;
  const endYmd = shiftYmd(ymd, 7);
  const response = await fetch(
    `/api/top100/stock/${encodeURIComponent(symbol)}?start=${encodeURIComponent(ymd)}&end=${encodeURIComponent(endYmd)}&interval=1d`,
    { signal: AbortSignal.timeout(10000) },
  );
  if (!response.ok) return null;
  const data = await response.json();
  const bars = Array.isArray(data?.bars) ? data.bars : [];
  for (const bar of bars) {
    const [date, , close] = bar || [];
    if (Number.isFinite(close) && close > 0) return { price: close, date: date || ymd };
  }
  return null;
}

async function fillLatestPrice(plan) {
  if (fetchingPrice.value) return;
  const targetSymbol = plan.portfolio ? checkinSymbol.value : plan.symbol;
  if (!targetSymbol) return;
  fetchingPrice.value = true;
  feedbackArea.value = 'list';
  error.value = '';
  try {
    if (isHistoricalCheckin.value) {
      const targetDate = isCnFund(targetSymbol)
        ? computeExpectedNavDate(checkinTiming.value, checkinDate.value)
        : checkinDate.value;
      const hist = await fetchHistoricalClose(targetSymbol, targetDate);
      if (hist?.unmatched) {
        checkinFetchedQuote.value = null;
        error.value = `${hist.requestedDate} 净值暂未公布（当前最新至 ${hist.latestDate || '未知'}），可留空等待自动补录。`;
      } else if (hist?.price) {
        checkinPrice.value = String(hist.price);
        checkinFetchedQuote.value = { price: hist.price, date: hist.date, isHistorical: true };
      } else {
        checkinFetchedQuote.value = null;
        error.value = `暂未获取到 ${targetSymbol} 在 ${targetDate} 的${isCnFund(targetSymbol) ? '净值' : '收盘价'}，可手动填写。`;
      }
      return;
    }
    const quote = await fetchLatestClose(targetSymbol);
    if (quote?.price) {
      checkinPrice.value = String(quote.price);
      checkinFetchedQuote.value = null;
    } else {
      error.value = `暂未获取到 ${targetSymbol} 的最新${isCnFund(targetSymbol) ? '净值' : '收盘价'}，可手动填写。`;
    }
  } catch {
    error.value = `暂未获取到 ${targetSymbol} 的${isCnFund(targetSymbol) ? '净值' : '收盘价'}，可手动填写。`;
  } finally {
    fetchingPrice.value = false;
  }
}

function submitCheckin(plan) {
  const amt = Number(checkinAmount.value);
  if (!Number.isFinite(amt) || amt <= 0 || amt > 1_000_000) {
    feedbackArea.value = 'list';
    error.value = '请输入有效的实投金额。';
    return;
  }
  const today = todayBeijingYmd();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(checkinDate.value || '') || checkinDate.value > today) {
    feedbackArea.value = 'list';
    error.value = '请选择不晚于今天的买入日期。';
    return;
  }
  if (plan.portfolio && checkinPortfolioAll.value && checkinSide.value === 'buy') {
    const items = plan.portfolio.legs
      .map(leg => {
        const legAmt = legAllocatedAmount(amt, leg.weightPct);
        if (!(legAmt > 0)) return null;
        const item = { symbol: leg.symbol, amount: legAmt, note: checkinNote.value.trim() };
        if (checkinDate.value < today) item.executedDate = checkinDate.value;
        if (isCnFund(leg.symbol)) {
          item.tradeTiming = checkinTiming.value;
          item.navDate = computeExpectedNavDate(checkinTiming.value, checkinDate.value);
        }
        return item;
      })
      .filter(Boolean);
    if (!items.length) {
      feedbackArea.value = 'list';
      error.value = '组合拆解后各标的金额无效，请调高总投入。';
      return;
    }
    return mutate('list', async () => {
      const data = await request(`${endpoint}/${encodeURIComponent(plan.id)}/checkins`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ items }),
      });
      const added = Array.isArray(data?.executions) ? data.executions : (data?.execution ? [data.execution] : []);
      if (!added.length) throw new Error();
      executions.value = [...added, ...executions.value].sort((a, b) => (b.executedAt || 0) - (a.executedAt || 0));
      if (Array.isArray(data.executionSummary)) executionSummary.value = data.executionSummary;
      if (Array.isArray(data.executionCashflows)) executionCashflows.value = data.executionCashflows;
      checkinPlanId.value = null;
      return `已按组合权重记录 ${added.length} 笔实盘买入（${added.map(e => `${e.symbol} ${amountFormat.format(e.amount)}`).join('、')} ${plan.currency}）。`;
    }, '无法记录组合打卡，请稍后重试。');
  }

  const targetSymbol = plan.portfolio ? checkinSymbol.value : plan.symbol;
  const rawPrice = String(checkinPrice.value ?? '').trim();
  let unitPrice;
  if (rawPrice !== '') {
    const parsedPrice = Number(rawPrice);
    if (!Number.isFinite(parsedPrice) || parsedPrice <= 0 || parsedPrice > 1_000_000) {
      feedbackArea.value = 'list';
      error.value = '请输入大于 0 的有效成交单价/净值。';
      return;
    }
    unitPrice = parsedPrice;
  }
  return mutate('list', async () => {
    const body = { amount: amt, note: checkinNote.value.trim() };
    if (plan.portfolio) body.symbol = targetSymbol;
    if (checkinSide.value === 'sell') body.side = 'sell';
    if (checkinDate.value < today) {
      body.executedDate = checkinDate.value;
    }
    if (unitPrice !== undefined) {
      body.unitPrice = unitPrice;
      if (isCnFund(targetSymbol)) {
        body.navDate = checkinFetchedQuote.value?.date || computeExpectedNavDate(checkinTiming.value, checkinDate.value);
      }
    } else if (isCnFund(targetSymbol) && checkinSide.value !== 'sell') {
      body.tradeTiming = checkinTiming.value;
      body.navDate = computeExpectedNavDate(checkinTiming.value, checkinDate.value);
    }
    const data = await request(`${endpoint}/${encodeURIComponent(plan.id)}/checkins`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (!data?.execution?.id) throw new Error();
    executions.value = [data.execution, ...executions.value].sort((a, b) => (b.executedAt || 0) - (a.executedAt || 0));
    if (Array.isArray(data.executionSummary)) executionSummary.value = data.executionSummary;
    if (Array.isArray(data.executionCashflows)) executionCashflows.value = data.executionCashflows;
    checkinPlanId.value = null;
    if (data.execution.shares > 0) refreshQuotesForPricedHoldings();
    const actionLabel = data.execution.side === 'sell' ? '卖出' : '买入';
    if (data.execution.shares) {
      return `已记录 ${targetSymbol} 实盘${actionLabel} ${amountFormat.format(data.execution.amount)} ${plan.currency}（折算 ${sharesFormat.format(data.execution.shares)} 份）。`;
    }
    if (data.execution.navDate) {
      return `已记录 ${targetSymbol} 实盘${actionLabel} ${amountFormat.format(data.execution.amount)} ${plan.currency}，将于 ${data.execution.navDate} 净值公布后自动补录份额。`;
    }
    return `已记录 ${targetSymbol} 实盘${actionLabel} ${amountFormat.format(data.execution.amount)} ${plan.currency}。`;
  }, '无法记录打卡，请稍后重试。');
}

function startEditExecutionPrice(exec) {
  editingExecId.value = exec.id;
  editingExecPrice.value = exec.unitPrice ? String(exec.unitPrice) : '';
}

function submitEditExecutionPrice(exec) {
  const parsedPrice = Number(String(editingExecPrice.value ?? '').trim());
  if (!Number.isFinite(parsedPrice) || parsedPrice <= 0 || parsedPrice > 1_000_000) {
    feedbackArea.value = 'checkins';
    error.value = '请输入大于 0 的有效成交单价/净值。';
    return;
  }
  return mutate('checkins', async () => {
    const data = await request(`${endpoint}/checkins/${encodeURIComponent(exec.id)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ unitPrice: parsedPrice }),
    });
    if (!data?.execution?.id) throw new Error();
    executions.value = executions.value.map(row => row.id === data.execution.id ? data.execution : row);
    if (Array.isArray(data.executionSummary)) executionSummary.value = data.executionSummary;
    if (Array.isArray(data.executionCashflows)) executionCashflows.value = data.executionCashflows;
    editingExecId.value = null;
    refreshQuotesForPricedHoldings();
    return `已更新 ${exec.symbol} 净值为 ${priceFormat.format(data.execution.unitPrice)}（折算 ${sharesFormat.format(data.execution.shares)} 份）。`;
  }, '无法更新净值，请稍后重试。');
}

async function syncPendingNavsNow() {
  if (syncingPendingNav.value || pending.value) return;
  syncingPendingNav.value = true;
  feedbackArea.value = 'checkins';
  error.value = '';
  status.value = '';
  try {
    const data = await request(`${endpoint}/checkins/sync-nav`, { method: 'POST' });
    if (Array.isArray(data?.executions)) executions.value = data.executions;
    if (Array.isArray(data?.executionSummary)) executionSummary.value = data.executionSummary;
    if (Array.isArray(data?.executionCashflows)) executionCashflows.value = data.executionCashflows;
    if (data?.updated > 0) {
      refreshQuotesForPricedHoldings();
      status.value = `已自动补录 ${data.updated} 条确认净值。`;
    } else {
      status.value = '目标交易日净值暂未公布，系统将在净值公布后继续自动补录。';
    }
  } catch (cause) {
    error.value = cause instanceof RequestError ? cause.message : '检查净值失败，请稍后重试。';
  } finally {
    syncingPendingNav.value = false;
  }
}

function deleteExecution(exec) {
  return mutate('checkins', async () => {
    const data = await request(`${endpoint}/checkins/${encodeURIComponent(exec.id)}`, { method: 'DELETE' });
    if (data?.ok !== true) throw new Error();
    executions.value = executions.value.filter(row => row.id !== exec.id);
    if (Array.isArray(data.executionSummary)) executionSummary.value = data.executionSummary;
    if (Array.isArray(data.executionCashflows)) executionCashflows.value = data.executionCashflows;
    return '打卡记录已删除。';
  }, '无法删除打卡记录，请稍后重试。');
}

async function showMoreExecutions() {
  visibleLimit.value += 20;
  if (!hasMoreExecutions.value || filteredExecutions.value.length >= visibleLimit.value) return;
  try {
    const data = await request(`${endpoint}/checkins?limit=100&offset=${executions.value.length}`);
    if (Array.isArray(data?.executions) && data.executions.length) {
      const existingIds = new Set(executions.value.map(item => item.id));
      executions.value = [...executions.value, ...data.executions.filter(item => !existingIds.has(item.id))];
    }
    hasMoreExecutions.value = Boolean(data?.hasMore);
  } catch {
    hasMoreExecutions.value = false;
  }
}

async function handleCsvFile(event) {
  const file = event.target?.files?.[0];
  if (!file) return;
  try {
    csvImportText.value = await file.text();
  } catch {
    feedbackArea.value = 'checkins';
    error.value = '读取 CSV 文件失败。';
  }
  event.target.value = '';
}

async function submitCsvImport() {
  if (importingCsv.value || pending.value) return;
  feedbackArea.value = 'checkins';
  error.value = '';
  status.value = '';
  const rows = parseCheckinsCsv(csvImportText.value);
  if (!rows.length) {
    error.value = '未解析到有效记录，请按「日期,标的,金额,单价(可选),方向(买入/卖出),备注」格式填写。';
    return;
  }
  importingCsv.value = true;
  try {
    const response = await fetch(`${endpoint}/checkins/import`, {
      method: 'POST',
      cache: 'no-store',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ rows }),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      error.value = data?.errors?.[0] || data?.error || '批量导入失败，请检查 CSV 格式。';
      return;
    }
    if (Array.isArray(data.executions)) executions.value = data.executions;
    if (Array.isArray(data.executionSummary)) executionSummary.value = data.executionSummary;
    if (Array.isArray(data.executionCashflows)) executionCashflows.value = data.executionCashflows;
    csvImportText.value = '';
    showCsvImport.value = false;
    refreshQuotesForPricedHoldings();
    const skipNote = data.skipped ? `，跳过 ${data.skipped} 条（${data.errors?.[0] || '格式或计划不匹配'}）` : '';
    status.value = `成功导入 ${data.imported} 条打卡记录${skipNote}。`;
  } catch {
    error.value = '批量导入失败，请稍后重试。';
  } finally {
    importingCsv.value = false;
  }
}

function csvCell(value) {
  const text = String(value ?? '');
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

async function exportCheckinsCsv() {
  if (exportingCsv.value) return;
  exportingCsv.value = true;
  feedbackArea.value = 'checkins';
  error.value = '';
  try {
    let rows = filteredExecutions.value;
    if (hasMoreExecutions.value) {
      try {
        const query = checkinFilter.value !== 'all' ? `&planId=${encodeURIComponent(checkinFilter.value)}` : '';
        const data = await request(`${endpoint}/checkins?limit=1000${query}`);
        if (Array.isArray(data?.executions)) rows = data.executions;
      } catch {
        // Fallback to already-loaded records.
      }
    }
    const header = ['打卡时间', '标的', '实投金额', '币种', '方向', '计价日期', '成交单价', '折算份额', '备注'];
    const lines = [
      header.map(csvCell).join(','),
      ...rows.map(row => [
        dateFormat.format(row.executedAt),
        row.symbol,
        row.amount,
        row.currency,
        row.side === 'sell' ? '卖出' : '买入',
        row.navDate ?? '',
        row.unitPrice ?? '',
        row.shares ?? '',
        row.note ?? '',
      ].map(csvCell).join(',')),
    ];
    const blob = new Blob([`﻿${lines.join('\r\n')}`], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `plans-checkins-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
    status.value = `已导出 ${rows.length} 条打卡记录。`;
  } catch {
    error.value = '导出 CSV 失败，请稍后重试。';
  } finally {
    exportingCsv.value = false;
  }
}

function sendTest() {
  if (!anyNotifyConfigured.value) return;
  const label = webhookConfigured.value ? '测试通知' : 'Bark 测试通知';
  return mutate('bark', async () => {
    const data = await request(`${endpoint}/test`, { method: 'POST' });
    if (data?.ok !== true) throw new Error();
    return `${label}已发送。`;
  }, `无法发送 ${label}，请稍后重试。`);
}

function nextReminder(nextAt) {
  return Number.isFinite(nextAt) ? dateFormat.format(nextAt) : '暂无安排';
}

onMounted(() => {
  document.title = '定投提醒';
  const params = new URLSearchParams(window.location.search);
  const selection = parsePlanSymbol(params.get('symbol'));
  if (selection) storePlanSelection(selection.symbol);
  const result = params.get('login');
  const feedback = result === 'denied' ? '这个 GitHub 账号没有权限，请切换账号后重试。' : result === 'failed' ? 'GitHub 登录未完成，请重新登录。' : '';
  if (feedback) window.history.replaceState(null, '', '/plans');
  loadPlans(feedback);
});
</script>

<template>
  <main class="wrap plans-page">
    <header>
      <h1>定投提醒</h1>
      <div class="plans-row">
        <a href="/" class="btn">返回计算器</a>
        <a href="/goal" class="btn">退休目标</a>
        <a href="/market" class="btn">行情</a>
        <a href="/top100" class="btn">Top100</a>
        <a href="/qqq-frequency" class="btn">频率对比</a>
        <button class="btn" type="button" @click="toggleTheme">{{ toggleLabel }}</button>
        <button v-if="plans" class="btn" type="button" :disabled="pending" @click="logout">退出登录</button>
      </div>
    </header>
    <p class="sub">私人定投计划 · 所有时间均为北京时间（Asia/Shanghai）。提醒不会自动下单。</p>
    <p v-if="loading" role="status">正在加载定投计划…</p>
    <p v-if="error && (!plans || feedbackArea === 'session')" role="alert">{{ error }}</p>
    <div v-if="!plans && error && !loading" class="plans-row">
      <a v-if="loginUrl" :href="loginUrl" class="btn">用 GitHub 登录</a>
      <button class="btn" type="button" @click="loadPlans()">重新加载</button>
    </div>
    <template v-if="plans">
      <section v-if="portfolioOverview" class="plans-panel plans-overview" aria-label="计划总览">
        <div>
          <small>启用计划</small>
          <strong>{{ portfolioOverview.activeCount }} 条<span v-if="portfolioOverview.pausedCount" class="sub">（暂停 {{ portfolioOverview.pausedCount }}）</span></strong>
        </div>
        <div>
          <small>等效月定投预算</small>
          <strong>
            <span v-if="portfolioOverview.monthlyByCurrency.CNY > 0">¥{{ amountFormat.format(portfolioOverview.monthlyByCurrency.CNY) }}</span>
            <span v-if="portfolioOverview.monthlyByCurrency.CNY > 0 && portfolioOverview.monthlyByCurrency.USD > 0"> + </span>
            <span v-if="portfolioOverview.monthlyByCurrency.USD > 0">${{ amountFormat.format(portfolioOverview.monthlyByCurrency.USD) }}</span>
            <span v-if="portfolioOverview.monthlyByCurrency.CNY === 0 && portfolioOverview.monthlyByCurrency.USD === 0">0</span>
          </strong>
        </div>
        <div>
          <small>累计打卡</small>
          <strong>{{ portfolioOverview.totalCheckins }} 次</strong>
        </div>
        <div v-if="portfolioOverview.investedByCurrency.CNY > 0 || portfolioOverview.investedByCurrency.USD > 0">
          <small>累计实投总额</small>
          <strong>
            <span v-if="portfolioOverview.investedByCurrency.CNY > 0">¥{{ amountFormat.format(portfolioOverview.investedByCurrency.CNY) }}</span>
            <span v-if="portfolioOverview.investedByCurrency.CNY > 0 && portfolioOverview.investedByCurrency.USD > 0"> + </span>
            <span v-if="portfolioOverview.investedByCurrency.USD > 0">${{ amountFormat.format(portfolioOverview.investedByCurrency.USD) }}</span>
          </strong>
        </div>
        <div v-if="portfolioLongTermProjection">
          <small>坚持 10 年预计总资产</small>
          <strong>{{ formatCompactMoney(portfolioLongTermProjection.value, 'CNY') }}</strong>
          <span class="sub">按启用计划 + 现有持仓 · 净年化 {{ portfolioLongTermProjection.netRatePct.toFixed(1) }}%</span>
        </div>
      </section>

      <section v-if="portfolioDashboard.hasValuation" class="plans-panel plans-pnl-panel" aria-labelledby="pnl-dashboard-title">
        <div class="plans-checkins-head">
          <h2 id="pnl-dashboard-title">实盘收益总览</h2>
          <span class="sub">折人民币参考汇率 1 USD ≈ ¥{{ portfolioDashboard.fxRate.toFixed(2) }} · <a href="/goal">退休目标与差距 →</a></span>
        </div>
        <div class="plans-overview">
          <div>
            <small>估算总市值（折人民币）</small>
            <strong>¥{{ amountFormat.format(portfolioDashboard.totalMarketValueCny) }}</strong>
            <span class="sub">
              <template v-if="portfolioDashboard.byCurrency.CNY.value > 0">¥{{ amountFormat.format(portfolioDashboard.byCurrency.CNY.value) }}</template>
              <template v-if="portfolioDashboard.byCurrency.CNY.value > 0 && portfolioDashboard.byCurrency.USD.value > 0"> + </template>
              <template v-if="portfolioDashboard.byCurrency.USD.value > 0">${{ amountFormat.format(portfolioDashboard.byCurrency.USD.value) }}</template>
            </span>
          </div>
          <div>
            <small>累计总盈亏（含已落袋）</small>
            <strong :class="portfolioDashboard.totalPnlCny >= 0 ? 'pnl-up' : 'pnl-down'">
              {{ portfolioDashboard.totalPnlCny >= 0 ? '+' : '' }}¥{{ amountFormat.format(portfolioDashboard.totalPnlCny) }}
              <template v-if="portfolioDashboard.totalReturnPct != null">
                ({{ portfolioDashboard.totalReturnPct >= 0 ? '+' : '' }}{{ portfolioDashboard.totalReturnPct.toFixed(2) }}%)
              </template>
            </strong>
            <span v-if="portfolioDashboard.totalRealizedCny !== 0" class="sub">
              其中已落袋 {{ portfolioDashboard.totalRealizedCny >= 0 ? '+' : '' }}¥{{ amountFormat.format(portfolioDashboard.totalRealizedCny) }}
            </span>
          </div>
          <div v-if="portfolioDashboard.dailyPnlCny != null">
            <small>最新交易日单日盈亏</small>
            <strong :class="portfolioDashboard.dailyPnlCny >= 0 ? 'pnl-up' : 'pnl-down'">
              {{ portfolioDashboard.dailyPnlCny >= 0 ? '+' : '' }}¥{{ amountFormat.format(portfolioDashboard.dailyPnlCny) }}
            </strong>
          </div>
          <div v-if="portfolioDashboard.xirrPct != null || portfolioDashboard.xirrStatus === 'too_short' || portfolioDashboard.xirrStatus === 'incomplete'">
            <small>实盘年化收益率（XIRR）</small>
            <template v-if="portfolioDashboard.xirrPct != null">
              <strong :class="portfolioDashboard.xirrPct >= 0 ? 'pnl-up' : 'pnl-down'">
                {{ portfolioDashboard.xirrPct >= 0 ? '+' : '' }}{{ portfolioDashboard.xirrPct.toFixed(2) }}%
              </strong>
              <span v-if="portfolioDashboard.xirrShortSpan" class="sub">
                已持仓 {{ portfolioDashboard.xirrSpanDays }} 天<template v-if="portfolioDashboard.xirrWeightedDays != null">（资金均持约 {{ portfolioDashboard.xirrWeightedDays }} 天）</template>· 短期年化仅供参考
              </span>
              <span v-else-if="portfolioDashboard.xirrSpanDays != null" class="sub">
                已持仓 {{ portfolioDashboard.xirrSpanDays }} 天
              </span>
            </template>
            <template v-else-if="portfolioDashboard.xirrStatus === 'too_short'">
              <strong class="plans-muted">持仓满 30 天后展示</strong>
              <span class="sub">
                当前仅持仓 {{ portfolioDashboard.xirrSpanDays }} 天<template v-if="portfolioDashboard.xirrWeightedDays != null">（均持约 {{ portfolioDashboard.xirrWeightedDays }} 天）</template>，短期年化易放大失真
              </span>
            </template>
            <template v-else-if="portfolioDashboard.xirrStatus === 'incomplete'">
              <strong class="plans-muted">需加载全部记录</strong>
              <span class="sub">历史打卡未全部加载，暂不估算年化</span>
            </template>
          </div>
        </div>

        <div v-if="portfolioDashboard.holdings.length" class="plans-holdings">
          <div v-for="item in portfolioDashboard.holdings" :key="`${item.planId}:${item.symbol}`" class="plans-holding-row">
            <div class="plans-holding-head">
              <span><strong>{{ item.symbol }}</strong> <span class="sub">占比 {{ item.weightPct.toFixed(1) }}%</span></span>
              <span class="plans-ledger-line">
                <template v-if="item.marketValue != null">
                  {{ amountFormat.format(item.marketValue) }} {{ item.currency }}
                </template>
                <strong v-if="item.unrealized != null" :class="item.unrealized >= 0 ? 'pnl-up' : 'pnl-down'">
                  · {{ item.unrealized >= 0 ? '+' : '' }}{{ amountFormat.format(item.unrealized) }}
                  <template v-if="item.returnPct != null">({{ item.returnPct >= 0 ? '+' : '' }}{{ item.returnPct.toFixed(2) }}%)</template>
                </strong>
                <span v-if="item.realized !== 0" class="sub">
                  · 已落袋 {{ item.realized >= 0 ? '+' : '' }}{{ amountFormat.format(item.realized) }}
                </span>
              </span>
            </div>
            <div class="plans-bar-track" aria-hidden="true">
              <div class="plans-bar-fill" :style="{ width: `${Math.min(100, Math.max(2, item.weightPct))}%` }"></div>
            </div>
          </div>
        </div>

        <div v-if="portfolioDashboard.equitySeries.length" class="plans-equity-chart">
          <QuoteChart :series="portfolioDashboard.equitySeries" label="实盘累计净投入与估算总市值走势" axis-title="账户金额" currency="CNY" />
        </div>
      </section>

      <section class="plans-panel" aria-labelledby="plans-list-title">
        <h2 id="plans-list-title" ref="listHeading" tabindex="-1">我的计划</h2>
        <p v-if="!plans.length">暂无定投计划。</p>
        <article v-for="(plan, index) in plans" :key="plan.id" :aria-label="planDisplayTitle(plan)">
          <div class="plans-card-head">
            <div class="plans-row">
              <h3 :id="`plan-title-${index}`">{{ plan.portfolio ? '组合定投' : plan.symbol }}</h3>
              <span v-if="plan.portfolio" class="sub plans-ratio-tag">
                {{ plan.portfolio.legs.map(l => `${l.weightPct}%`).join(' / ') }}<template v-if="plan.portfolio.cashPct > 0"> / 现金 {{ plan.portfolio.cashPct }}%</template>
              </span>
            </div>
            <div class="plans-row">
              <span v-if="plan.portfolio" class="plans-badge">组合</span>
              <span class="plans-badge">{{ plan.active ? '已启用' : '已暂停' }}</span>
              <span v-if="plan.dipThreshold" class="plans-badge">回撤≥{{ plan.dipThreshold }}% 提示×{{ plan.dipMultiplier || 2 }}</span>
            </div>
          </div>
          <p class="plans-card-meta">
            <strong>{{ amountFormat.format(plan.amount) }} {{ plan.currency }}</strong>
            <span> · {{ frequencyLabel(plan) }} {{ plan.time }}</span>
            <span class="sub"> · 下次提醒：<span>{{ nextReminder(plan.nextAt) }}</span></span>
          </p>
          <p v-if="!plan.portfolio && fundsByCode.has(plan.symbol)" class="sub">{{ fundsByCode.get(plan.symbol).name }}</p>
          <ul v-if="plan.portfolio?.legs?.length" class="plans-portfolio-legs">
            <li v-for="leg in plan.portfolio.legs" :key="leg.symbol" class="plans-portfolio-leg">
              <div class="plans-leg-name">
                <strong>{{ leg.symbol }}</strong>
                <span v-if="leg.label" class="sub">{{ leg.label }}</span>
              </div>
              <div class="plans-leg-right">
                <span class="plans-leg-pct">{{ leg.weightPct }}%</span>
                <strong class="plans-leg-amt">{{ plan.currency }} {{ amountFormat.format(legAllocatedAmount(plan.amount, leg.weightPct)) }}</strong>
                <span v-if="executionStats.get(plan.id)?.bySymbol?.[leg.symbol]?.totalShares > 0" class="sub plans-leg-pos">
                  均价 {{ priceFormat.format(executionStats.get(plan.id).bySymbol[leg.symbol].avgCost) }} · {{ sharesFormat.format(executionStats.get(plan.id).bySymbol[leg.symbol].totalShares) }} 份
                </span>
              </div>
            </li>
            <li v-if="plan.portfolio.cashPct > 0" class="plans-portfolio-leg plans-leg-cash">
              <span class="sub">现金留存</span>
              <div class="plans-leg-right">
                <span class="plans-leg-pct">{{ plan.portfolio.cashPct }}%</span>
                <span class="plans-leg-amt sub">{{ plan.currency }} {{ amountFormat.format(legAllocatedAmount(plan.amount, plan.portfolio.cashPct)) }}</span>
              </div>
            </li>
          </ul>
          <p v-if="executionStats.has(plan.id)" class="sub">
            已打卡 {{ executionStats.get(plan.id).count }} 次 · 累计实投 {{ amountFormat.format(executionStats.get(plan.id).total) }} {{ plan.currency }}
            <template v-if="executionStats.get(plan.id).totalSold > 0">
              · 累计卖出 {{ amountFormat.format(executionStats.get(plan.id).totalSold) }} {{ plan.currency }}
            </template>
          </p>
          <p v-if="executionStats.get(plan.id)?.totalShares > 0 || executionStats.get(plan.id)?.realizedPnl" class="sub plans-ledger-line">
            <template v-if="!plan.portfolio && executionStats.get(plan.id)?.totalShares > 0">
              持仓均价 {{ priceFormat.format(executionStats.get(plan.id).avgCost) }} {{ plan.currency }}
              · 累计 {{ sharesFormat.format(executionStats.get(plan.id).totalShares) }} 份
              <template v-if="planValuation(plan)">
                · 估算市值 {{ amountFormat.format(planValuation(plan).value) }} {{ plan.currency }}
                · 浮盈亏
                <strong :class="planValuation(plan).pnl >= 0 ? 'pnl-up' : 'pnl-down'">
                  {{ planValuation(plan).pnl >= 0 ? '+' : '' }}{{ amountFormat.format(planValuation(plan).pnl) }}
                  ({{ planValuation(plan).pct >= 0 ? '+' : '' }}{{ planValuation(plan).pct.toFixed(2) }}%)
                </strong>
              </template>
            </template>
            <template v-else-if="plan.portfolio && planValuation(plan)">
              组合估算市值 {{ amountFormat.format(planValuation(plan).value) }} {{ plan.currency }}
              · 浮盈亏
              <strong :class="planValuation(plan).pnl >= 0 ? 'pnl-up' : 'pnl-down'">
                {{ planValuation(plan).pnl >= 0 ? '+' : '' }}{{ amountFormat.format(planValuation(plan).pnl) }}
                ({{ planValuation(plan).pct >= 0 ? '+' : '' }}{{ planValuation(plan).pct.toFixed(2) }}%)
              </strong>
            </template>
            <template v-if="executionStats.get(plan.id)?.realizedPnl">
              <template v-if="executionStats.get(plan.id)?.totalShares > 0"> · </template>
              已落袋盈亏
              <strong :class="executionStats.get(plan.id).realizedPnl >= 0 ? 'pnl-up' : 'pnl-down'">
                {{ executionStats.get(plan.id).realizedPnl >= 0 ? '+' : '' }}{{ amountFormat.format(executionStats.get(plan.id).realizedPnl) }} {{ plan.currency }}
              </strong>
            </template>
          </p>
          <FundDisclosure v-if="!plan.portfolio && fundsByCode.has(plan.symbol)" :key="plan.symbol" :fund="fundsByCode.get(plan.symbol)" />
          <div class="plans-row plans-card-actions">
            <button type="button" class="btn" :disabled="pending" @click="openCheckin(plan)">已买入打卡</button>
            <button type="button" class="btn" :disabled="pending" @click="editPlan(plan)">编辑</button>
            <a class="btn" href="/" @click="sendPlanToCalculator(plan)">测算收益</a>
            <button type="button" class="btn" :disabled="pending" @click="togglePlan(plan)">{{ plan.active ? '暂停' : '恢复' }}</button>
            <button type="button" class="btn" :disabled="pending" @click="askToDelete(plan)">删除</button>
          </div>
          <form v-if="checkinPlanId === plan.id" class="plans-checkin-form" @submit.prevent="submitCheckin(plan)">
            <div v-if="plan.portfolio?.legs?.length" class="plans-row" role="group" aria-label="组合打卡方式">
              <button type="button" class="btn" :aria-pressed="checkinPortfolioAll" @click="setCheckinPortfolioMode(plan, true)">按组合比例一键买入</button>
              <button type="button" class="btn" :aria-pressed="!checkinPortfolioAll" @click="setCheckinPortfolioMode(plan, false)">单只标的买卖</button>
            </div>
            <div v-if="!checkinPortfolioAll" class="plans-row" role="group" aria-label="交易方向">
              <button type="button" class="btn" :aria-pressed="checkinSide === 'buy'" @click="checkinSide = 'buy'">买入定投</button>
              <button type="button" class="btn" :aria-pressed="checkinSide === 'sell'" @click="checkinSide = 'sell'">卖出 / 止盈</button>
            </div>
            <div v-if="plan.portfolio?.legs?.length && !checkinPortfolioAll" class="plans-field">
              <label :for="`checkin-leg-${plan.id}`">选择组合标的</label>
              <select :id="`checkin-leg-${plan.id}`" :value="checkinSymbol" @change="switchCheckinLeg(plan, $event.target.value)">
                <option v-for="leg in plan.portfolio.legs" :key="leg.symbol" :value="leg.symbol">
                  {{ leg.symbol }}<template v-if="leg.label"> · {{ leg.label }}</template>（{{ leg.weightPct }}%）
                </option>
              </select>
            </div>
            <label>{{ checkinSide === 'sell' ? `卖出金额 (${plan.currency})` : checkinPortfolioAll ? `组合本次总基数 (${plan.currency})` : `实投金额 (${plan.currency})` }} <input v-model="checkinAmount" type="number" step="0.01" min="0.01" max="1000000" required></label>
            <p v-if="plan.portfolio?.legs?.length && checkinPortfolioAll" class="sub">
              将按比例生成 {{ plan.portfolio.legs.map(leg => `${leg.symbol} ${amountFormat.format(legAllocatedAmount(checkinAmount, leg.weightPct))}`).join(' + ') }} {{ plan.currency }}
              <template v-if="plan.portfolio.cashPct > 0">（另有现金留存 {{ amountFormat.format(legAllocatedAmount(checkinAmount, plan.portfolio.cashPct)) }} {{ plan.currency }} 不记入买入）</template>
            </p>
            <label>{{ checkinSide === 'sell' ? '卖出日期' : '买入日期（默认今天，可选补记历史）' }} <input v-model="checkinDate" type="date" min="2000-01-01" :max="todayBeijingYmd()" required @change="checkinFetchedQuote = null"></label>
            <div v-if="(checkinPortfolioAll ? plan.portfolio?.legs?.some(leg => isCnFund(leg.symbol)) : isCnFund(plan.portfolio ? checkinSymbol : plan.symbol)) && checkinSide === 'buy'" class="plans-field">
              <span class="plans-field-label">买入时段（国内基金按 15:00 区分确认净值日）</span>
              <div class="plans-row" role="group" aria-label="买入时段">
                <button type="button" class="btn" :aria-pressed="checkinTiming === 'before15'" @click="checkinTiming = 'before15'; checkinFetchedQuote = null">15:00 前买入（当日净值）</button>
                <button type="button" class="btn" :aria-pressed="checkinTiming === 'after15'" @click="checkinTiming = 'after15'; checkinFetchedQuote = null">15:00 后买入（次交易日净值）</button>
              </div>
              <span class="sub">预计确认净值日：{{ computeExpectedNavDate(checkinTiming, checkinDate) }}。留空单价将由系统在净值公布后自动补录。</span>
            </div>
            <div v-if="!checkinPortfolioAll" class="plans-field">
              <label :for="`checkin-price-${plan.id}`">成交单价 / 净值（可选{{ isCnFund(plan.portfolio ? checkinSymbol : plan.symbol) && !isHistoricalCheckin ? '，当天买入建议留空等待自动补录' : '，用于计算均价与浮盈亏' }}）</label>
              <div class="plans-row">
                <input :id="`checkin-price-${plan.id}`" v-model="checkinPrice" type="number" step="any" min="0.0001" max="1000000" placeholder="如：512.30 或 2.3427" style="flex:1;min-width:140px">
                <button v-if="isQuoteFetchable(plan.portfolio ? checkinSymbol : plan.symbol)" type="button" class="btn" :disabled="fetchingPrice || pending" @click="fillLatestPrice(plan)">
                  {{ fetchingPrice ? '获取中…' : isHistoricalCheckin ? (isCnFund(plan.portfolio ? checkinSymbol : plan.symbol) ? '取该日净值' : '取该日收盘价') : (isCnFund(plan.portfolio ? checkinSymbol : plan.symbol) ? '取最新净值' : '取最新收盘价') }}
                </button>
              </div>
              <span v-if="checkinFetchedQuote" class="sub">
                已匹配{{ isCnFund(plan.portfolio ? checkinSymbol : plan.symbol) ? '单位净值' : '收盘价' }} {{ priceFormat.format(checkinFetchedQuote.price) }}（{{ checkinFetchedQuote.date }}）
              </span>
              <span v-else-if="!isHistoricalCheckin && quotesBySymbol[plan.portfolio ? checkinSymbol : plan.symbol]?.date" class="sub">
                参考{{ isCnFund(plan.portfolio ? checkinSymbol : plan.symbol) ? '单位净值' : '收盘价' }} {{ priceFormat.format(quotesBySymbol[plan.portfolio ? checkinSymbol : plan.symbol].price) }}（{{ quotesBySymbol[plan.portfolio ? checkinSymbol : plan.symbol].date }}）
              </span>
              <span v-if="previewShares != null" class="sub">预计折算 {{ sharesFormat.format(previewShares) }} 份</span>
            </div>
            <label>备注（可选） <input v-model="checkinNote" type="text" maxlength="100" placeholder="如：回撤加仓 / 常规扣款"></label>
            <div class="plans-row">
              <button type="submit" class="btn" :disabled="pending">确认打卡</button>
              <button type="button" class="btn" :disabled="pending" @click="checkinPlanId = null">取消</button>
            </div>
          </form>
        </article>
        <template v-if="feedbackArea === 'list'">
          <p v-if="error" role="alert">{{ error }}</p>
          <p v-if="status" role="status">{{ status }}</p>
        </template>
      </section>
      <dialog ref="deleteDialog" class="plans-panel plans-dialog" role="alertdialog"
        aria-labelledby="delete-plan-title" aria-describedby="delete-plan-note" @cancel.prevent="cancelDelete">
        <h2 id="delete-plan-title">删除 {{ deleting ? planDisplayTitle(deleting) : '' }} 计划？</h2>
        <p id="delete-plan-note">删除后无法恢复，也不会再安排这条计划的提醒。</p>
        <div class="plans-row">
          <button type="button" class="btn" autofocus @click="cancelDelete">取消</button>
          <button type="button" class="btn" @click="confirmDelete">确认删除</button>
        </div>
      </dialog>

      <section class="plans-panel" aria-labelledby="plans-form-title">
        <h2 id="plans-form-title">{{ editing ? `编辑 ${planDisplayTitle(editing)} 计划` : '新建计划' }}</h2>
        <form novalidate @submit.prevent="submitPlan">
          <fieldset :disabled="pending" aria-labelledby="plans-form-title">
            <div class="plans-row plans-mode-row" role="group" aria-label="计划类型">
              <button type="button" class="btn" :aria-pressed="!isPortfolioForm" @click="form.mode = 'single'">单只标的</button>
              <button type="button" class="btn" :aria-pressed="isPortfolioForm" @click="form.mode = 'portfolio'; form.currency = 'CNY'">组合计划（多标的按比例）</button>
            </div>
            <div class="plans-fields">
              <template v-if="!isPortfolioForm">
                <div class="plans-field fund-presets">
                  <label for="plan-fund">常用基金</label>
                  <select id="plan-fund" :value="selectedFund?.code ?? ''" @change="chooseFund">
                    <option value="">手动输入</option>
                    <option v-for="fund in fundPresets" :key="fund.code" :value="fund.code">{{ fund.code }} · {{ fund.name }}</option>
                  </select>
                  <p v-if="selectedFund?.listed" class="sub">场内 ETF，通过券商账户交易，佣金以券商为准。</p>
                  <p v-else-if="selectedFund" class="sub">{{ selectedFund.purchase }}</p>
                  <FundDisclosure v-if="selectedFund" :key="selectedFund.code" :fund="selectedFund" />
                </div>
                <label>标的代码 <input ref="symbolField" v-model="form.symbol" type="text" required autocapitalize="characters" spellcheck="false" placeholder="如 QQQ 或 021000"></label>
              </template>
              <div v-else class="plans-field fund-presets plans-mix-box" role="region" aria-label="组合标的与权重配置">
                <div class="plans-checkins-head">
                  <strong>组合配置（统一管理、合并为 1 条推送）</strong>
                  <button v-if="form.portfolioLegs.length < 6" type="button" class="btn plans-mini-btn" @click="addPortfolioLeg">+ 添加标的</button>
                </div>
                <div class="plans-portfolio-head" aria-hidden="true">
                  <span>标的代码</span>
                  <span>名称（可选）</span>
                  <span>权重</span>
                  <span>分配金额</span>
                  <span></span>
                </div>
                <div v-for="(leg, idx) in form.portfolioLegs" :key="idx" class="plans-portfolio-row">
                  <input v-model="leg.symbol" type="text" autocapitalize="characters" spellcheck="false" aria-label="组合标的代码" placeholder="代码如 021000">
                  <input v-model="leg.label" type="text" maxlength="24" aria-label="组合标的名称" placeholder="备注名称">
                  <label class="plans-weight-field">
                    <input v-model="leg.weightPct" type="number" step="0.1" min="0.1" max="100" aria-label="组合权重百分比">
                    <span>%</span>
                  </label>
                  <span class="sub plans-leg-amt">→ {{ form.currency }} {{ amountFormat.format(legAllocatedAmount(form.amount, leg.weightPct)) }}</span>
                  <button v-if="form.portfolioLegs.length > 1" type="button" class="btn plans-mini-btn plans-leg-del" @click="removePortfolioLeg(idx)">移除</button>
                  <span v-else></span>
                </div>
                <p class="sub" style="margin:2px 0 0">
                  股票权重合计 {{ portfolioWeightSum }}% · 现金留存 {{ portfolioCashPct }}%（{{ form.currency }} {{ amountFormat.format(legAllocatedAmount(form.amount, portfolioCashPct)) }}，不建定投计划，留作现金储备）
                </p>
              </div>
              <label>{{ isPortfolioForm ? '组合每次总投入' : '每次金额' }} <input v-model="form.amount" type="text" required inputmode="decimal" placeholder="100.00" @input="onAmountInput"></label>
              <label v-if="!editing">初始本金（试算/建仓参考） <input v-model="initialPrincipalInput" type="number" step="0.01" min="0" max="10000000" inputmode="decimal" placeholder="可选，如 100000"></label>
              <label v-if="form.frequency !== 'monthly'">等效月定投预算 <input :value="monthlyBudgetInput" type="text" inputmode="decimal" placeholder="如 4000" @input="onMonthlyBudgetInput"></label>
              <div class="plans-field">
                <label for="plan-currency">币种</label>
                <select id="plan-currency" v-model="form.currency"><option value="USD">USD 美元</option><option value="CNY">CNY 人民币</option></select>
              </div>
              <div class="plans-field">
                <label for="plan-frequency">频率</label>
                <select id="plan-frequency" v-model="form.frequency" @change="changeFrequency">
                  <option value="monthly">每月</option>
                  <option value="weekly">每周</option>
                  <option value="daily">每个交易日</option>
                </select>
              </div>
              <div v-if="form.frequency === 'weekly'" class="plans-field">
                <label for="plan-weekday">每周星期</label>
                <select id="plan-weekday" key="weekly" v-model.number="form.day">
                  <option v-for="(name, index) in weekdays" :key="name" :value="index + 1">星期{{ name }}</option>
                </select>
              </div>
              <div v-else-if="form.frequency === 'monthly'" class="plans-field">
                <label for="plan-monthday">每月日期</label>
                <select id="plan-monthday" key="monthly" v-model.number="form.day" aria-describedby="month-end-note">
                  <option v-for="day in 31" :key="day" :value="day">{{ day }} 日</option>
                </select>
              </div>
              <label>提醒时间 <input v-model="form.time" type="time" required></label>
            </div>
            <p v-if="form.frequency === 'monthly'" id="month-end-note" class="sub">当月没有所选日期时，将在月末提醒。</p>
            <p v-else-if="form.frequency === 'daily'" id="daily-note" class="sub">将在每个美股交易日按北京时间提醒，遇周末和美股休市日自动顺延。</p>
            <p v-if="fundLimitWarning" class="plans-limit-warn" role="status">{{ fundLimitWarning }}</p>

            <div v-if="formProjection" class="plans-projection-box" aria-label="该计划预计收益预估">
              <div class="plans-checkins-head">
                <strong>该计划预计收益（按月复利）</strong>
                <div class="plans-row">
                  <label class="plans-check-inline" style="font-size:12px">
                    <span>预期年化</span>
                    <input v-model="previewRate" type="number" min="-10" max="30" step="0.5" aria-label="预估预期年化收益率" class="plans-mini-input">
                    <span>%</span>
                  </label>
                  <div class="plans-row" role="group" aria-label="预估年限">
                    <button v-for="y in previewHorizonYears" :key="y" type="button" class="btn plans-mini-btn" :aria-pressed="previewYears === y" @click="previewYears = y">{{ y }}年</button>
                  </div>
                </div>
              </div>
              <p class="sub" style="margin:4px 0">
                等效月投 {{ amountFormat.format(formProjection.monthly) }} {{ form.currency }} · 基金参考年费率 {{ formProjection.feePct }}% · 净年化 {{ formProjection.main.netRatePct.toFixed(2) }}%
                <template v-if="!editing && parsedInitialPrincipal > 0">
                  · 含初始本金 {{ amountFormat.format(parsedInitialPrincipal) }} {{ form.currency }}
                  <template v-if="isPortfolioForm">
                    （{{ form.portfolioLegs.filter(l => l.symbol.trim() && Number(l.weightPct) > 0).map(l => `${l.label || l.symbol.trim().toUpperCase()} ${amountFormat.format(legAllocatedAmount(parsedInitialPrincipal, l.weightPct))}`).join(' · ') }}<template v-if="portfolioCashPct > 0"> · 现金 {{ amountFormat.format(legAllocatedAmount(parsedInitialPrincipal, portfolioCashPct)) }}</template>）
                  </template>
                </template>
                <label v-if="editing && editingHoldingValue > 0" class="plans-check-inline" style="margin-left:8px">
                  <input v-model="includeCurrentHolding" type="checkbox">
                  <span>计入当前持仓（{{ amountFormat.format(editingHoldingValue) }} {{ form.currency }}）</span>
                </label>
              </p>
              <div class="plans-projection-main">
                <div>
                  <small>{{ formProjection.main.years }} 年后预计市值</small>
                  <strong>{{ formatCompactMoney(formProjection.main.value, form.currency) }}</strong>
                </div>
                <div>
                  <small>累计投入本金</small>
                  <strong>{{ formatCompactMoney(formProjection.main.principal, form.currency) }}</strong>
                </div>
                <div>
                  <small>预计投资收益</small>
                  <strong :class="formProjection.main.gain >= 0 ? 'pnl-up' : 'pnl-down'">
                    {{ formProjection.main.gain >= 0 ? '+' : '' }}{{ formatCompactMoney(formProjection.main.gain, form.currency) }}
                  </strong>
                </div>
                <div>
                  <small>本金倍数</small>
                  <strong>{{ formProjection.main.multiple.toFixed(2) }}x</strong>
                </div>
              </div>
              <div class="plans-row plans-projection-foot">
                <span class="sub">
                  <template v-for="(item, idx) in formProjection.horizons" :key="item.years">
                    <template v-if="idx > 0"> · </template>{{ item.years }}年 {{ formatCompactMoney(item.value, form.currency) }}
                  </template>
                </span>
                <a class="btn" href="/" @click="sendFormToCalculator">带入计算器看完整历史回测 →</a>
              </div>
            </div>
            <div class="plans-dip-row">
              <label class="plans-check-inline">
                <input v-model="form.notifyQuote" type="checkbox">
                <span>推送附带最新交易日涨跌（含日期）</span>
              </label>
            </div>
            <div class="plans-dip-row">
              <label class="plans-check-inline">
                <input v-model="form.dipEnabled" type="checkbox">
                <span>到点推送附带回撤加仓提示</span>
              </label>
              <template v-if="form.dipEnabled">
                <span>距近1年高点回撤达</span>
                <input v-model="form.dipThreshold" type="number" min="5" max="80" step="1" aria-label="回撤加仓触发阈值百分比" class="plans-mini-input">
                <span>% 时提示 ×</span>
                <input v-model="form.dipMultiplier" type="number" min="1.1" max="5" step="0.1" aria-label="回撤加仓倍数" class="plans-mini-input">
                <span>倍</span>
              </template>
            </div>
            <div class="plans-row">
              <button class="btn" type="submit">{{ editing ? '保存修改' : '创建计划' }}</button>
              <button v-if="editing" class="btn" type="button" @click="cancelEdit">取消</button>
            </div>
          </fieldset>
        </form>
        <div v-if="pendingInitialCheckin" class="plans-mix-box" role="region" aria-label="首笔建仓打卡提示">
          <div class="plans-checkins-head">
            <strong>是否将初始本金 {{ amountFormat.format(pendingInitialCheckin.amount) }} {{ pendingInitialCheckin.currency }} 记入首笔实盘建仓？</strong>
            <button type="button" class="btn plans-mini-btn" :disabled="pending" @click="dismissInitialPrincipalCheckin">仅作试算，跳过</button>
          </div>
          <p class="sub" style="margin:0">
            对应计划：{{ pendingInitialCheckin.label }}。
            <template v-if="pendingInitialCheckin.portfolio?.legs?.length">
              将按权重拆分为 {{ pendingInitialCheckin.portfolio.legs.map(l => `${l.symbol} ${amountFormat.format(legAllocatedAmount(pendingInitialCheckin.amount, l.weightPct))}`).join(' + ') }} {{ pendingInitialCheckin.currency }}
              <template v-if="pendingInitialCheckin.portfolio.cashPct > 0">（现金留存 {{ amountFormat.format(legAllocatedAmount(pendingInitialCheckin.amount, pendingInitialCheckin.portfolio.cashPct)) }} {{ pendingInitialCheckin.currency }} 不记入买入）</template>。
            </template>
          </p>
          <div v-if="pendingInitialCheckin.portfolio ? pendingInitialCheckin.portfolio.legs.some(l => isCnFund(l.symbol)) : isCnFund(pendingInitialCheckin.symbol)" class="plans-row">
            <button type="button" class="btn" :aria-pressed="initialCheckinTiming === 'before15'" @click="initialCheckinTiming = 'before15'">15:00 前买入（当日净值）</button>
            <button type="button" class="btn" :aria-pressed="initialCheckinTiming === 'after15'" @click="initialCheckinTiming = 'after15'">15:00 后买入（次交易日净值）</button>
          </div>
          <div v-if="!pendingInitialCheckin.portfolio" class="plans-row">
            <input v-model="initialCheckinPrice" type="number" step="any" min="0.0001" max="1000000" aria-label="首笔建仓单价" placeholder="成交单价/净值（可选，留空自动补录）" class="plans-mini-input" style="width:240px">
          </div>
          <div class="plans-row">
            <button type="button" class="btn" :disabled="pending" @click="recordInitialPrincipalCheckin">记入首笔实盘建仓</button>
          </div>
        </div>
        <template v-if="feedbackArea === 'form'">
          <p v-if="error" role="alert">{{ error }}</p>
          <p v-if="status" role="status">{{ status }}</p>
        </template>
      </section>

      <section v-if="executions.length || plans.length" class="plans-panel" aria-labelledby="checkins-title">
        <div class="plans-checkins-head">
          <h2 id="checkins-title">实盘打卡记录</h2>
          <div class="plans-row">
            <button v-if="pendingNavCount > 0" type="button" class="btn" :disabled="syncingPendingNav || pending" @click="syncPendingNavsNow">
              {{ syncingPendingNav ? '检查中…' : `检查待补录净值 (${pendingNavCount})` }}
            </button>
            <select v-if="checkinFilterOptions.length > 1" v-model="checkinFilter" aria-label="按计划筛选打卡记录" class="plans-filter-select">
              <option value="all">全部计划</option>
              <option v-for="[id, label] in checkinFilterOptions" :key="id" :value="id">{{ label }}</option>
            </select>
            <button type="button" class="btn" @click="showCsvImport = !showCsvImport">{{ showCsvImport ? '收起导入' : '批量导入 CSV' }}</button>
            <button v-if="executions.length" type="button" class="btn" :disabled="exportingCsv" @click="exportCheckinsCsv">{{ exportingCsv ? '导出中…' : '导出 CSV' }}</button>
          </div>
        </div>
        <div v-if="showCsvImport" class="plans-import-box">
          <p class="sub">每行格式：<code>日期,标的,金额,单价(可选),方向(买入/卖出),备注(可选)</code>，或直接导入本页导出的 CSV 文件（需先建好对应标的的计划）。</p>
          <div class="plans-row">
            <label class="btn" style="cursor:pointer">选择 CSV 文件<input type="file" accept=".csv,text/csv,text/plain" style="display:none" @change="handleCsvFile"></label>
          </div>
          <textarea v-model="csvImportText" rows="5" aria-label="CSV 批量导入内容" placeholder="2026-10-15,021000,200,1.95,买入,补记历史&#10;2026-11-01,QQQ,500,500,买入,定投"></textarea>
          <div class="plans-row">
            <button type="button" class="btn" :disabled="importingCsv || pending" @click="submitCsvImport">{{ importingCsv ? '导入中…' : '开始导入' }}</button>
            <button type="button" class="btn" @click="showCsvImport = false">取消</button>
          </div>
        </div>
        <p v-if="!executions.length && !showCsvImport" class="sub">暂无打卡记录，可在上方计划卡片点击「已买入打卡」或点「批量导入 CSV」。</p>
        <article v-for="exec in displayedExecutions" :key="exec.id" class="plans-exec-row">
          <div class="plans-row" style="justify-content: space-between;">
            <div>
              <span v-if="exec.side === 'sell'" class="plans-badge plans-badge-sell">卖出</span>
              <strong>{{ exec.symbol }}</strong> · {{ amountFormat.format(exec.amount) }} {{ exec.currency }}
              <span v-if="exec.unitPrice" class="sub">
                · 单价 {{ priceFormat.format(exec.unitPrice) }} · {{ sharesFormat.format(exec.shares) }} 份<template v-if="exec.navDate">（{{ exec.navDate }} 净值）</template>
              </span>
              <span v-else-if="exec.navDate" class="plans-badge">待自动补录 {{ exec.navDate }} 净值</span>
              <span class="sub"> · {{ dateFormat.format(exec.executedAt) }}</span>
              <span v-if="exec.note" class="sub"> · {{ exec.note }}</span>
            </div>
            <div class="plans-row">
              <button type="button" class="btn" :disabled="pending" @click="startEditExecutionPrice(exec)">{{ exec.unitPrice ? '改净值' : '补录净值' }}</button>
              <button type="button" class="btn" :disabled="pending" @click="deleteExecution(exec)">撤销</button>
            </div>
          </div>
          <form v-if="editingExecId === exec.id" class="plans-row plans-inline-edit" @submit.prevent="submitEditExecutionPrice(exec)">
            <input v-model="editingExecPrice" type="number" step="any" min="0.0001" max="1000000" aria-label="补录成交单价或净值" placeholder="输入确认单价/净值" required>
            <button type="submit" class="btn" :disabled="pending">保存</button>
            <button type="button" class="btn" :disabled="pending" @click="editingExecId = null">取消</button>
          </form>
        </article>
        <div v-if="filteredExecutions.length > visibleLimit || hasMoreExecutions" class="plans-row" style="margin-top: 12px;">
          <button type="button" class="btn" :disabled="pending" @click="showMoreExecutions">加载更多</button>
        </div>
        <template v-if="feedbackArea === 'checkins'">
          <p v-if="error" role="alert">{{ error }}</p>
          <p v-if="status" role="status">{{ status }}</p>
        </template>
      </section>

      <section class="plans-panel" aria-labelledby="bark-title">
        <h2 id="bark-title">通知渠道</h2>
        <p>
          Bark：{{ barkConfigured ? '已配置' : '未配置' }} ·
          Webhook（飞书 / 钉钉 / 自定义）：{{ webhookConfigured ? '已配置' : '未配置' }}
        </p>
        <button class="btn" type="button" :disabled="!anyNotifyConfigured || pending" @click="sendTest">{{ webhookConfigured ? '发送测试通知' : '发送 Bark 测试通知' }}</button>
        <template v-if="feedbackArea === 'bark'">
          <p v-if="error" role="alert">{{ error }}</p>
          <p v-if="status" role="status">{{ status }}</p>
        </template>
      </section>
    </template>
  </main>
</template>

<style scoped>
.plans-page { max-width: 760px; }
.plans-page h2 { font-size: 17px; margin: 0 0 12px; }
.plans-page h3 { font-size: 16px; margin: 0; }
.plans-page p { overflow-wrap: anywhere; }
.plans-panel {
  background: var(--surface-1);
  border: 1px solid var(--border);
  border-radius: 12px;
  padding: 16px;
  margin-top: 16px;
}
.plans-overview {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(150px, 1fr));
  gap: 12px;
}
.plans-overview small, .plans-overview strong { display: block; }
.plans-overview small { color: var(--text-secondary); font-size: 12px; }
.plans-overview strong { margin-top: 4px; font: 600 15px var(--font-mono); }
.plans-panel article { border-top: 1px solid var(--border); padding: 14px 0; }
.plans-panel article:last-child { padding-bottom: 0; }
.plans-panel p { margin: 8px 0; }
.plans-dialog { color: var(--text-primary); margin: auto; max-width: calc(100% - 32px); }
.plans-dialog::backdrop { background: rgb(0 0 0 / 55%); }
.plans-row { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.plans-checkins-head { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 8px; margin-bottom: 8px; }
.plans-checkins-head h2 { margin: 0; }
.plans-filter-select {
  font: inherit;
  font-size: 13px;
  background: var(--field);
  color: var(--text-primary);
  border: 1px solid var(--border);
  border-radius: 8px;
  padding: 5px 8px;
  min-height: 32px;
}
.plans-badge { color: var(--text-secondary); font-size: 12px; border: 1px solid var(--border); border-radius: 999px; padding: 2px 8px; }
.plans-badge-sell { color: #b64c45; border-color: rgba(182, 76, 69, 0.45); margin-right: 4px; }
.plans-holdings { display: grid; gap: 10px; margin-top: 14px; padding-top: 12px; border-top: 1px solid var(--border); }
.plans-holding-head { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: baseline; gap: 6px; font-size: 13px; margin-bottom: 4px; }
.plans-bar-track { height: 6px; border-radius: 999px; background: var(--gridline); overflow: hidden; }
.plans-bar-fill { height: 100%; border-radius: 999px; background: var(--series-1); }
.plans-equity-chart { margin-top: 14px; padding-top: 12px; border-top: 1px solid var(--border); }
.plans-dip-row { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; margin: 10px 0 12px; font-size: 13px; }
.plans-check-inline { display: inline-flex; align-items: center; gap: 6px; cursor: pointer; }
.plans-mini-input {
  width: 68px;
  font: inherit;
  background: var(--field);
  color: var(--text-primary);
  border: 1px solid var(--border);
  border-radius: 6px;
  padding: 4px 6px;
}
.plans-mini-btn { padding: 3px 8px; font-size: 12px; min-height: 28px; }
.plans-mini-btn[aria-pressed="true"] {
  background: var(--text-primary);
  color: var(--page);
  border-color: var(--text-primary);
}
.plans-limit-warn {
  margin: 8px 0;
  padding: 8px 10px;
  border-radius: 8px;
  border: 1px solid rgba(182, 76, 69, 0.4);
  background: rgba(182, 76, 69, 0.08);
  color: #b64c45;
  font-size: 13px;
}
.plans-projection-box {
  margin: 12px 0;
  padding: 12px;
  border: 1px solid var(--border);
  border-radius: 10px;
  background: var(--field);
}
.plans-projection-main {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(125px, 1fr));
  gap: 10px;
  margin: 10px 0;
}
.plans-projection-main small, .plans-projection-main strong { display: block; }
.plans-projection-main small { color: var(--text-secondary); font-size: 12px; }
.plans-projection-main strong { margin-top: 2px; font: 600 15px var(--font-mono); }
.plans-projection-foot { justify-content: space-between; margin-top: 6px; padding-top: 8px; border-top: 1px solid var(--border); }
.plans-mix-box {
  margin: 10px 0 14px;
  padding: 12px;
  border: 1px solid var(--border);
  border-radius: 10px;
  background: var(--field);
  display: grid;
  gap: 8px;
}
.plans-mode-row { margin-bottom: 12px; }
.plans-mode-row .btn[aria-pressed="true"] {
  background: var(--text-primary);
  color: var(--page);
  border-color: var(--text-primary);
}
.plans-card-head {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  align-items: center;
  gap: 8px;
  margin-bottom: 6px;
}
.plans-ratio-tag { font: 500 12px var(--font-mono); }
.plans-card-meta { margin: 4px 0 8px !important; font-size: 14px; }
.plans-card-meta strong { font-family: var(--font-mono); }
.plans-card-actions { margin-top: 10px; }
.plans-portfolio-legs {
  margin: 8px 0 10px;
  padding: 8px 12px;
  list-style: none;
  border: 1px solid var(--border);
  border-radius: 10px;
  background: var(--field);
  display: grid;
  gap: 6px;
  font-size: 13px;
}
.plans-portfolio-leg {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  justify-content: space-between;
  gap: 6px 12px;
  padding-bottom: 6px;
  border-bottom: 1px solid var(--border);
}
.plans-portfolio-leg:last-child { padding-bottom: 0; border-bottom: 0; }
.plans-leg-name { display: inline-flex; flex-wrap: wrap; align-items: baseline; gap: 6px; }
.plans-leg-right { display: inline-flex; flex-wrap: wrap; align-items: baseline; gap: 8px; margin-left: auto; }
.plans-leg-pct {
  font: 500 12px var(--font-mono);
  color: var(--text-secondary);
  min-width: 38px;
  text-align: right;
}
.plans-leg-amt { font: 600 13px var(--font-mono); white-space: nowrap; }
.plans-leg-pos { font-size: 12px; }
.plans-portfolio-head,
.plans-portfolio-row {
  display: grid;
  grid-template-columns: minmax(82px, 1fr) minmax(90px, 1.1fr) 90px minmax(92px, auto) 56px;
  align-items: center;
  gap: 8px;
}
.plans-portfolio-head {
  font-size: 12px;
  color: var(--text-secondary);
  padding: 0 2px;
}
.plans-weight-field {
  display: inline-flex !important;
  align-items: center;
  gap: 4px;
}
.plans-weight-field input { width: 100%; min-width: 0; }
@media (max-width: 560px) {
  .plans-portfolio-head { display: none; }
  .plans-portfolio-row {
    grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
    padding: 8px;
    border: 1px solid var(--border);
    border-radius: 8px;
    background: var(--surface-1);
  }
  .plans-portfolio-row .plans-leg-amt { justify-self: end; }
  .plans-portfolio-row .plans-leg-del { grid-column: 1 / -1; justify-self: end; }
}
.plans-import-box {
  margin: 10px 0 14px;
  padding: 12px;
  border: 1px solid var(--border);
  border-radius: 8px;
  display: grid;
  gap: 8px;
}
.plans-import-box textarea {
  width: 100%;
  box-sizing: border-box;
  font: 13px/1.5 var(--font-mono);
  background: var(--field);
  color: var(--text-primary);
  border: 1px solid var(--border);
  border-radius: 8px;
  padding: 8px;
  resize: vertical;
}
.plans-field-label { font-size: 13px; }
.plans-inline-edit { margin-top: 8px; }
.plans-inline-edit input {
  font: inherit;
  background: var(--field);
  color: var(--text-primary);
  border: 1px solid var(--border);
  border-radius: 8px;
  padding: 5px 8px;
  min-width: 140px;
}
.plans-checkin-form .btn[aria-pressed="true"] {
  background: var(--text-primary);
  color: var(--page);
  border-color: var(--text-primary);
}
.plans-ledger-line { font-variant-numeric: tabular-nums; }
.pnl-up { color: #28754f; }
.pnl-down { color: #b64c45; }
.plans-muted { color: var(--text-secondary); }
.plans-checkin-form {
  margin-top: 10px;
  padding: 10px;
  border: 1px solid var(--border);
  border-radius: 8px;
  display: grid;
  gap: 8px;
}
.plans-checkin-form label { display: grid; gap: 4px; font-size: 13px; }
.plans-checkin-form input {
  font: inherit;
  background: var(--field);
  color: var(--text-primary);
  border: 1px solid var(--border);
  border-radius: 8px;
  padding: 6px 8px;
  box-sizing: border-box;
  min-width: 0;
}
.plans-fields { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; margin-bottom: 12px; }
.fund-presets { grid-column: 1 / -1; }
.fund-presets p { margin: 0; }
.plans-field { display: grid; gap: 4px; min-width: 0; }
.plans-fields label { display: grid; gap: 4px; min-width: 0; font-size: 13px; }
.plans-fields :is(input, select) {
  font: inherit;
  font-size: 16px;
  background: var(--field);
  color: var(--text-primary);
  border: 1px solid var(--border);
  border-radius: 8px;
  padding: 6px 8px;
  width: 100%;
  min-width: 0;
  min-height: 36px;
}
fieldset { border: 0; padding: 0; margin: 0; min-width: 0; }
.btn:disabled { cursor: not-allowed; opacity: 0.55; }
a.btn { text-decoration: none; }
@media (max-width: 360px) { .plans-fields { grid-template-columns: minmax(0, 1fr); } }
</style>
