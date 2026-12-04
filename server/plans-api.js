import { authConfigured, authenticate, completeLogin, endSession, plansOrigin, startLogin } from './plans-auth.js';
import { barkConfigured } from './bark.js';
import { backfillPendingNavs, beijingDateParts, beijingDateToMs, fetchEastmoneyNavForDate, isCnFundCode, isValidYmd, resolveFundNavDate } from './fund-nav.js';
import { anyChannelConfigured, sendNotifications, webhookConfigured } from './notify.js';
import { nextReminder, normalizePlan } from './plans-schedule.js';

const reply = (payload, status = 200) => Response.json(payload, { status, headers: { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } });
const error = (message, status) => reply({ error: message }, status);
const publicPlan = ({ id, symbol, amount, currency, frequency, day, time, active, next_at }) =>
  ({ id, symbol, amount, currency, frequency, day, time, active: Boolean(active), nextAt: next_at });
const publicExecution = ({ id, plan_id, symbol, amount, currency, unit_price, shares, nav_date, note, executed_at }) => ({
  id,
  planId: plan_id,
  symbol,
  amount,
  currency,
  unitPrice: Number.isFinite(unit_price) && unit_price > 0 ? unit_price : null,
  shares: Number.isFinite(shares) && shares > 0 ? shares : null,
  navDate: typeof nav_date === 'string' && nav_date ? nav_date : null,
  note,
  executedAt: executed_at,
});

const publicSummary = ({ plan_id, count, total_amount, priced_count, priced_amount, total_shares }) => {
  const shares = Number(total_shares) || 0;
  const pricedAmount = Number(priced_amount) || 0;
  return {
    planId: plan_id,
    count: Number(count) || 0,
    totalAmount: Math.round((Number(total_amount) || 0) * 100) / 100,
    pricedCount: Number(priced_count) || 0,
    pricedAmount: Math.round(pricedAmount * 100) / 100,
    totalShares: Math.round(shares * 1e6) / 1e6,
    avgCost: shares > 0 ? Math.round((pricedAmount / shares) * 1e6) / 1e6 : null,
  };
};

async function readExecutions(db, { planId = null, limit = 100, offset = 0 } = {}) {
  const where = planId ? ' WHERE plan_id=?' : '';
  const params = planId ? [planId, limit, offset] : [limit, offset];
  for (const cols of [
    'id, plan_id, symbol, amount, currency, unit_price, shares, nav_date, note, executed_at',
    'id, plan_id, symbol, amount, currency, unit_price, shares, note, executed_at',
    'id, plan_id, symbol, amount, currency, note, executed_at',
  ]) {
    try {
      const { results } = await db.prepare(
        `SELECT ${cols} FROM plan_executions${where} ORDER BY executed_at DESC, id DESC LIMIT ? OFFSET ?`,
      ).bind(...params).all();
      return results.map(publicExecution);
    } catch {
      // Fallback for databases that have not run newer migrations yet.
    }
  }
  return [];
}

async function readExecutionSummary(db) {
  try {
    const { results } = await db.prepare(`
      SELECT plan_id,
             COUNT(*) AS count,
             SUM(amount) AS total_amount,
             SUM(CASE WHEN shares IS NOT NULL AND shares > 0 THEN 1 ELSE 0 END) AS priced_count,
             SUM(CASE WHEN shares IS NOT NULL AND shares > 0 THEN amount ELSE 0 END) AS priced_amount,
             SUM(CASE WHEN shares IS NOT NULL AND shares > 0 THEN shares ELSE 0 END) AS total_shares
      FROM plan_executions
      GROUP BY plan_id
    `).bind().all();
    return results.map(publicSummary);
  } catch {
    try {
      const { results } = await db.prepare(`
        SELECT plan_id, COUNT(*) AS count, SUM(amount) AS total_amount
        FROM plan_executions
        GROUP BY plan_id
      `).bind().all();
      return results.map(publicSummary);
    } catch {
      return [];
    }
  }
}

async function readInput(request) {
  if (!/^application\/json(?:\s*;|$)/i.test(request.headers.get('Content-Type') || '')) throw new Error('请求必须为 JSON');
  const reader = request.body?.getReader();
  if (!reader) throw new Error('请求内容为空');
  const decoder = new TextDecoder();
  let bytes = 0, text = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    bytes += value.byteLength;
    if (bytes > 4096) { await reader.cancel(); throw new Error('请求内容过长'); }
    text += decoder.decode(value, { stream: true });
  }
  return JSON.parse(text + decoder.decode());
}

export async function handlePlans(request, env, deps = {}) {
  const origin = plansOrigin(env);
  if (!authConfigured(env) || !env.PLANS_DB) return error('定投服务尚未配置', 503);
  const url = new URL(request.url);
  if (url.origin !== origin) return error('请使用定投服务的正式域名', 403);
  const { method } = request;
  const path = url.pathname.replace(/\/$/, '');
  const base = '/api/plans';
  if (method !== 'GET' && request.headers.get('Origin') !== origin) return error('不允许跨站操作', 403);
  const db = env.PLANS_DB;
  const now = (deps.now ?? Date.now)();
  try {
    if (path === `${base}/login` && method === 'GET') return await startLogin(env, now);
    if (path === `${base}/callback` && method === 'GET') return await completeLogin(request, env, now, deps.fetcher);
    if (path === `${base}/logout` && method === 'POST') return await endSession(request, env);
    if (!await (deps.authenticate ?? authenticate)(request, env, now)) {
      return reply({ error: '请先登录', loginUrl: `${base}/login` }, 401);
    }
    if (path === base && method === 'GET') {
      const backfill = await backfillPendingNavs(db, now, deps.fetcher ?? fetch);
      const { results } = await db.prepare('SELECT * FROM plans ORDER BY created_at DESC, id').bind().all();
      const [executions, executionSummary] = await Promise.all([readExecutions(db), readExecutionSummary(db)]);
      return reply({
        plans: results.map(publicPlan),
        executions,
        executionSummary,
        autoFilledNavCount: backfill.updated,
        barkConfigured: barkConfigured(env),
        webhookConfigured: webhookConfigured(env),
      });
    }
    const fundNavMatch = path.match(/^\/api\/plans\/fund-nav\/(\d{6})$/);
    if (method === 'GET' && fundNavMatch) {
      const code = fundNavMatch[1];
      const targetDate = url.searchParams.get('date') || '';
      if (targetDate && !isValidYmd(targetDate)) return error('净值日期格式无效', 400);
      const fetcher = deps.fetcher ?? fetch;
      try {
        const { matched, latest } = await fetchEastmoneyNavForDate(code, targetDate, fetcher);
        if (!latest && !matched) return error('暂未获取到该基金最新净值', 502);
        if (targetDate && !matched) {
          return reply({
            code,
            matched: false,
            requestedDate: targetDate,
            latestDate: latest.date,
            latestPrice: latest.price,
            source: 'eastmoney',
          });
        }
        const row = matched || latest;
        return reply({
          code,
          matched: true,
          price: row.price,
          date: row.date,
          changePct: row.changePct,
          purchaseStatus: row.purchaseStatus,
          source: 'eastmoney',
        });
      } catch {
        return error('暂未获取到该基金最新净值', 502);
      }
    }
    if (path === `${base}/watchlist` && method === 'GET') {
      try {
        const { results } = await db.prepare('SELECT symbol FROM top100_watchlist ORDER BY created_at ASC, symbol ASC').bind().all();
        return reply({ symbols: results.map(row => row.symbol), migrated: true });
      } catch {
        return reply({ symbols: [], migrated: false });
      }
    }
    if (path === `${base}/watchlist` && method === 'PUT') {
      let body;
      try { body = await readInput(request); }
      catch (e) { return error(e instanceof SyntaxError ? '请求不是有效 JSON' : e.message || '自选列表无效', 400); }
      if (!Array.isArray(body?.symbols)) return error('自选列表格式无效', 400);
      const unique = [];
      const seen = new Set();
      for (const raw of body.symbols) {
        if (typeof raw !== 'string') return error('自选标的代码无效', 400);
        const symbol = raw.trim().toUpperCase();
        if (!/^[A-Z0-9.-]{1,15}$/.test(symbol)) return error('自选标的代码无效', 400);
        if (!seen.has(symbol)) {
          seen.add(symbol);
          unique.push(symbol);
        }
      }
      if (unique.length > 100) return error('最多保存 100 只自选股', 400);
      try {
        await db.prepare('DELETE FROM top100_watchlist').bind().run();
        for (let i = 0; i < unique.length; i++) {
          await db.prepare('INSERT INTO top100_watchlist (symbol, created_at) VALUES (?, ?)').bind(unique[i], now + i).run();
        }
      } catch {
        return error('云端自选尚未初始化，请先应用最新数据库迁移', 503);
      }
      return reply({ symbols: unique });
    }
    if (path === `${base}/checkins/sync-nav` && method === 'POST') {
      const backfill = await backfillPendingNavs(db, now, deps.fetcher ?? fetch);
      const [executions, executionSummary] = await Promise.all([readExecutions(db), readExecutionSummary(db)]);
      return reply({ updated: backfill.updated, checked: backfill.checked, executions, executionSummary });
    }
    if (path === `${base}/checkins` && method === 'GET') {
      const rawPlanId = url.searchParams.get('planId');
      if (rawPlanId && !/^[\da-f-]{36}$/.test(rawPlanId)) return error('计划编号无效', 400);
      const rawLimit = Number(url.searchParams.get('limit') || 100);
      const rawOffset = Number(url.searchParams.get('offset') || 0);
      const limit = Number.isInteger(rawLimit) && rawLimit >= 1 && rawLimit <= 1000 ? rawLimit : 100;
      const offset = Number.isInteger(rawOffset) && rawOffset >= 0 ? rawOffset : 0;
      const rows = await readExecutions(db, { planId: rawPlanId || null, limit: limit + 1, offset });
      const hasMore = rows.length > limit;
      return reply({ executions: hasMore ? rows.slice(0, limit) : rows, hasMore });
    }
    if (path === `${base}/test` && method === 'POST') {
      if (!anyChannelConfigured(env)) return error('服务端尚未配置通知渠道', 503);
      const result = await db.prepare(`INSERT INTO test_ping(id,retry_at) VALUES (1,?) ON CONFLICT(id) DO UPDATE SET retry_at=excluded.retry_at WHERE retry_at<=?`)
        .bind(now + 60_000, now).run();
      if (!result.meta.changes) return error('请等待一分钟再发送测试通知', 429);
      try { await (deps.sendBark ?? sendNotifications)(env, { title: '定投提醒测试', body: '定投通知渠道已连通，不会自动买入。' }); }
      catch { return error('通知渠道未确认接收，请检查服务端设置', 502); }
      return reply({ ok: true });
    }
    const checkinMatch = path.match(/^\/api\/plans\/([\da-f-]{36})\/checkins$/);
    if (method === 'POST' && checkinMatch) {
      const plan = await db.prepare('SELECT id, symbol, amount, currency FROM plans WHERE id=?').bind(checkinMatch[1]).first();
      if (!plan) return error('找不到该计划', 404);
      let body = {};
      if ((request.headers.get('Content-Type') || '').includes('application/json')) {
        try { body = await readInput(request); }
        catch (e) { return error(e instanceof SyntaxError ? '请求不是有效 JSON' : e.message || '打卡参数无效', 400); }
      }
      const rawAmount = body?.amount === undefined || body?.amount === '' ? plan.amount : Number(body.amount);
      if (!Number.isFinite(rawAmount) || rawAmount <= 0 || rawAmount > 1_000_000) return error('实投金额无效', 400);
      const amount = Math.round(rawAmount * 100) / 100;
      const hasPrice = body?.unitPrice !== undefined && body?.unitPrice !== '' && body?.unitPrice !== null;
      let unitPrice = null;
      let shares = null;
      if (hasPrice) {
        const rawPrice = Number(body.unitPrice);
        if (!Number.isFinite(rawPrice) || rawPrice <= 0 || rawPrice > 1_000_000) return error('成交单价无效', 400);
        unitPrice = Math.round(rawPrice * 1e6) / 1e6;
        shares = Math.round((amount / unitPrice) * 1e6) / 1e6;
      }
      const minTs = Date.UTC(2000, 0, 1);
      const maxTs = now + 86_400_000;
      const timing = body?.tradeTiming === 'after15' ? 'after15' : body?.tradeTiming === 'before15' ? 'before15' : 'auto';
      let executedAt = now;
      if (body?.executedDate !== undefined && body?.executedDate !== '' && body?.executedDate !== null) {
        if (!isValidYmd(body.executedDate)) return error('买入日期格式无效', 400);
        const todayYmd = beijingDateParts(now).ymd;
        if (body.executedDate > todayYmd) return error('买入日期不能晚于今天', 400);
        if (body.executedDate !== todayYmd) {
          const hour = timing === 'after15' ? 16 : 14;
          executedAt = beijingDateToMs(body.executedDate, hour, 0);
        }
      } else if (body?.executedAt !== undefined && body?.executedAt !== '' && body?.executedAt !== null) {
        const parsedTs = Number(body.executedAt);
        if (!Number.isFinite(parsedTs)) return error('买入时间无效', 400);
        executedAt = Math.trunc(parsedTs);
      }
      if (!Number.isFinite(executedAt) || executedAt < minTs || executedAt > maxTs) return error('买入日期超出有效范围', 400);
      let navDate = null;
      if (body?.navDate !== undefined && body?.navDate !== '' && body?.navDate !== null) {
        if (!isValidYmd(body.navDate)) return error('净值日期格式无效', 400);
        navDate = body.navDate;
      } else if (isCnFundCode(plan.symbol) && unitPrice === null) {
        navDate = resolveFundNavDate(executedAt, timing);
      }
      const note = typeof body?.note === 'string' ? body.note.trim().slice(0, 100) : '';
      const execId = crypto.randomUUID();
      try {
        await db.prepare('INSERT INTO plan_executions (id,plan_id,symbol,amount,currency,unit_price,shares,nav_date,note,executed_at) VALUES (?,?,?,?,?,?,?,?,?,?)')
          .bind(execId, plan.id, plan.symbol, amount, plan.currency, unitPrice, shares, navDate, note, executedAt).run();
      } catch {
        try {
          await db.prepare('INSERT INTO plan_executions (id,plan_id,symbol,amount,currency,unit_price,shares,note,executed_at) VALUES (?,?,?,?,?,?,?,?,?)')
            .bind(execId, plan.id, plan.symbol, amount, plan.currency, unitPrice, shares, note, executedAt).run();
          navDate = null;
        } catch (cause) {
          if (unitPrice !== null) throw cause;
          await db.prepare('INSERT INTO plan_executions (id,plan_id,symbol,amount,currency,note,executed_at) VALUES (?,?,?,?,?,?,?)')
            .bind(execId, plan.id, plan.symbol, amount, plan.currency, note, executedAt).run();
          navDate = null;
        }
      }
      const executionSummary = await readExecutionSummary(db);
      return reply({
        execution: publicExecution({ id: execId, plan_id: plan.id, symbol: plan.symbol, amount, currency: plan.currency, unit_price: unitPrice, shares, nav_date: navDate, note, executed_at: executedAt }),
        executionSummary,
      }, 201);
    }
    const execIdMatch = path.match(/^\/api\/plans\/checkins\/([\da-f-]{36})$/);
    if (method === 'PATCH' && execIdMatch) {
      let existing;
      try {
        existing = await db.prepare('SELECT id, plan_id, symbol, amount, currency, unit_price, shares, nav_date, note, executed_at FROM plan_executions WHERE id=?')
          .bind(execIdMatch[1]).first();
      } catch {
        existing = await db.prepare('SELECT id, plan_id, symbol, amount, currency, unit_price, shares, note, executed_at FROM plan_executions WHERE id=?')
          .bind(execIdMatch[1]).first();
      }
      if (!existing) return error('找不到该打卡记录', 404);
      let body;
      try { body = await readInput(request); }
      catch (e) { return error(e instanceof SyntaxError ? '请求不是有效 JSON' : e.message || '补录参数无效', 400); }
      const rawPrice = Number(body?.unitPrice);
      if (!Number.isFinite(rawPrice) || rawPrice <= 0 || rawPrice > 1_000_000) return error('成交单价无效', 400);
      const unitPrice = Math.round(rawPrice * 1e6) / 1e6;
      const shares = Math.round((Number(existing.amount) / unitPrice) * 1e6) / 1e6;
      const navDate = body?.navDate && isValidYmd(body.navDate) ? body.navDate : (existing.nav_date ?? null);
      const note = typeof body?.note === 'string' ? body.note.trim().slice(0, 100) : existing.note;
      try {
        await db.prepare('UPDATE plan_executions SET unit_price=?, shares=?, nav_date=?, note=? WHERE id=?')
          .bind(unitPrice, shares, navDate, note, existing.id).run();
      } catch {
        await db.prepare('UPDATE plan_executions SET unit_price=?, shares=?, note=? WHERE id=?')
          .bind(unitPrice, shares, note, existing.id).run();
      }
      const executionSummary = await readExecutionSummary(db);
      return reply({
        execution: publicExecution({ ...existing, unit_price: unitPrice, shares, nav_date: navDate, note }),
        executionSummary,
      });
    }
    if (method === 'DELETE' && execIdMatch) {
      const result = await db.prepare('DELETE FROM plan_executions WHERE id=?').bind(execIdMatch[1]).run();
      if (!result.meta.changes) return error('找不到该打卡记录', 404);
      const executionSummary = await readExecutionSummary(db);
      return reply({ ok: true, executionSummary });
    }
    const idMatch = path.match(/^\/api\/plans\/([\da-f-]{36})$/);
    if (method === 'DELETE' && idMatch) {
      const result = await db.prepare('DELETE FROM plans WHERE id=?').bind(idMatch[1]).run();
      if (!result.meta.changes) return error('找不到该计划', 404);
      try { await db.prepare('DELETE FROM plan_executions WHERE plan_id=?').bind(idMatch[1]).run(); } catch { /* ignore if unmigrated */ }
      return reply({ ok: true });
    }
    const creating = method === 'POST' && path === base;
    if (!creating && !(method === 'PUT' && idMatch)) return error('接口不存在', 404);
    let input, next;
    try { input = normalizePlan(await readInput(request)); next = nextReminder(input, now); }
    catch (e) { return error(e instanceof SyntaxError ? '请求不是有效 JSON' : e.message || '计划设置无效', 400); }
    const { symbol, amount, currency, frequency, day, time, active } = input;
    const id = creating ? crypto.randomUUID() : idMatch[1];
    if (creating) {
      const result = await db.prepare(`INSERT INTO plans (id,symbol,amount,currency,frequency,day,time,active,next_at,created_at) SELECT ?,?,?,?,?,?,?,?,?,? WHERE (SELECT COUNT(*) FROM plans)<50`)
        .bind(id, symbol, amount, currency, frequency, day, time, +active, next, now).run();
      if (!result.meta.changes) return error('最多保存 50 条计划', 409);
    } else {
      const result = await db.prepare(`UPDATE plans SET symbol=?,amount=?,currency=?,frequency=?,day=?,time=?,active=?,next_at=?,retry_at=0,claim=NULL WHERE id=?`)
        .bind(symbol, amount, currency, frequency, day, time, +active, next, id).run();
      if (!result.meta.changes) return error('找不到该计划', 404);
    }
    return reply({ plan: publicPlan({ ...input, id, next_at: next }) }, creating ? 201 : 200);
  } catch {
    return error('定投服务暂时不可用，请稍后重试', 503);
  }
}
