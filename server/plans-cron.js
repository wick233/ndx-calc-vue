import { anyChannelConfigured, sendNotifications } from './notify.js';
import { nextReminder } from './plans-schedule.js';

export async function sendDuePlans(env, now = Date.now(), deliver = sendNotifications) {
  if (!env.PLANS_DB || !anyChannelConfigured(env)) return { sent: 0, failed: 0, disabled: true };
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
      await deliver(env, {
        id: `${row.id}-${row.next_at}`, title: '定投提醒',
        body: `${row.symbol} · ${row.currency} ${row.amount}，请按计划手动操作。`,
      });
      await db.prepare(`UPDATE plans SET next_at=?,retry_at=0,claim=NULL WHERE id=? AND claim=?`)
        .bind(next, row.id, claim).run();
      sent++;
    } catch {
      // Leave the lease in place to throttle retries; never log provider text or credentials.
      failed++;
    }
  }
  return { sent, failed };
}
