const DAY_MS = 86_400_000;
export const XIRR_MIN_SPAN_DAYS = 30;
export const XIRR_SHORT_SPAN_DAYS = 90;
export const XIRR_SHORT_WEIGHTED_DAYS = 45;

export function latestUsdCnyRate(fxData) {
  const closes = fxData?.closes;
  if (Array.isArray(closes)) {
    for (let i = closes.length - 1; i >= 0; i--) {
      if (Number.isFinite(closes[i]) && closes[i] > 1 && closes[i] < 20) return closes[i];
    }
  }
  return 7.2;
}

/**
 * Computes money-weighted annualized return (XIRR) for irregular cashflows.
 * Each item: { time: number (ms), amount: number (negative for buys/outflows, positive for sells/terminal value) }.
 * Returns annualized rate as a decimal (e.g. 0.15 for 15%), or null when undefined / span < minDays (default 30 days).
 */
export function computeXirr(cashflows, { minDays = XIRR_MIN_SPAN_DAYS } = {}) {
  if (!Array.isArray(cashflows) || cashflows.length < 2) return null;
  const clean = cashflows
    .filter(cf => Number.isFinite(cf?.time) && Number.isFinite(cf?.amount) && Math.abs(cf.amount) > 1e-8)
    .sort((a, b) => a.time - b.time);
  if (clean.length < 2) return null;
  const hasNeg = clean.some(cf => cf.amount < 0);
  const hasPos = clean.some(cf => cf.amount > 0);
  if (!hasNeg || !hasPos) return null;
  const t0 = clean[0].time;
  const tEnd = clean[clean.length - 1].time;
  const minSpanDays = Number.isFinite(minDays) && minDays > 0 ? minDays : XIRR_MIN_SPAN_DAYS;
  if ((tEnd - t0) < minSpanDays * DAY_MS) return null;

  const years = clean.map(cf => (cf.time - t0) / (365 * DAY_MS));
  const npv = rate => {
    let sum = 0;
    const base = 1 + rate;
    for (let i = 0; i < clean.length; i++) {
      sum += clean[i].amount / Math.pow(base, years[i]);
    }
    return sum;
  };

  let lo = -0.95;
  let hi = 5;
  let fLo = npv(lo);
  let fHi = npv(hi);
  if (!Number.isFinite(fLo) || !Number.isFinite(fHi) || fLo * fHi > 0) return null;
  for (let i = 0; i < 64; i++) {
    const mid = (lo + hi) / 2;
    const fMid = npv(mid);
    if (!Number.isFinite(fMid)) return null;
    if (Math.abs(fMid) < 1e-7) return mid;
    if (fLo * fMid <= 0) {
      hi = mid;
      fHi = fMid;
    } else {
      lo = mid;
      fLo = fMid;
    }
  }
  return (lo + hi) / 2;
}

export function computePortfolioDashboard({
  plans = [],
  executions = [],
  executionCashflows = null,
  hasMoreExecutions = false,
  summaryMap = new Map(),
  quotesBySymbol = {},
  fxRate = 7.2,
  nowMs = Date.now(),
}) {
  const rate = Number.isFinite(fxRate) && fxRate > 0 ? fxRate : 7.2;
  const toCny = (val, currency) => (currency === 'USD' ? val * rate : val);

  const holdings = [];
  let totalMarketValueCny = 0;
  let totalCostBasisCny = 0;
  let totalRealizedCny = 0;
  let totalDailyPnlCny = 0;
  let hasDailyPnl = false;
  const byCurrency = {
    CNY: { cost: 0, value: 0, unrealized: 0, realized: 0 },
    USD: { cost: 0, value: 0, unrealized: 0, realized: 0 },
  };

  for (const plan of plans) {
    const stat = summaryMap.get(plan.id);
    if (!stat) continue;
    const entries = plan.portfolio?.legs?.length && stat.bySymbol && Object.keys(stat.bySymbol).length
      ? Object.values(stat.bySymbol).map(legStat => ({
          symbol: legStat.symbol,
          shares: Number(legStat.totalShares) || 0,
          costBasis: Number(legStat.pricedAmount) || 0,
          realized: Number(legStat.realizedPnl) || 0,
          avgCost: legStat.avgCost,
        }))
      : [{
          symbol: plan.symbol,
          shares: Number(stat.totalShares) || 0,
          costBasis: Number(stat.pricedAmount) || 0,
          realized: Number(stat.realizedPnl) || 0,
          avgCost: stat.avgCost,
        }];

    for (const entry of entries) {
      const { symbol, shares, costBasis, realized, avgCost } = entry;
      const quote = quotesBySymbol[symbol];
      if (shares <= 0 && realized === 0) continue;

      const hasQuote = Boolean(quote && Number.isFinite(quote.price) && quote.price > 0);
      const marketValue = shares > 0 && hasQuote ? shares * quote.price : null;
      const unrealized = marketValue != null ? marketValue - costBasis : null;
      const totalPnl = (unrealized ?? 0) + realized;
      const returnPct = costBasis > 0 && marketValue != null ? (unrealized / costBasis) * 100 : null;

      let dailyPnl = null;
      if (marketValue != null && shares > 0) {
        if (Number.isFinite(quote.prevClose) && quote.prevClose > 0) {
          dailyPnl = (quote.price - quote.prevClose) * shares;
        } else if (Number.isFinite(quote.changePct)) {
          const prev = quote.price / (1 + quote.changePct / 100);
          if (Number.isFinite(prev) && prev > 0) dailyPnl = (quote.price - prev) * shares;
        }
      }

      if (marketValue != null) {
        totalMarketValueCny += toCny(marketValue, plan.currency);
        totalCostBasisCny += toCny(costBasis, plan.currency);
        if (plan.currency in byCurrency) {
          byCurrency[plan.currency].cost += costBasis;
          byCurrency[plan.currency].value += marketValue;
          byCurrency[plan.currency].unrealized += unrealized;
        }
      }
      if (realized !== 0) {
        totalRealizedCny += toCny(realized, plan.currency);
        if (plan.currency in byCurrency) byCurrency[plan.currency].realized += realized;
      }
      if (dailyPnl != null) {
        totalDailyPnlCny += toCny(dailyPnl, plan.currency);
        hasDailyPnl = true;
      }

      holdings.push({
        planId: plan.id,
        symbol,
        currency: plan.currency,
        shares,
        avgCost,
        costBasis,
        marketValue,
        marketValueCny: marketValue != null ? toCny(marketValue, plan.currency) : 0,
        unrealized,
        realized,
        totalPnl,
        returnPct,
        dailyPnl,
        quoteDate: quote?.date || '',
      });
    }
  }

  holdings.sort((a, b) => b.marketValueCny - a.marketValueCny);
  for (const h of holdings) {
    h.weightPct = totalMarketValueCny > 0 ? (h.marketValueCny / totalMarketValueCny) * 100 : 0;
  }

  const totalUnrealizedCny = totalMarketValueCny - totalCostBasisCny;
  const totalPnlCny = totalUnrealizedCny + totalRealizedCny;
  const totalReturnPct = totalCostBasisCny > 0 ? (totalUnrealizedCny / totalCostBasisCny) * 100 : null;

  // Build portfolio XIRR and cumulative net-invested vs estimated value curve (in CNY)
  const pricedPlanIds = new Set(holdings.filter(h => h.marketValue != null || h.realized !== 0).map(h => h.planId));
  const chronological = [...executions]
    .filter(exec => pricedPlanIds.has(exec.planId) && Number(exec.shares) > 0 && Number.isFinite(exec.executedAt))
    .sort((a, b) => a.executedAt - b.executedAt);

  const sharesByKey = new Map();
  const lastPriceByKey = new Map();
  const currencyByKey = new Map();
  const currencyByPlan = new Map(plans.map(p => [p.id, p.currency]));
  const loadedPricedBuysByPlan = new Map();
  let netInvestedCny = 0;
  const investedPoints = [];
  const valuePoints = [];

  for (const exec of chronological) {
    const execCurrency = exec.currency || currencyByPlan.get(exec.planId) || 'CNY';
    const assetKey = `${exec.planId}:${exec.symbol}`;
    currencyByKey.set(assetKey, execCurrency);
    const amtCny = toCny(Number(exec.amount) || 0, execCurrency);
    const isSell = exec.side === 'sell';
    if (!isSell) {
      loadedPricedBuysByPlan.set(exec.planId, (loadedPricedBuysByPlan.get(exec.planId) || 0) + 1);
    }
    netInvestedCny += isSell ? -amtCny : amtCny;
    const prevShares = sharesByKey.get(assetKey) || 0;
    const nextShares = isSell ? Math.max(0, prevShares - Number(exec.shares)) : prevShares + Number(exec.shares);
    sharesByKey.set(assetKey, nextShares);
    if (Number(exec.unitPrice) > 0) lastPriceByKey.set(assetKey, Number(exec.unitPrice));

    let estValCny = 0;
    for (const [k, sh] of sharesByKey.entries()) {
      const px = lastPriceByKey.get(k);
      if (sh > 0 && px > 0) estValCny += toCny(sh * px, currencyByKey.get(k) || 'CNY');
    }
    investedPoints.push({ time: exec.executedAt, value: Math.max(0, netInvestedCny) });
    valuePoints.push({ time: exec.executedAt, value: estValCny });
  }

  if (totalMarketValueCny > 0 && investedPoints.length) {
    const lastTime = investedPoints[investedPoints.length - 1].time;
    const pointTime = nowMs > lastTime ? nowMs : lastTime + DAY_MS;
    investedPoints.push({ time: pointTime, value: Math.max(0, netInvestedCny) });
    valuePoints.push({ time: pointTime, value: totalMarketValueCny });
  }

  const hasFullCashflows = Array.isArray(executionCashflows);
  let xirrIncomplete = false;
  if (!hasFullCashflows) {
    if (hasMoreExecutions) {
      xirrIncomplete = true;
    } else {
      for (const planId of pricedPlanIds) {
        const stat = summaryMap.get(planId);
        const expectedBuys = Number(stat?.pricedCount);
        const loadedBuys = loadedPricedBuysByPlan.get(planId) || 0;
        if (Number.isFinite(expectedBuys) && expectedBuys > loadedBuys) {
          xirrIncomplete = true;
          break;
        }
      }
    }
  }

  const cashflows = [];
  if (!xirrIncomplete) {
    const rawSource = hasFullCashflows
      ? executionCashflows.filter(cf => pricedPlanIds.has(cf?.planId) && Number(cf?.amount) > 0 && Number.isFinite(cf?.executedAt))
      : chronological;
    for (const cf of rawSource) {
      const amtCny = toCny(Number(cf.amount) || 0, cf.currency || currencyByPlan.get(cf.planId) || 'CNY');
      const isSell = cf.side === 'sell';
      cashflows.push({ time: cf.executedAt, amount: isSell ? amtCny : -amtCny });
    }
    if (totalMarketValueCny > 0) {
      cashflows.push({ time: nowMs, amount: totalMarketValueCny });
    }
  }

  let xirr = null;
  let xirrSpanDays = null;
  let xirrWeightedDays = null;
  let xirrShortSpan = false;
  let xirrStatus = xirrIncomplete ? 'incomplete' : null;

  if (!xirrIncomplete) {
    const cleanCf = cashflows
      .filter(cf => Number.isFinite(cf?.time) && Number.isFinite(cf?.amount) && Math.abs(cf.amount) > 1e-8)
      .sort((a, b) => a.time - b.time);
    const hasNeg = cleanCf.some(cf => cf.amount < 0);
    const hasPos = cleanCf.some(cf => cf.amount > 0);
    if (cleanCf.length >= 2 && hasNeg && hasPos) {
      const t0 = cleanCf[0].time;
      const tEnd = cleanCf[cleanCf.length - 1].time;
      const spanDaysFloat = Math.max(0, (tEnd - t0) / DAY_MS);
      xirrSpanDays = Math.floor(spanDaysFloat);

      let negWeightSum = 0;
      let negDayWeightSum = 0;
      for (const cf of cleanCf) {
        if (cf.amount < 0) {
          const w = Math.abs(cf.amount);
          negWeightSum += w;
          negDayWeightSum += w * Math.max(0, (tEnd - cf.time) / DAY_MS);
        }
      }
      if (negWeightSum > 0) {
        xirrWeightedDays = Math.round(negDayWeightSum / negWeightSum);
      }

      if (spanDaysFloat < XIRR_MIN_SPAN_DAYS) {
        xirrStatus = 'too_short';
        xirrShortSpan = true;
      } else {
        xirr = computeXirr(cleanCf, { minDays: XIRR_MIN_SPAN_DAYS });
        if (xirr != null) {
          xirrShortSpan = spanDaysFloat < XIRR_SHORT_SPAN_DAYS
            || (xirrWeightedDays != null && xirrWeightedDays < XIRR_SHORT_WEIGHTED_DAYS);
          xirrStatus = xirrShortSpan ? 'short_span' : 'ready';
        }
      }
    }
  }

  const equitySeries = investedPoints.length >= 2
    ? [
      { name: '累计净投入', points: investedPoints },
      { name: '估算总市值', points: valuePoints },
    ]
    : [];

  return {
    hasValuation: totalMarketValueCny > 0 || totalRealizedCny !== 0,
    fxRate: rate,
    totalMarketValueCny,
    totalCostBasisCny,
    totalUnrealizedCny,
    totalRealizedCny,
    totalPnlCny,
    totalReturnPct,
    dailyPnlCny: hasDailyPnl ? totalDailyPnlCny : null,
    xirrPct: xirr != null ? xirr * 100 : null,
    xirrSpanDays,
    xirrWeightedDays,
    xirrShortSpan,
    xirrStatus,
    byCurrency,
    holdings,
    equitySeries,
  };
}

function splitCsvLine(line) {
  const out = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"' && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        cur += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      out.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  out.push(cur.trim());
  return out;
}

/**
 * Parses CSV text (supports both our exported CSV header and simple "日期,标的,金额[,单价][,方向][,备注]").
 */
export function parseCheckinsCsv(text) {
  const cleaned = String(text || '').replace(/^﻿/, '').trim();
  if (!cleaned) return [];
  const lines = cleaned.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
  if (!lines.length) return [];

  const firstCells = splitCsvLine(lines[0]);
  const hasHeader = firstCells.some(c => /日期|时间|标的|代码|金额|symbol|date|amount/i.test(c));
  const dataLines = hasHeader ? lines.slice(1) : lines;

  // Map column indices when header is present
  let idxDate = 0, idxSymbol = 1, idxAmount = 2, idxPrice = 3, idxSide = 4, idxNote = 5, idxNavDate = -1;
  if (hasHeader) {
    const find = re => firstCells.findIndex(c => re.test(c));
    idxDate = find(/时间|日期|date/i);
    idxSymbol = find(/标的|代码|symbol/i);
    idxAmount = find(/金额|amount/i);
    idxPrice = find(/单价|净值|price/i);
    idxSide = find(/方向|类型|side/i);
    idxNote = find(/备注|note/i);
    idxNavDate = find(/计价日期|nav/i);
  }

  const rows = [];
  for (const line of dataLines) {
    const cells = splitCsvLine(line);
    if (!cells.length) continue;
    const rawDate = idxDate >= 0 ? (cells[idxDate] || '') : '';
    const dateMatch = rawDate.match(/(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
    const executedDate = dateMatch
      ? `${dateMatch[1]}-${dateMatch[2].padStart(2, '0')}-${dateMatch[3].padStart(2, '0')}`
      : '';
    const symbol = (idxSymbol >= 0 ? cells[idxSymbol] : '')?.trim().toUpperCase() || '';
    const amount = Number((idxAmount >= 0 ? cells[idxAmount] : '').replace(/,/g, ''));
    const rawPrice = idxPrice >= 0 ? (cells[idxPrice] || '').replace(/,/g, '') : '';
    const unitPrice = rawPrice !== '' ? Number(rawPrice) : undefined;
    const rawSide = idxSide >= 0 ? (cells[idxSide] || '') : '';
    const side = /卖|sell/i.test(rawSide) ? 'sell' : 'buy';
    const note = idxNote >= 0 ? (cells[idxNote] || '') : '';
    const navDate = idxNavDate >= 0 ? (cells[idxNavDate] || '') : '';
    rows.push({
      executedDate,
      symbol,
      amount,
      ...(unitPrice !== undefined ? { unitPrice } : {}),
      ...(side === 'sell' ? { side } : {}),
      ...(navDate ? { navDate } : {}),
      ...(note ? { note } : {}),
    });
  }
  return rows;
}
