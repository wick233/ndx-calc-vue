import { backfillPendingNavs, fetchDrawdownSignal } from './fund-nav.js';
import { anyChannelConfigured, sendNotifications } from './notify.js';
import { nextReminder } from './plans-schedule.js';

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
  let sent = 0, failed = 0;
  for (const row of results) {
    const claim = crypto.randomUUID();
    const result = await db.prepare(`UPDATE plans SET claim=?,retry_at=? WHERE id=? AND active=1 AND next_at=? AND retry_at<=?`)
      .bind(claim, now + 15 * 60_000, row.id, row.next_at, now).run();
    if (!result.meta.changes) continue;
    try {
      // Don't backfill multiple old cycles after an outage; send one then resume from now.
      const next = nextReminder({ ...row, active: true }, now);
      let body = `${row.symbol} · ${row.currency} ${row.amount}，请按计划手动操作。`;
      const dipThreshold = Number(row.dip_threshold);
      const dipMultiplier = Number(row.dip_multiplier) || 2;
      if (Number.isFinite(dipThreshold) && dipThreshold >= 5) {
        const signal = await fetchDrawdownSignal(row.symbol, fetcher);
        if (signal && Number.isFinite(signal.drawdownPct)) {
          if (signal.drawdownPct <= -dipThreshold) {
            const boosted = Math.round(Number(row.amount) * dipMultiplier * 100) / 100;
            body = `${row.symbol} · 距近1年高点回撤 ${signal.drawdownPct.toFixed(1)}%（已达 -${dipThreshold}% 加仓阈值），建议按 ×${dipMultiplier} 买入 ${row.currency} ${boosted}（常规 ${row.amount}）。`;
          } else {
            body = `${row.symbol} · ${row.currency} ${row.amount}（距近1年高点回撤 ${signal.drawdownPct.toFixed(1)}%，未触发 -${dipThreshold}% 加仓阈值），请按计划手动操作。`;
          }
        }
      }
      await deliver(env, {
        id: `${row.id}-${row.next_at}`, title: '定投提醒',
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
