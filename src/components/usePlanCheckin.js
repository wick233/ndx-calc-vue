import { computed, ref, watch } from 'vue';
import { amountFormat, sharesFormat, isCnFund, isUsTicker, legAllocatedAmount } from './planDisplay.js';
import { computeExpectedNavDate, defaultTradeTiming, shiftYmd, todayBeijingYmd } from './planDates.js';

export function usePlanCheckin({
  endpoint, quotesBySymbol, fetchLatestClose, feedbackArea, error, mutate, postPlanCheckinEntries,
}) {
  const fetchingPrice = ref(false);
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
  const isHistoricalCheckin = computed(() => Boolean(checkinDate.value && checkinDate.value < todayBeijingYmd()));
  const previewShares = computed(() => {
    const amt = Number(checkinAmount.value);
    const price = Number(checkinPrice.value);
    if (!Number.isFinite(amt) || amt <= 0 || !Number.isFinite(price) || price <= 0) return null;
    return amt / price;
  });
  // Ignore late quotes after switching plans, legs, dates, or entering a manual price.
  let quoteRequest = 0;
  watch([checkinPlanId, checkinSymbol, checkinPortfolioAll, checkinDate, checkinTiming, checkinPrice], () => {
    quoteRequest++;
    fetchingPrice.value = false;
    checkinFetchedQuote.value = null;
  }, { flush: 'sync' });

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
      return Number.isFinite(price) && price > 0 && data.date ? { price, date: data.date, source: data.source || 'eastmoney' } : null;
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
      if (Number.isFinite(close) && close > 0 && date) return { price: close, date, source: 'top100' };
    }
    return null;
  }

  async function fillLatestPrice(plan) {
    if (fetchingPrice.value) return;
    const targetSymbol = plan.portfolio ? checkinSymbol.value : plan.symbol;
    if (!targetSymbol) return;
    const requestId = ++quoteRequest;
    fetchingPrice.value = true;
    feedbackArea.value = 'list';
    error.value = '';
    try {
      if (isHistoricalCheckin.value) {
        const targetDate = isCnFund(targetSymbol)
          ? computeExpectedNavDate(checkinTiming.value, checkinDate.value)
          : checkinDate.value;
        const hist = await fetchHistoricalClose(targetSymbol, targetDate);
        if (requestId !== quoteRequest) return;
        if (hist?.unmatched) {
          checkinFetchedQuote.value = null;
          error.value = `${hist.requestedDate} 净值暂未公布（当前最新至 ${hist.latestDate || '未知'}），可留空等待自动补录。`;
        } else if (hist?.price) {
          checkinPrice.value = String(hist.price);
          checkinFetchedQuote.value = { ...hist, isHistorical: true };
        } else {
          checkinFetchedQuote.value = null;
          error.value = `暂未获取到 ${targetSymbol} 在 ${targetDate} 的${isCnFund(targetSymbol) ? '净值' : '收盘价'}，可手动填写。`;
        }
        return;
      }
      const quote = await fetchLatestClose(targetSymbol);
      if (requestId !== quoteRequest) return;
      if (quote?.price) {
        checkinPrice.value = String(quote.price);
        checkinFetchedQuote.value = null;
      } else {
        error.value = `暂未获取到 ${targetSymbol} 的最新${isCnFund(targetSymbol) ? '净值' : '收盘价'}，可手动填写。`;
      }
    } catch {
      if (requestId !== quoteRequest) return;
      error.value = `暂未获取到 ${targetSymbol} 的${isCnFund(targetSymbol) ? '净值' : '收盘价'}，可手动填写。`;
    } finally {
      if (requestId === quoteRequest) fetchingPrice.value = false;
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
        const added = await postPlanCheckinEntries(plan.id, { items });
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
      const [execution] = await postPlanCheckinEntries(plan.id, body);
      checkinPlanId.value = null;
      const actionLabel = execution.side === 'sell' ? '卖出' : '买入';
      if (execution.shares) {
        return `已记录 ${targetSymbol} 实盘${actionLabel} ${amountFormat.format(execution.amount)} ${plan.currency}（折算 ${sharesFormat.format(execution.shares)} 份）。`;
      }
      if (execution.navDate) {
        return `已记录 ${targetSymbol} 实盘${actionLabel} ${amountFormat.format(execution.amount)} ${plan.currency}，将于 ${execution.navDate} 净值公布后自动补录份额。`;
      }
      return `已记录 ${targetSymbol} 实盘${actionLabel} ${amountFormat.format(execution.amount)} ${plan.currency}。`;
    }, '无法记录打卡，请稍后重试。');
  }

  return {
    checkinPlanId, checkinSide, checkinSymbol, checkinPortfolioAll, checkinAmount, checkinDate,
    checkinPrice, checkinTiming, checkinNote, checkinFetchedQuote, fetchingPrice, isHistoricalCheckin,
    previewShares, setCheckinPortfolioMode, switchCheckinLeg, fillLatestPrice, submitCheckin,
    openCheckin,
  };
}
