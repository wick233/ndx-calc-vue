import { readExecutionSummary } from './execution-summary.js';
import { backfillPendingNavs, beijingDateParts, fetchDrawdownSignal, lookupFundSignalMeta } from './fund-nav.js';
import { anyChannelConfigured, sendNotifications } from './notify.js';
import { nextReminder } from './plans-schedule.js';

function parsePortfolio(raw) {
  if (!raw) return null;
  const obj = typeof raw === 'string' ? (() => { try { return JSON.parse(raw); } catch { return null; } })() : raw;
  return obj && typeof obj === 'object' && Array.isArray(obj.legs) && obj.legs.length ? obj : null;
}

function formatSignedPct(value, digits = 2) {
  if (!Number.isFinite(value)) return '';
  return `${value >= 0 ? '+' : ''}${value.toFixed(digits)}%`;
}

function formatMoney(value, digits = 2) {
  if (!Number.isFinite(value)) return '';
  return value.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits });
}

function formatQuoteSummary(signal, includePrice = true) {
  if (!signal || !Number.isFinite(signal.changePct)) return '';
  const shortDate = typeof signal.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(signal.date)
    ? `${signal.date.slice(5)} `
    : '';
  const kindLabel = signal.priceKind === 'nav' ? '净值' : '最新';
  const pctText = formatSignedPct(signal.changePct, 2);
  const priceText = includePrice && Number.isFinite(signal.latestPrice) && signal.latestPrice > 0
    ? `，${signal.latestPrice.toFixed(signal.priceKind === 'nav' ? 4 : 2)}`
    : '';
  return `${shortDate}${kindLabel} ${pctText}${priceText}`;
}

function formatBeijingShort(ms) {
  if (!Number.isFinite(ms)) return '';
  const bj = beijingDateParts(ms);
  const pad = n => String(n).padStart(2, '0');
  return `${bj.ymd.slice(5)} ${pad(bj.hour)}:${pad(bj.minute)}`;
}

function formatHoldingText(summary, currency, latestPrice, digits, prefix = '') {
  if (!summary || !(summary.buyCount > 0)) return '';
  const parts = [];
  if (prefix) parts.push(prefix);
  parts.push(`已投 ${summary.buyCount} 笔（${currency} ${formatMoney(summary.totalAmount)}）`);
  if (Number.isFinite(summary.avgCost) && summary.avgCost > 0) {
    parts.push(`均价 ${summary.avgCost.toFixed(digits)}`);
    if (Number.isFinite(latestPrice) && latestPrice > 0 && summary.totalShares > 0) {
      const pnlPct = (latestPrice / summary.avgCost - 1) * 100;
      const pnlAmt = (latestPrice - summary.avgCost) * summary.totalShares;
      const signAmt = pnlAmt >= 0 ? '+' : '-';
      const label = pnlPct >= 0 ? '浮盈' : '浮亏';
      parts.push(`${label} ${formatSignedPct(pnlPct, 1)}（${signAmt}${formatMoney(Math.abs(pnlAmt))} ${currency}）`);
    }
  }
  return parts.join('｜');
}

async function buildPortfolioPlanMessage(row, portfolio, { next, dipThreshold, dipMultiplier, wantsDip, wantsQuote, summary, getSignal, plansPageUrl }) {
  const legEntries = await Promise.all(portfolio.legs.map(async leg => {
    const presetMeta = lookupFundSignalMeta(leg.symbol);
    const signal = (wantsDip || wantsQuote) ? await getSignal(leg.symbol) : null;
    const baseAmt = Math.round(Number(row.amount) * (leg.weightPct / 100) * 100) / 100;
    const dipTriggered = Boolean(wantsDip && signal && Number.isFinite(signal.drawdownPct) && signal.drawdownPct <= -dipThreshold);
    const targetAmt = dipTriggered ? Math.round(baseAmt * dipMultiplier * 100) / 100 : baseAmt;
    return { leg, presetMeta, signal, baseAmt, targetAmt, dipTriggered };
  }));

  const cashPct = Number(portfolio.cashPct) || 0;
  const cashAmt = cashPct > 0 ? Math.round(Number(row.amount) * (cashPct / 100) * 100) / 100 : 0;
  const anyDip = legEntries.some(entry => entry.dipTriggered);
  const legLabelSummary = legEntries
    .map(entry => `${entry.leg.label || entry.presetMeta?.name || entry.leg.symbol} ${entry.leg.weightPct}%`)
    .join(' / ');

  if (!wantsQuote && !wantsDip) {
    const legBriefs = legEntries.map(e => `${e.leg.symbol} (${e.leg.weightPct}%) ${row.currency} ${e.baseAmt}`);
    if (cashPct > 0) legBriefs.push(`现金留存 (${cashPct}%) ${row.currency} ${cashAmt}`);
    const payload = {
      id: `${row.id}-${row.next_at}`,
      title: `组合定投提醒 · ${legLabelSummary}`,
      body: `组合定投 · 总计 ${row.currency} ${row.amount}：${legBriefs.join('、')}，请按计划手动操作。`,
      isArchive: 1,
      level: 'active',
    };
    if (plansPageUrl) payload.url = plansPageUrl;
    return payload;
  }

  const totalActionAmt = Math.round((legEntries.reduce((sum, e) => sum + e.targetAmt, 0) + cashAmt) * 100) / 100;
  const icon = anyDip ? '🔥 组合加仓信号' : '📊 组合定投提醒';
  const title = `${icon} · ${legLabelSummary}`;
  const shortQuotes = legEntries
    .map(e => {
      const q = wantsQuote ? formatQuoteSummary(e.signal, false) : '';
      return q ? `${e.leg.symbol} ${q}` : '';
    })
    .filter(Boolean)
    .join(' · ');
  const subtitle = `${anyDip ? `建议合计 ${row.currency} ${totalActionAmt}` : `总计划 ${row.currency} ${row.amount}`}${shortQuotes ? ` · ${shortQuotes}` : ''}`;

  const lines = [
    `📌 今日组合计划（基础 ${row.currency} ${formatMoney(Number(row.amount))}${anyDip ? `，触发加仓后合计 ${formatMoney(totalActionAmt)}` : ''}）：`,
  ];

  for (const entry of legEntries) {
    const { leg, presetMeta, signal, baseAmt, targetAmt, dipTriggered } = entry;
    const name = leg.label || presetMeta?.name || leg.symbol;
    const statusText = wantsQuote && signal?.purchaseStatus ? `（${signal.purchaseStatus}）` : '';
    const actionText = dipTriggered
      ? `加仓 ×${dipMultiplier} 买入 ${row.currency} ${formatMoney(targetAmt)}（常规 ${formatMoney(baseAmt)}）`
      : `买入 ${row.currency} ${formatMoney(baseAmt)}`;
    lines.push(`• ${name} (${leg.symbol} · ${leg.weightPct}%)：${actionText}${statusText}`);

    const details = [];
    const quoteText = wantsQuote ? formatQuoteSummary(signal, true) : '';
    if (quoteText) details.push(quoteText);
    if (wantsQuote && Number.isFinite(signal?.change5dPct)) details.push(`近5日 ${formatSignedPct(signal.change5dPct, 1)}`);
    if (Number.isFinite(signal?.drawdownPct)) {
      const ddText = wantsDip
        ? `近1年回撤 ${signal.drawdownPct.toFixed(1)}%（${dipTriggered ? `已达 -${dipThreshold}%` : `未触发 -${dipThreshold}%`}）`
        : `近1年回撤 ${signal.drawdownPct.toFixed(1)}%`;
      details.push(ddText);
    }
    if (wantsQuote && Number.isFinite(signal?.ma20DiffPct)) {
      details.push(`${signal.ma20DiffPct >= 0 ? '高于' : '低于'}MA20 ${Math.abs(signal.ma20DiffPct).toFixed(1)}%`);
    }
    if (details.length) lines.push(`  ${details.join('｜')}`);
  }

  if (cashPct > 0) {
    lines.push(`• 现金留存 (${cashPct}%)：${row.currency} ${formatMoney(cashAmt)}（保留备用/逢跌加仓）`);
  }

  if (wantsQuote) {
    const seenBm = new Set();
    const bmTexts = [];
    for (const entry of legEntries) {
      const bmSym = entry.presetMeta?.benchmarkSymbol;
      if (!bmSym || seenBm.has(bmSym)) continue;
      seenBm.add(bmSym);
      const bmSignal = await getSignal(bmSym);
      const bmText = formatQuoteSummary(bmSignal, true);
      if (bmText) bmTexts.push(`${entry.presetMeta.benchmarkName} ${bmText}`);
    }
    if (bmTexts.length) lines.push(`🇺🇸 隔夜基准：${bmTexts.join('｜')}`);
  }

  if (summary && summary.buyCount > 0) {
    const holdingParts = [`累计实投 ${row.currency} ${formatMoney(summary.totalAmount)}`];
    for (const entry of legEntries) {
      const symSummary = summary.bySymbol?.[entry.leg.symbol];
      if (!symSummary || !(symSummary.totalShares > 0) || !(symSummary.avgCost > 0)) continue;
      const digits = entry.signal?.priceKind === 'nav' ? 4 : 2;
      const latestPx = entry.signal?.latestPrice;
      const pnlText = Number.isFinite(latestPx) && latestPx > 0
        ? `（${latestPx >= symSummary.avgCost ? '浮盈' : '浮亏'} ${formatSignedPct((latestPx / symSummary.avgCost - 1) * 100, 1)}）`
        : '';
      holdingParts.push(`${entry.leg.symbol} 均价 ${symSummary.avgCost.toFixed(digits)}${pnlText}`);
    }
    lines.push(`💼 组合持仓：${holdingParts.join('｜')}`);
  }

  const nextText = formatBeijingShort(next);
  if (nextText) lines.push(`⏰ 下次提醒：${nextText}`);

  const payload = {
    id: `${row.id}-${row.next_at}`,
    title,
    subtitle,
    body: lines.join('\n'),
    isArchive: 1,
    level: anyDip ? 'timeSensitive' : 'active',
  };
  if (plansPageUrl) payload.url = plansPageUrl;
  return payload;
}

async function buildSinglePlanMessage(row, { next, dipThreshold, dipMultiplier, wantsDip, wantsQuote, summary, getSignal, plansPageUrl }) {
  const presetMeta = lookupFundSignalMeta(row.symbol);
  const signal = (wantsDip || wantsQuote) ? await getSignal(row.symbol) : null;
  const benchmarkSignal = (wantsQuote && presetMeta?.benchmarkSymbol)
    ? await getSignal(presetMeta.benchmarkSymbol)
    : null;

  const displayLabel = presetMeta?.name
    ? `${row.symbol} ${presetMeta.name}`
    : (signal?.name ? `${row.symbol} ${signal.name}` : row.symbol);
  const digits = signal?.priceKind === 'nav' ? 4 : 2;
  const statusText = wantsQuote && signal?.purchaseStatus ? `（${signal.purchaseStatus}）` : '';
  const quoteFull = wantsQuote ? formatQuoteSummary(signal, true) : '';
  const quoteShort = wantsQuote ? formatQuoteSummary(signal, false) : '';
  const dipTriggered = Boolean(wantsDip && signal && Number.isFinite(signal.drawdownPct) && signal.drawdownPct <= -dipThreshold);
  const boosted = dipTriggered ? Math.round(Number(row.amount) * dipMultiplier * 100) / 100 : null;

  let title = `定投提醒 · ${row.symbol}`;
  let subtitle;
  let body;

  if ((!wantsQuote && !wantsDip) || !signal) {
    body = `${row.symbol} · ${row.currency} ${row.amount}，请按计划手动操作。`;
  } else {
    const icon = dipTriggered
      ? '🔥 加仓信号'
      : (Number.isFinite(signal.changePct) ? (signal.changePct >= 0 ? '📈 定投提醒' : '📉 定投提醒') : '⏰ 定投提醒');
    title = `${icon} · ${displayLabel}`;
    subtitle = dipTriggered
      ? `建议 ×${dipMultiplier} 加仓 ${row.currency} ${boosted}${quoteShort ? ` · ${quoteShort}` : ''}`
      : `计划买入 ${row.currency} ${row.amount}${quoteShort ? ` · ${quoteShort}` : ''}`;

    const lines = [];
    if (dipTriggered) {
      lines.push(`📌 今日建议：按 ×${dipMultiplier} 加仓买入 ${row.currency} ${boosted}（常规 ${row.amount}）${statusText}`);
    } else {
      lines.push(`📌 今日计划：${row.symbol} · 买入 ${row.currency} ${row.amount}${statusText}，请按计划手动操作`);
    }

    if (wantsQuote) {
      const pulseParts = [];
      if (quoteFull) pulseParts.push(quoteFull);
      if (Number.isFinite(signal.change5dPct)) pulseParts.push(`近5日 ${formatSignedPct(signal.change5dPct, 1)}`);
      if (Number.isFinite(signal.change20dPct)) pulseParts.push(`近20日 ${formatSignedPct(signal.change20dPct, 1)}`);
      if (pulseParts.length) lines.push(`📊 行情脉搏：${pulseParts.join('｜')}`);
    }

    const posParts = [];
    if (Number.isFinite(signal.drawdownPct)) {
      const highText = Number.isFinite(signal.highPrice) && signal.highPrice > 0 ? ` ${signal.highPrice.toFixed(digits)}` : '';
      if (wantsDip) {
        const threshNote = dipTriggered ? `已达 -${dipThreshold}% 阈值` : `未触发 -${dipThreshold}% 阈值`;
        posParts.push(`近1年高点${highText}回撤 ${signal.drawdownPct.toFixed(1)}%（${threshNote}）`);
      } else {
        posParts.push(`近1年高点${highText}回撤 ${signal.drawdownPct.toFixed(1)}%`);
      }
    }
    if (wantsQuote && Number.isFinite(signal.ma20DiffPct)) {
      posParts.push(`${signal.ma20DiffPct >= 0 ? '高于' : '低于'}MA20 ${Math.abs(signal.ma20DiffPct).toFixed(1)}%`);
    }
    if (posParts.length) lines.push(`🏔️ 位置参考：${posParts.join('｜')}`);

    if (wantsQuote && benchmarkSignal) {
      const bmText = formatQuoteSummary(benchmarkSignal, true);
      if (bmText) lines.push(`🇺🇸 隔夜基准：${presetMeta.benchmarkName} ${bmText}`);
    }

    const holdingText = formatHoldingText(summary, row.currency, signal.latestPrice, digits);
    if (holdingText) lines.push(`💼 我的持仓：${holdingText}`);

    const nextText = formatBeijingShort(next);
    if (nextText) lines.push(`⏰ 下次提醒：${nextText}`);

    body = lines.join('\n');
  }

  const payload = {
    id: `${row.id}-${row.next_at}`,
    title,
    body,
    isArchive: 1,
    level: dipTriggered ? 'timeSensitive' : 'active',
  };
  if (subtitle) payload.subtitle = subtitle;
  if (plansPageUrl) payload.url = plansPageUrl;
  return payload;
}

export async function sendDuePlans(env, now = Date.now(), deliver = sendNotifications, fetcher = fetch) {
  let navBackfilled = 0;
  if (env.PLANS_DB && new Date(now).getUTCMinutes() % 30 === 0) {
    try {
      const result = await backfillPendingNavs(env.PLANS_DB, now, fetcher);
      navBackfilled = result.updated;
    } catch {
      // Never block due reminder notifications if NAV backfill fails.
    }
  }
  if (!env.PLANS_DB || !anyChannelConfigured(env)) return { sent: 0, failed: 0, navBackfilled, disabled: true };
  const db = env.PLANS_DB;
  const { results } = await db.prepare(`SELECT * FROM plans WHERE active=1 AND next_at<=? AND retry_at<=? ORDER BY next_at LIMIT 20`).bind(now, now).all();
  let summaryByPlan = new Map();
  if (results.length) {
    try {
      const summaries = await readExecutionSummary(db);
      summaryByPlan = new Map(summaries.map(item => [item.planId, item]));
    } catch {
      summaryByPlan = new Map();
    }
  }

  const signalCache = new Map();
  const getSignal = async (symbol) => {
    if (signalCache.has(symbol)) return signalCache.get(symbol);
    let signal = null;
    try {
      signal = await fetchDrawdownSignal(symbol, fetcher);
    } catch {
      signal = null;
    }
    signalCache.set(symbol, signal);
    return signal;
  };

  const plansPageUrl = typeof env.PLANS_ORIGIN === 'string' && /^https:\/\//.test(env.PLANS_ORIGIN.trim())
    ? `${env.PLANS_ORIGIN.trim().replace(/\/$/, '')}/plans`
    : undefined;

  let sent = 0, failed = 0;
  for (const row of results) {
    const claim = crypto.randomUUID();
    const result = await db.prepare(`UPDATE plans SET claim=?,retry_at=? WHERE id=? AND active=1 AND next_at=? AND retry_at<=?`)
      .bind(claim, now + 15 * 60_000, row.id, row.next_at, now).run();
    if (!result.meta.changes) continue;
    try {
      // Don't backfill multiple old cycles after an outage; send one then resume from now.
      const next = nextReminder({ ...row, active: true }, now);
      const dipThreshold = Number(row.dip_threshold);
      const dipMultiplier = Number(row.dip_multiplier) || 2;
      const wantsDip = Number.isFinite(dipThreshold) && dipThreshold >= 5;
      const wantsQuote = row.notify_quote !== 0 && row.notify_quote !== false;
      const portfolio = parsePortfolio(row.portfolio_json);
      const ctx = {
        next,
        dipThreshold,
        dipMultiplier,
        wantsDip,
        wantsQuote,
        summary: summaryByPlan.get(row.id),
        getSignal,
        plansPageUrl,
      };
      const payload = portfolio
        ? await buildPortfolioPlanMessage(row, portfolio, ctx)
        : await buildSinglePlanMessage(row, ctx);

      await deliver(env, payload);
      await db.prepare(`UPDATE plans SET next_at=?,retry_at=0,claim=NULL WHERE id=? AND claim=?`)
        .bind(next, row.id, claim).run();
      sent++;
    } catch {
      // Leave the lease in place to throttle retries; never log provider text or credentials.
      failed++;
    }
  }
  return { sent, failed, navBackfilled };
}
