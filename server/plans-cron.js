import { backfillPendingNavs, fetchDrawdownSignal } from './fund-nav.js';
import { anyChannelConfigured, sendNotifications } from './notify.js';
import { nextReminder } from './plans-schedule.js';

function formatQuoteSummary(signal) {
  if (!signal || !Number.isFinite(signal.changePct)) return '';
  const shortDate = typeof signal.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(signal.date)
    ? `${signal.date.slice(5)} `
    : '';
  const kindLabel = signal.priceKind === 'nav' ? '净值' : '最新';
  const sign = signal.changePct >= 0 ? '+' : '';
  const priceText = Number.isFinite(signal.latestPrice) && signal.latestPrice > 0
    ? `，${signal.latestPrice.toFixed(signal.priceKind === 'nav' ? 4 : 2)}`
    : '';
  return `${shortDate}${kindLabel} ${sign}${signal.changePct.toFixed(2)}%${priceText}`;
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
      const signal = (wantsDip || wantsQuote) ? await getSignal(row.symbol) : null;
      const quoteText = wantsQuote ? formatQuoteSummary(signal) : '';
      const statusText = wantsQuote && signal?.purchaseStatus ? `（${signal.purchaseStatus}）` : '';
      const digits = signal?.priceKind === 'nav' ? 4 : 2;
      const highText = Number.isFinite(signal?.highPrice) && signal.highPrice > 0 ? ` ${signal.highPrice.toFixed(digits)}` : '';

      let headline = `${row.symbol} · ${row.currency} ${row.amount}${statusText}，请按计划手动操作。`;
      let detailLine = '';
      if (wantsDip && signal && Number.isFinite(signal.drawdownPct)) {
        if (signal.drawdownPct <= -dipThreshold) {
          const boosted = Math.round(Number(row.amount) * dipMultiplier * 100) / 100;
          headline = `${row.symbol} · 建议加仓 ×${dipMultiplier} 买入 ${row.currency} ${boosted}（常规 ${row.amount}）${statusText}`;
          detailLine = [quoteText, `距近1年高点${highText}回撤 ${signal.drawdownPct.toFixed(1)}%（已达 -${dipThreshold}% 阈值）`].filter(Boolean).join('｜');
        } else {
          detailLine = [quoteText, `距近1年高点${highText}回撤 ${signal.drawdownPct.toFixed(1)}%（未触发 -${dipThreshold}% 阈值）`].filter(Boolean).join('｜');
        }
      } else if (wantsQuote && signal) {
        const ddText = Number.isFinite(signal.drawdownPct) ? `近1年回撤 ${signal.drawdownPct.toFixed(1)}%` : '';
        detailLine = [quoteText, ddText].filter(Boolean).join('｜');
      }
      const body = detailLine ? `${headline}\n${detailLine}` : headline;

      await deliver(env, {
        id: `${row.id}-${row.next_at}`, title: `定投提醒 · ${row.symbol}`,
        body,
      });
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
