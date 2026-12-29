import { nextReminder } from './plans-schedule.js';

// Explicit allowlist: never back up sessions, notification claims or retry state.
const tables = {
  plans: ['plans', 'id,symbol,amount,currency,frequency,day,time,active,created_at,dip_threshold,dip_multiplier,notify_quote,portfolio_json'],
  executions: ['plan_executions', 'id,plan_id,symbol,amount,currency,unit_price,shares,nav_date,side,note,executed_at'],
  watchlist: ['top100_watchlist', 'symbol,created_at'],
  goal: ['goal_settings', 'id,target_monthly_income,swr_pct,expected_annual_return_pct,fee_pct,inflation_pct,ndx_weight_pct,spx_weight_pct,target_years,manual_capital,manual_monthly_contribution,updated_at,extra_capital'],
};
const encoder = new TextEncoder();

// The existing D1 database belongs to one allowed GitHub account. Bind the
// exact rows to that account; a user-editable owner field is not sufficient.
async function authenticateData(env, purpose, data, signature = null) {
  const key = await crypto.subtle.importKey('raw', encoder.encode(env.PLANS_BACKUP_SECRET || env.GITHUB_CLIENT_SECRET),
    { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
  const message = JSON.stringify(['qd-backup-v1', env.GITHUB_ALLOWED_USER_ID, purpose, data]);
  if (signature !== null) {
    if (typeof signature !== 'string' || !/^[A-Za-z0-9+/]{43}=$/.test(signature)) return false;
    const expected = Uint8Array.from(atob(signature), ch => ch.charCodeAt(0));
    return crypto.subtle.verify('HMAC', key, expected, encoder.encode(message));
  }
  const bytes = await crypto.subtle.sign('HMAC', key, encoder.encode(message));
  return btoa(String.fromCharCode(...new Uint8Array(bytes)));
}

async function snapshot(db) {
  const [plans, executions, watchlist, goal] = await db.batch(Object.entries(tables).map(([name, [table, columns]]) => {
    const where = name === 'goal' ? " WHERE id='default'" : '';
    const order = name === 'watchlist' ? 'created_at,symbol' : 'id';
    return db.prepare(`SELECT ${columns} FROM ${table}${where} ORDER BY ${order}`).bind();
  }));
  return { plans: plans.results, executions: executions.results, watchlist: watchlist.results, goal: goal.results[0] ?? null };
}

export async function exportBackup(env, now) {
  const data = { version: 1, exportedAt: now, ...await snapshot(env.PLANS_DB) };
  return { ...data, signature: await authenticateData(env, 'export', data) };
}

// Use one bound JSON array per chunk instead of exceeding D1's bound variable
// limit or issuing one request per trade. All writes share a single D1 batch.
function insertRows(db, name, rows) {
  const [table, fields] = tables[name];
  const columns = name === 'plans' ? fields + ',next_at' : fields;
  const values = columns.split(',').map(key => `json_extract(value,'$.${key}')`).join(',');
  return db.prepare(`INSERT INTO ${table} (${columns}) SELECT ${values} FROM json_each(?)`).bind(JSON.stringify(rows));
}

export async function importBackup(env, now, input, confirm) {
  const invalid = { status: 400, error: '仅支持本账号导出的完整备份，请检查文件及签名。' };
  const { signature, ...data } = input?.backup ?? {};
  if (data.version !== 1 || !signature || !await authenticateData(env, 'export', data, signature)) return invalid;
  const db = env.PLANS_DB;
  const current = await snapshot(db);
  const context = [signature, current];
  if (confirm && (!input.token || !await authenticateData(env, 'preview', context, input.token))) {
    return { status: 409, error: '预览已失效，请重新选择文件。' };
  }

  // Primary keys are stable across backups; two real trades with identical
  // amounts and timestamps must not be collapsed into one.
  const add = {}, skip = {}, writes = [];
  const planIds = new Set(data.plans.map(row => row.id));
  if (data.executions.some(row => !planIds.has(row.plan_id))) return { status: 400, error: '存在未关联计划的打卡记录。' };
  for (const name of Object.keys(tables)) {
    const rows = obj => name === 'goal' ? [obj.goal].filter(Boolean) : obj[name];
    const key = name === 'watchlist' ? 'symbol' : 'id';
    const seen = new Set(rows(current).map(row => row[key]));
    const missing = rows(data).filter(row => !seen.has(row[key]));
    add[name] = missing.length;
    skip[name] = rows(data).length - missing.length;
    if ((name === 'plans' && seen.size + missing.length > 50) || (name === 'watchlist' && seen.size + missing.length > 100)) {
      return { status: 400, error: '合并后超过 50 个计划或 100 个自选上限。' };
    }
    if (!confirm) continue;
    if (name === 'plans') for (const row of missing) row.next_at = nextReminder(row, now);
    for (let i = 0; i < missing.length; i += 500) writes.push(insertRows(db, name, missing.slice(i, i + 500)));
  }
  if (writes.length) {
    // A competing insertion fails on the primary key. Abort the transaction
    // also if a concurrent change broke limits or removed a parent plan.
    writes.push(db.prepare(`SELECT CASE WHEN (SELECT count(*) FROM plans)>50
      OR (SELECT count(*) FROM top100_watchlist)>100
      OR EXISTS (SELECT 1 FROM plan_executions e LEFT JOIN plans p ON e.plan_id=p.id WHERE p.id IS NULL)
      THEN json('abort') ELSE 1 END AS valid`).bind());
    await db.batch(writes);
  }
  return confirm ? { add, skip } : { add, skip, token: await authenticateData(env, 'preview', context) };
}
