import { planFields, validationError } from '../core/plan-form.js';
import { computed, nextTick, ref } from 'vue';
import {
  extractFundDailyLimit,
  fromMonthlyEquivalent,
  mapSymbolToCalcIdx,
  projectPlanCompounding,
  resolvePlanFeePct,
  PERIODS_PER_YEAR as periodsPerYear,
  toMonthlyEquivalent,
} from '../core/plan-projection.js';
import { fundPresets } from '../data/fund-disclosures.js';
import { consumePlanDraft, consumePlanSelection, parsePlanSymbol, storeCalcDraft } from '../data/market-plan.js';
import { amountFormat, fundsByCode, isCnFund, legAllocatedAmount, planDisplayTitle } from './planDisplay.js';
import { computeExpectedNavDate, defaultTradeTiming, todayBeijingYmd } from './planDates.js';

export function usePlanEditor({
  pending, feedbackArea, status, error, mutate, savePlan, postPlanCheckinEntries,
  calcDefaults, executionStats, planValuation,
}) {
  const editing = ref(null);
  const symbolField = ref(null);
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
  const editingHoldingValue = computed(() => {
    if (!editing.value) return 0;
    const val = planValuation(editing.value);
    if (val && val.value > 0) return val.value;
    const stat = executionStats.value.get(editing.value.id);
    return stat?.pricedAmount > 0 ? stat.pricedAmount : (stat?.total || 0);
  });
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
  function resetForm() {
    form.value = newPlan();
    previousFrequency.value = form.value.frequency;
    monthlyBudgetInput.value = '';
    initialPrincipalInput.value = '';
    editing.value = null;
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
  function chooseFund(event) {
    const fund = fundsByCode.get(event.target.value);
    form.value.symbol = fund?.code ?? '';
    if (fund) form.value.currency = 'CNY';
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
    error.value = validationError(payload, rawAmount, form.value);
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

  async function restoreDraft() {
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
        currency: draft.currency === 'USD' ? 'USD' : draftSymbol.currency,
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
  }

  return {
    editing, form, symbolField, monthlyBudgetInput, initialPrincipalInput, parsedInitialPrincipal,
    pendingInitialCheckin, initialCheckinTiming, initialCheckinPrice, previewRate, previewYears,
    previewHorizonYears, includeCurrentHolding, isPortfolioForm, portfolioWeightSum, portfolioCashPct,
    selectedFund, editingHoldingValue, fundLimitWarning, formProjection, onAmountInput,
    onMonthlyBudgetInput, changeFrequency, chooseFund, addPortfolioLeg, removePortfolioLeg,
    sendFormToCalculator, cancelEdit, submitPlan, dismissInitialPrincipalCheckin, recordInitialPrincipalCheckin,
    editPlan, resetForm, restoreDraft,
  };
}
