import { authConfigured, authenticate, completeLogin, endSession, plansOrigin, startLogin } from './plans-auth.js';
import { barkConfigured, sendBark } from './bark.js';
import { nextReminder, normalizePlan } from './plans-schedule.js';

const reply = (payload, status = 200) => Response.json(payload, { status, headers: { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } });
const error = (message, status) => reply({ error: message }, status);
const publicPlan = ({ id, symbol, amount, currency, frequency, day, time, active, next_at }) =>
  ({ id, symbol, amount, currency, frequency, day, time, active: Boolean(active), nextAt: next_at });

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
      return reply({ plans: results.map(publicPlan), barkConfigured: barkConfigured(env) });
    }
    if (path === `${base}/test` && method === 'POST') {
      if (!barkConfigured(env)) return error('服务端尚未配置 Bark', 503);
      const result = await db.prepare(`INSERT INTO test_ping(id,retry_at) VALUES (1,?) ON CONFLICT(id) DO UPDATE SET retry_at=excluded.retry_at WHERE retry_at<=?`)
        .bind(now + 60_000, now).run();
      if (!result.meta.changes) return error('请等待一分钟再发送测试通知', 429);
      try { await (deps.sendBark ?? sendBark)(env, { title: '定投提醒测试', body: 'Bark 通知已连通，不会自动买入。' }); }
      catch { return error('Bark 未确认接收，请检查服务端设置', 502); }
      return reply({ ok: true });
    }
    const idMatch = path.match(/^\/api\/plans\/([\da-f-]{36})$/);
    if (method === 'DELETE' && idMatch) {
      const result = await db.prepare('DELETE FROM plans WHERE id=?').bind(idMatch[1]).run();
      if (!result.meta.changes) return error('找不到该计划', 404);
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
