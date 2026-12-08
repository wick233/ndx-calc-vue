import { readExecutionSummary } from './execution-summary.js';
import { backfillPendingNavs, beijingDateParts, fetchDrawdownSignal, lookupFundSignalMeta } from './fund-nav.js';
import { anyChannelConfigured, sendNotifications } from './notify.js';
import { nextReminder } from './plans-schedule.js';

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

function formatHoldingLine(summary, currency, latestPrice, digits) {
  if (!summary || !(summary.buyCount > 0)) return '';
  const parts = [`已投 ${summary.buyCount} 笔（${currency} ${formatMoney(summary.totalAmount)}）`];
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
  return `💼 我的持仓：${parts.join('｜')}`;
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

      if (!wantsQuote && !wantsDip) {
        body = `${row.symbol} · ${row.currency} ${row.amount}，请按计划手动操作。`;
      } else if (!signal) {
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

        const holdingLine = formatHoldingLine(summaryByPlan.get(row.id), row.currency, signal.latestPrice, digits);
        if (holdingLine) lines.push(holdingLine);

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
