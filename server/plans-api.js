import { authConfigured, authenticate, completeLogin, endSession, plansOrigin, startLogin } from './plans-auth.js';
import { barkConfigured } from './bark.js';
import { anyChannelConfigured, sendNotifications, webhookConfigured } from './notify.js';
import { nextReminder, normalizePlan } from './plans-schedule.js';

const reply = (payload, status = 200) => Response.json(payload, { status, headers: { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } });
const error = (message, status) => reply({ error: message }, status);
const publicPlan = ({ id, symbol, amount, currency, frequency, day, time, active, next_at }) =>
  ({ id, symbol, amount, currency, frequency, day, time, active: Boolean(active), nextAt: next_at });
const publicExecution = ({ id, plan_id, symbol, amount, currency, note, executed_at }) =>
  ({ id, planId: plan_id, symbol, amount, currency, note, executedAt: executed_at });

async function readExecutions(db) {
  try {
    const { results } = await db.prepare(
      'SELECT id, plan_id, symbol, amount, currency, note, executed_at FROM plan_executions ORDER BY executed_at DESC LIMIT 100',
    ).bind().all();
    return results.map(publicExecution);
  } catch {
    return [];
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
      const { results } = await db.prepare('SELECT * FROM plans ORDER BY created_at DESC, id').bind().all();
      const executions = await readExecutions(db);
      return reply({
        plans: results.map(publicPlan),
        executions,
        barkConfigured: barkConfigured(env),
        webhookConfigured: webhookConfigured(env),
      });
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
      const note = typeof body?.note === 'string' ? body.note.trim().slice(0, 100) : '';
      const execId = crypto.randomUUID();
      await db.prepare('INSERT INTO plan_executions (id,plan_id,symbol,amount,currency,note,executed_at) VALUES (?,?,?,?,?,?,?)')
        .bind(execId, plan.id, plan.symbol, amount, plan.currency, note, now).run();
      return reply({
        execution: publicExecution({ id: execId, plan_id: plan.id, symbol: plan.symbol, amount, currency: plan.currency, note, executed_at: now }),
      }, 201);
    }
    const execDeleteMatch = path.match(/^\/api\/plans\/checkins\/([\da-f-]{36})$/);
    if (method === 'DELETE' && execDeleteMatch) {
      const result = await db.prepare('DELETE FROM plan_executions WHERE id=?').bind(execDeleteMatch[1]).run();
      if (!result.meta.changes) return error('找不到该打卡记录', 404);
      return reply({ ok: true });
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
