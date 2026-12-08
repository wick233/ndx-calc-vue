export function summarizeExecutions(rows) {
  const byPlan = new Map();
  for (const row of rows) {
    const planId = row.plan_id;
    let st = byPlan.get(planId);
    if (!st) {
      st = {
        planId,
        count: 0,
        buyCount: 0,
        sellCount: 0,
        totalAmount: 0,
        totalSold: 0,
        pricedCount: 0,
        pricedAmount: 0,
        totalShares: 0,
        realizedPnl: 0,
      };
      byPlan.set(planId, st);
    }
    const amt = Number(row.amount) || 0;
    const shares = Number(row.shares) || 0;
    const isSell = row.side === 'sell';
    st.count += 1;
    if (isSell) {
      st.sellCount += 1;
      st.totalSold += amt;
      if (shares > 0 && st.totalShares > 0) {
        const avg = st.pricedAmount / st.totalShares;
        const soldShares = Math.min(shares, st.totalShares);
        const soldCost = avg * soldShares;
        st.realizedPnl += amt - soldCost;
        st.totalShares = Math.max(0, st.totalShares - soldShares);
        st.pricedAmount = Math.max(0, st.pricedAmount - soldCost);
      } else if (shares > 0) {
        st.realizedPnl += amt;
      }
    } else {
      st.buyCount += 1;
      st.totalAmount += amt;
      if (shares > 0) {
        st.pricedCount += 1;
        st.pricedAmount += amt;
        st.totalShares += shares;
      }
    }
  }
  return [...byPlan.values()].map(st => ({
    planId: st.planId,
    count: st.count,
    buyCount: st.buyCount,
    sellCount: st.sellCount,
    totalAmount: Math.round(st.totalAmount * 100) / 100,
    totalSold: Math.round(st.totalSold * 100) / 100,
    pricedCount: st.pricedCount,
    pricedAmount: Math.round(st.pricedAmount * 100) / 100,
    totalShares: Math.round(st.totalShares * 1e6) / 1e6,
    avgCost: st.totalShares > 0 ? Math.round((st.pricedAmount / st.totalShares) * 1e6) / 1e6 : null,
    realizedPnl: Math.round(st.realizedPnl * 100) / 100,
  }));
}

export async function readExecutionSummary(db) {
  for (const cols of [
    'plan_id, amount, shares, side, executed_at, id',
    'plan_id, amount, shares, executed_at, id',
    'plan_id, amount, executed_at, id',
  ]) {
    try {
      const { results } = await db.prepare(
        `SELECT ${cols} FROM plan_executions ORDER BY executed_at ASC, id ASC`,
      ).bind().all();
      return summarizeExecutions(results);
    } catch {
      // Fallback for older schemas.
    }
  }
  return [];
}
