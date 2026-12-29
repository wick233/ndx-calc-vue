import { PERIODS_PER_YEAR } from './plan-projection.js';

// Prefer the complete server summary to a potentially paginated local ledger.
export function buildExecutionStats(executionSummary, executions) {
  const map = new Map();
  if (Array.isArray(executionSummary)) {
    for (const row of executionSummary) {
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
  const ordered = [...executions].sort((a, b) => (a.executedAt || 0) - (b.executedAt || 0));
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
}

export function summarizePlans(plans, executionStats) {
  if (!plans?.length) return null;
  let activeCount = 0;
  let pausedCount = 0;
  const monthlyByCurrency = { CNY: 0, USD: 0 };
  const investedByCurrency = { CNY: 0, USD: 0 };
  let totalCheckins = 0;

  for (const plan of plans) {
    if (plan.active) {
      activeCount += 1;
      const mult = (PERIODS_PER_YEAR[plan.frequency] || 12) / 12;
      if (plan.currency in monthlyByCurrency) monthlyByCurrency[plan.currency] += (Number(plan.amount) || 0) * mult;
    } else {
      pausedCount += 1;
    }
    const stat = executionStats.get(plan.id);
    if (stat) {
      totalCheckins += stat.count;
      if (plan.currency in investedByCurrency) investedByCurrency[plan.currency] += stat.total;
    }
  }
  return { activeCount, pausedCount, monthlyByCurrency, investedByCurrency, totalCheckins };
}

export function valuePlan(plan, executionStats, quotesBySymbol) {
  const stat = executionStats.get(plan.id);
  if (!stat) return null;
  if (plan.portfolio?.legs?.length && stat.bySymbol) {
    let totalValue = 0;
    let totalPriced = 0;
    let count = 0;
    for (const legStat of Object.values(stat.bySymbol)) {
      const quote = quotesBySymbol[legStat.symbol];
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
  const quote = quotesBySymbol[plan.symbol];
  if (!(stat.totalShares > 0) || !quote || !(quote.price > 0)) return null;
  const value = stat.totalShares * quote.price;
  const pnl = value - stat.pricedAmount;
  const pct = stat.pricedAmount > 0 ? (pnl / stat.pricedAmount) * 100 : 0;
  return { price: quote.price, date: quote.date, value, pnl, pct };
}
