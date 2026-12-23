const { test } = require('node:test');
const assert = require('node:assert/strict');

test('computeXirr recovers exact annualized rate and guards short spans', async () => {
  const { computeXirr } = await import('../src/core/portfolio-stats.js');
  const t0 = Date.parse('2025-01-01T00:00:00Z');
  const t1 = Date.parse('2026-01-01T00:00:00Z');
  const rate = computeXirr([
    { time: t0, amount: -1000 },
    { time: t1, amount: 1200 },
  ]);
  assert.ok(Math.abs(rate - 0.2) < 1e-4, `expected ~0.20, got ${rate}`);
  // Less than 30 days returns null
  assert.equal(computeXirr([
    { time: t0, amount: -1000 },
    { time: t0 + 3 * 86_400_000, amount: 1050 },
  ]), null);
  assert.equal(computeXirr([
    { time: t0, amount: -1000 },
    { time: t0 + 20 * 86_400_000, amount: 1025 },
  ]), null);
});

test('parseCheckinsCsv parses both exported format and simple CSV lines', async () => {
  const { parseCheckinsCsv } = await import('../src/core/portfolio-stats.js');
  const exported = '﻿打卡时间,标的,实投金额,币种,方向,计价日期,成交单价,折算份额,备注\n2026/10/15 14:00,021000,200,CNY,买入,2026-10-15,2.0,100,定投\n2026/11/01 14:00,021000,150,CNY,卖出,2026-11-01,2.5,60,止盈';
  const rows1 = parseCheckinsCsv(exported);
  assert.equal(rows1.length, 2);
  assert.deepEqual(rows1[0], { executedDate: '2026-10-15', symbol: '021000', amount: 200, unitPrice: 2, navDate: '2026-10-15', note: '定投' });
  assert.deepEqual(rows1[1], { executedDate: '2026-11-01', symbol: '021000', amount: 150, unitPrice: 2.5, side: 'sell', navDate: '2026-11-01', note: '止盈' });

  const simple = '2026-09-01,qqq,500,480,买入,测试';
  const rows2 = parseCheckinsCsv(simple);
  assert.equal(rows2.length, 1);
  assert.equal(rows2[0].symbol, 'QQQ');
  assert.equal(rows2[0].unitPrice, 480);
});

test('computePortfolioDashboard aggregates multi-currency holdings, daily P&L, XIRR, and equity curve', async () => {
  const { computePortfolioDashboard } = await import('../src/core/portfolio-stats.js');
  const plans = [
    { id: 'p1', symbol: '021000', currency: 'CNY' },
    { id: 'p2', symbol: 'QQQ', currency: 'USD' },
  ];
  const tBuy = Date.parse('2025-12-01T06:00:00Z');
  const tNow = Date.parse('2026-12-01T06:00:00Z');
  const executions = [
    { id: 'e1', planId: 'p1', symbol: '021000', currency: 'CNY', side: 'buy', amount: 1000, unitPrice: 2, shares: 500, executedAt: tBuy },
    { id: 'e2', planId: 'p2', symbol: 'QQQ', currency: 'USD', side: 'buy', amount: 100, unitPrice: 100, shares: 1, executedAt: tBuy },
  ];
  const summaryMap = new Map([
    ['p1', { count: 1, total: 1000, pricedAmount: 1000, totalShares: 500, avgCost: 2, realizedPnl: 50 }],
    ['p2', { count: 1, total: 100, pricedAmount: 100, totalShares: 1, avgCost: 100, realizedPnl: 0 }],
  ]);
  const quotes = {
    '021000': { price: 2.2, changePct: 10, date: '2026-12-01' }, // prev=2.0 -> daily +100 CNY; value 1100
    QQQ: { price: 120, prevClose: 110, date: '2026-12-01' },     // daily +10 USD = +70 CNY; value 120 USD = 840 CNY
  };
  const dash = computePortfolioDashboard({ plans, executions, summaryMap, quotesBySymbol: quotes, fxRate: 7, nowMs: tNow });
  assert.equal(dash.hasValuation, true);
  assert.ok(Math.abs(dash.totalMarketValueCny - (1100 + 840)) < 1e-6);
  assert.ok(Math.abs(dash.totalCostBasisCny - (1000 + 700)) < 1e-6);
  assert.ok(Math.abs(dash.totalRealizedCny - 50) < 1e-6);
  assert.ok(Math.abs(dash.totalPnlCny - (240 + 50)) < 1e-6);
  assert.ok(Math.abs(dash.dailyPnlCny - (100 + 70)) < 1e-6);
  assert.equal(dash.holdings.length, 2);
  assert.ok(Math.abs(dash.holdings[0].weightPct + dash.holdings[1].weightPct - 100) < 1e-6);
  assert.ok(dash.xirrPct != null && dash.xirrPct > 10 && dash.xirrPct < 20);
  assert.equal(dash.xirrStatus, 'ready');
  assert.equal(dash.xirrShortSpan, false);
  assert.equal(dash.xirrSpanDays, 365);
  assert.equal(dash.equitySeries.length, 2);

  // Portfolio plan with per-symbol breakdown
  const pfPlans = [{
    id: 'pf1',
    symbol: 'PORTFOLIO',
    currency: 'CNY',
    portfolio: { legs: [{ symbol: '021000', weightPct: 60 }, { symbol: '513650', weightPct: 30 }], cashPct: 10 },
  }];
  const pfExecs = [
    { id: 'pe1', planId: 'pf1', symbol: '021000', currency: 'CNY', side: 'buy', amount: 600, unitPrice: 2, shares: 300, executedAt: tBuy },
    { id: 'pe2', planId: 'pf1', symbol: '513650', currency: 'CNY', side: 'buy', amount: 300, unitPrice: 1.5, shares: 200, executedAt: tBuy },
  ];
  const pfSummary = new Map([['pf1', {
    count: 2,
    total: 900,
    pricedAmount: 900,
    totalShares: 500,
    bySymbol: {
      '021000': { symbol: '021000', totalShares: 300, pricedAmount: 600, avgCost: 2, realizedPnl: 0 },
      513650: { symbol: '513650', totalShares: 200, pricedAmount: 300, avgCost: 1.5, realizedPnl: 0 },
    },
  }]]);
  const pfDash = computePortfolioDashboard({
    plans: pfPlans,
    executions: pfExecs,
    summaryMap: pfSummary,
    quotesBySymbol: { '021000': { price: 2.2, changePct: 10 }, 513650: { price: 1.65, prevClose: 1.5 } },
    nowMs: tNow,
  });
  assert.equal(pfDash.holdings.length, 2);
  assert.ok(Math.abs(pfDash.totalMarketValueCny - (660 + 330)) < 1e-6);
  assert.ok(Math.abs(pfDash.totalPnlCny - 90) < 1e-6);
});

test('computePortfolioDashboard guards short holding spans and incomplete paginated histories', async () => {
  const { computePortfolioDashboard } = await import('../src/core/portfolio-stats.js');
  const plans = [{ id: 'p1', symbol: '021000', currency: 'CNY' }];
  const quotes = { '021000': { price: 1.03, changePct: 0.5, date: '2026-12-23' } };

  // 20-day holding span -> suppresses exaggerated XIRR
  const tNow = Date.parse('2026-12-23T06:00:00Z');
  const t20 = tNow - 20 * 86_400_000;
  const shortDash = computePortfolioDashboard({
    plans,
    executions: [
      { id: 'e1', planId: 'p1', symbol: '021000', currency: 'CNY', side: 'buy', amount: 1000, unitPrice: 1.0, shares: 1000, executedAt: t20 },
      { id: 'e2', planId: 'p1', symbol: '021000', currency: 'CNY', side: 'buy', amount: 1000, unitPrice: 1.0, shares: 1000, executedAt: tNow - 10 * 86_400_000 },
    ],
    summaryMap: new Map([['p1', { count: 2, pricedCount: 2, pricedAmount: 2000, totalShares: 2000, avgCost: 1.0, realizedPnl: 0 }]]),
    quotesBySymbol: quotes,
    nowMs: tNow,
  });
  assert.equal(shortDash.xirrPct, null);
  assert.equal(shortDash.xirrStatus, 'too_short');
  assert.equal(shortDash.xirrSpanDays, 20);
  assert.equal(shortDash.xirrWeightedDays, 15);

  // 45-day holding span -> computes XIRR with short_span warning
  const t45 = tNow - 45 * 86_400_000;
  const midDash = computePortfolioDashboard({
    plans,
    executions: [
      { id: 'e1', planId: 'p1', symbol: '021000', currency: 'CNY', side: 'buy', amount: 1000, unitPrice: 1.0, shares: 1000, executedAt: t45 },
    ],
    summaryMap: new Map([['p1', { count: 1, pricedCount: 1, pricedAmount: 1000, totalShares: 1000, avgCost: 1.0, realizedPnl: 0 }]]),
    quotesBySymbol: quotes,
    nowMs: tNow,
  });
  assert.ok(midDash.xirrPct != null && midDash.xirrPct > 20);
  assert.equal(midDash.xirrStatus, 'short_span');
  assert.equal(midDash.xirrShortSpan, true);

  // Truncated executions without full cashflows -> marks incomplete instead of inflating XIRR
  const truncatedDash = computePortfolioDashboard({
    plans,
    executions: [
      { id: 'e2', planId: 'p1', symbol: '021000', currency: 'CNY', side: 'buy', amount: 1000, unitPrice: 1.0, shares: 1000, executedAt: tNow - 60 * 86_400_000 },
    ],
    hasMoreExecutions: true,
    summaryMap: new Map([['p1', { count: 2, pricedCount: 2, pricedAmount: 2000, totalShares: 2000, avgCost: 1.0, realizedPnl: 0 }]]),
    quotesBySymbol: quotes,
    nowMs: tNow,
  });
  assert.equal(truncatedDash.xirrPct, null);
  assert.equal(truncatedDash.xirrStatus, 'incomplete');

  // Providing full executionCashflows recovers exact XIRR even when executions list is paginated
  const fullCfDash = computePortfolioDashboard({
    plans,
    executions: [
      { id: 'e2', planId: 'p1', symbol: '021000', currency: 'CNY', side: 'buy', amount: 1000, unitPrice: 1.0, shares: 1000, executedAt: tNow - 60 * 86_400_000 },
    ],
    executionCashflows: [
      { planId: 'p1', amount: 1000, side: 'buy', executedAt: tNow - 365 * 86_400_000 },
      { planId: 'p1', amount: 1000, side: 'buy', executedAt: tNow - 60 * 86_400_000 },
    ],
    hasMoreExecutions: true,
    summaryMap: new Map([['p1', { count: 2, pricedCount: 2, pricedAmount: 2000, totalShares: 2000, avgCost: 1.0, realizedPnl: 0 }]]),
    quotesBySymbol: quotes,
    nowMs: tNow,
  });
  assert.ok(fullCfDash.xirrPct != null && fullCfDash.xirrPct > 4 && fullCfDash.xirrPct < 7);
  assert.equal(fullCfDash.xirrStatus, 'ready');
});
