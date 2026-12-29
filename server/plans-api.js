import { authConfigured, authenticate, completeLogin, endSession, plansOrigin, startLogin } from './plans-auth.js';
import { exportBackup, importBackup } from './plans-backup.js';
import { barkConfigured } from './bark.js';
import { readExecutionSummaryAndCashflows } from './execution-summary.js';
import { backfillPendingNavs, beijingDateParts, beijingDateToMs, fetchEastmoneyNavForDate, isCnFundCode, isValidYmd, resolveFundNavDate } from './fund-nav.js';
import { anyChannelConfigured, sendNotifications, webhookConfigured } from './notify.js';
import { nextReminder, normalizePlan } from './plans-schedule.js';

const reply = (payload, status = 200) => Response.json(payload, { status, headers: { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } });
const error = (message, status) => reply({ error: message }, status);
function parsePortfolioJson(raw) {
  if (!raw) return null;
  const obj = typeof raw === 'string' ? (() => { try { return JSON.parse(raw); } catch { return null; } })() : raw;
  return obj && typeof obj === 'object' && Array.isArray(obj.legs) && obj.legs.length ? obj : null;
}

const publicPlan = ({ id, symbol, amount, currency, frequency, day, time, active, next_at, dip_threshold, dip_multiplier, dipThreshold, dipMultiplier, notify_quote, notifyQuote, portfolio_json, portfolio }) => {
  const quoteFlag = notify_quote ?? notifyQuote;
  const out = {
    id, symbol, amount, currency, frequency, day, time,
    active: Boolean(active),
    nextAt: next_at,
    notifyQuote: quoteFlag === undefined || quoteFlag === null ? true : Boolean(quoteFlag),
  };
  const parsedPortfolio = parsePortfolioJson(portfolio_json ?? portfolio);
  if (parsedPortfolio) out.portfolio = parsedPortfolio;
  const threshold = Number(dip_threshold ?? dipThreshold);
  const multiplier = Number(dip_multiplier ?? dipMultiplier);
  if (Number.isFinite(threshold) && threshold >= 5) {
    out.dipThreshold = threshold;
    out.dipMultiplier = Number.isFinite(multiplier) && multiplier >= 1.1 ? multiplier : 2;
  }
  return out;
};
const publicExecution = ({ id, plan_id, symbol, amount, currency, unit_price, shares, nav_date, side, note, executed_at }) => ({
  id,
  planId: plan_id,
  symbol,
  amount,
  currency,
  side: side === 'sell' ? 'sell' : 'buy',
  unitPrice: Number.isFinite(unit_price) && unit_price > 0 ? unit_price : null,
  shares: Number.isFinite(shares) && shares > 0 ? shares : null,
  navDate: typeof nav_date === 'string' && nav_date ? nav_date : null,
  note,
  executedAt: executed_at,
});

async function readExecutions(db, { planId = null, limit = 100, offset = 0 } = {}) {
  const where = planId ? ' WHERE plan_id=?' : '';
  const params = planId ? [planId, limit, offset] : [limit, offset];
  for (const cols of [
    'id, plan_id, symbol, amount, currency, unit_price, shares, nav_date, side, note, executed_at',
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

async function readInput(request, maxBytes = 4096) {
  if (!/^application\/json(?:\s*;|$)/i.test(request.headers.get('Content-Type') || '')) throw new Error('请求必须为 JSON');
  const reader = request.body?.getReader();
  if (!reader) throw new Error('请求内容为空');
  const decoder = new TextDecoder();
  let bytes = 0, text = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    bytes += value.byteLength;
    if (bytes > maxBytes) { await reader.cancel(); throw new Error('请求内容过长'); }
    text += decoder.decode(value, { stream: true });
  }
  return JSON.parse(text + decoder.decode());
}

async function insertExecutionRow(db, row) {
  const { id, planId, symbol, amount, currency, unitPrice, shares, navDate, side, note, executedAt } = row;
  try {
    await db.prepare('INSERT INTO plan_executions (id,plan_id,symbol,amount,currency,unit_price,shares,nav_date,side,note,executed_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)')
      .bind(id, planId, symbol, amount, currency, unitPrice, shares, navDate, side, note, executedAt).run();
    return { navDate, side };
  } catch {
    if (side === 'sell') throw new Error('数据库尚未升级，无法记录卖出（请先执行 0007 迁移）');
    try {
      await db.prepare('INSERT INTO plan_executions (id,plan_id,symbol,amount,currency,unit_price,shares,nav_date,note,executed_at) VALUES (?,?,?,?,?,?,?,?,?,?)')
        .bind(id, planId, symbol, amount, currency, unitPrice, shares, navDate, note, executedAt).run();
      return { navDate, side: 'buy' };
    } catch {
      try {
        await db.prepare('INSERT INTO plan_executions (id,plan_id,symbol,amount,currency,unit_price,shares,note,executed_at) VALUES (?,?,?,?,?,?,?,?,?)')
          .bind(id, planId, symbol, amount, currency, unitPrice, shares, note, executedAt).run();
        return { navDate: null, side: 'buy' };
      } catch (cause) {
        if (unitPrice !== null) throw cause;
        await db.prepare('INSERT INTO plan_executions (id,plan_id,symbol,amount,currency,note,executed_at) VALUES (?,?,?,?,?,?,?)')
          .bind(id, planId, symbol, amount, currency, note, executedAt).run();
        return { navDate: null, side: 'buy' };
      }
    }
  }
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
    if (path === `${base}/backup` && method === 'GET') return reply({ backup: await exportBackup(env, now) });
    if (method === 'POST' && [`${base}/backup/preview`, `${base}/backup/confirm`].includes(path)) {
      let input;
      try { input = await readInput(request, 8 * 1024 * 1024); }
      catch { return error('备份格式无效或超过 8 MiB', 400); }
      const result = await importBackup(env, now, input, path.endsWith('/confirm'));
      return result.error ? error(result.error, result.status) : reply(result);
    }
    if (path === base && method === 'GET') {
      const backfill = await backfillPendingNavs(db, now, deps.fetcher ?? fetch);
      const { results } = await db.prepare('SELECT * FROM plans ORDER BY created_at DESC, id').bind().all();
      const [executions, { executionSummary, executionCashflows }] = await Promise.all([
        readExecutions(db),
        readExecutionSummaryAndCashflows(db),
      ]);
      return reply({
        plans: results.map(publicPlan),
        executions,
        executionSummary,
        executionCashflows,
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
    if (path === `${base}/goal` && method === 'GET') {
      try {
        const row = await db.prepare('SELECT * FROM goal_settings WHERE id = ?').bind('default').first();
        if (!row) return reply({ goal: null, migrated: true });
        return reply({
          migrated: true,
          goal: {
            targetMonthlyIncome: row.target_monthly_income,
            swrPct: row.swr_pct,
            expectedAnnualReturnPct: row.expected_annual_return_pct,
            feePct: row.fee_pct,
            inflationPct: row.inflation_pct ?? 0,
            ndxWeightPct: row.ndx_weight_pct,
            spxWeightPct: row.spx_weight_pct,
            targetYears: row.target_years,
            manualCapital: row.manual_capital ?? 0,
            manualMonthlyContribution: row.manual_monthly_contribution ?? 4000,
            extraCapital: row.extra_capital ?? 0,
            updatedAt: row.updated_at,
          },
        });
      } catch {
        return reply({ goal: null, migrated: false });
      }
    }
    if (path === `${base}/goal` && method === 'PUT') {
      let body;
      try { body = await readInput(request); }
      catch (e) { return error(e instanceof SyntaxError ? '请求不是有效 JSON' : e.message || '目标配置无效', 400); }
      const numIn = (key, min, max, label) => {
        const n = Number(body?.[key]);
        if (!Number.isFinite(n) || n < min || n > max) throw new RangeError(`${label}需在 ${min}–${max} 之间`);
        return n;
      };
      let goal;
      try {
        const targetMonthlyIncome = Math.round(numIn('targetMonthlyIncome', 100, 1_000_000, '目标每月收益'));
        const swrPct = Math.round(numIn('swrPct', 1, 12, '安全提取率') * 100) / 100;
        const expectedAnnualReturnPct = Math.round(numIn('expectedAnnualReturnPct', -5, 30, '预期年化收益率') * 100) / 100;
        const feePct = Math.round(numIn('feePct', 0, 3, '年费率') * 100) / 100;
        const inflationPct = body?.inflationPct === undefined ? 0 : Math.round(numIn('inflationPct', 0, 10, '通胀率') * 100) / 100;
        const ndxWeightPct = Math.round(numIn('ndxWeightPct', 0, 100, '纳指 100 目标占比'));
        const spxWeightPct = Math.round(numIn('spxWeightPct', 0, 100, '标普 500 目标占比'));
        if (ndxWeightPct + spxWeightPct > 100) throw new RangeError('纳指 100 与标普 500 占比之和不能超过 100%');
        const targetYears = Math.round(numIn('targetYears', 1, 40, '目标年限'));
        const manualCapital = body?.manualCapital === undefined ? 0 : Math.round(numIn('manualCapital', 0, 1e9, '当前本金') * 100) / 100;
        const manualMonthlyContribution = body?.manualMonthlyContribution === undefined ? 4000 : Math.round(numIn('manualMonthlyContribution', 0, 1e7, '每月定投金额') * 100) / 100;
        const extraCapital = body?.extraCapital === undefined ? 0 : Math.round(numIn('extraCapital', 0, 1e9, '额外本金 / 计划加仓') * 100) / 100;
        goal = {
          targetMonthlyIncome,
          swrPct,
          expectedAnnualReturnPct,
          feePct,
          inflationPct,
          ndxWeightPct,
          spxWeightPct,
          targetYears,
          manualCapital,
          manualMonthlyContribution,
          extraCapital,
          updatedAt: now,
        };
      } catch (e) {
        return error(e.message || '目标配置无效', 400);
      }
      try {
        await db.prepare(
          `INSERT INTO goal_settings (
            id, target_monthly_income, swr_pct, expected_annual_return_pct, fee_pct, inflation_pct,
            ndx_weight_pct, spx_weight_pct, target_years, manual_capital, manual_monthly_contribution, extra_capital, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET
            target_monthly_income = excluded.target_monthly_income,
            swr_pct = excluded.swr_pct,
            expected_annual_return_pct = excluded.expected_annual_return_pct,
            fee_pct = excluded.fee_pct,
            inflation_pct = excluded.inflation_pct,
            ndx_weight_pct = excluded.ndx_weight_pct,
            spx_weight_pct = excluded.spx_weight_pct,
            target_years = excluded.target_years,
            manual_capital = excluded.manual_capital,
            manual_monthly_contribution = excluded.manual_monthly_contribution,
            extra_capital = excluded.extra_capital,
            updated_at = excluded.updated_at`,
        ).bind(
          'default',
          goal.targetMonthlyIncome,
          goal.swrPct,
          goal.expectedAnnualReturnPct,
          goal.feePct,
          goal.inflationPct,
          goal.ndxWeightPct,
          goal.spxWeightPct,
          goal.targetYears,
          goal.manualCapital,
          goal.manualMonthlyContribution,
          goal.extraCapital,
          goal.updatedAt,
        ).run();
      } catch (cause) {
        if (/extra_capital/i.test(String(cause?.message || ''))) {
          try {
            await db.prepare(
              `INSERT INTO goal_settings (
                id, target_monthly_income, swr_pct, expected_annual_return_pct, fee_pct, inflation_pct,
                ndx_weight_pct, spx_weight_pct, target_years, manual_capital, manual_monthly_contribution, updated_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
              ON CONFLICT(id) DO UPDATE SET
                target_monthly_income = excluded.target_monthly_income,
                swr_pct = excluded.swr_pct,
                expected_annual_return_pct = excluded.expected_annual_return_pct,
                fee_pct = excluded.fee_pct,
                inflation_pct = excluded.inflation_pct,
                ndx_weight_pct = excluded.ndx_weight_pct,
                spx_weight_pct = excluded.spx_weight_pct,
                target_years = excluded.target_years,
                manual_capital = excluded.manual_capital,
                manual_monthly_contribution = excluded.manual_monthly_contribution,
                updated_at = excluded.updated_at`,
            ).bind(
              'default',
              goal.targetMonthlyIncome,
              goal.swrPct,
              goal.expectedAnnualReturnPct,
              goal.feePct,
              goal.inflationPct,
              goal.ndxWeightPct,
              goal.spxWeightPct,
              goal.targetYears,
              goal.manualCapital,
              goal.manualMonthlyContribution,
              goal.updatedAt,
            ).run();
            return reply({ goal, extraCapitalSynced: false });
          } catch {
            return error('目标配置表尚未初始化，请先应用最新数据库迁移', 503);
          }
        }
        return error('目标配置表尚未初始化，请先应用最新数据库迁移', 503);
      }
      return reply({ goal });
    }
    if (path === `${base}/checkins/import` && method === 'POST') {
      let body;
      try { body = await readInput(request, 65_536); }
      catch (e) { return error(e instanceof SyntaxError ? '请求不是有效 JSON' : e.message || '导入内容无效', 400); }
      if (!Array.isArray(body?.rows) || !body.rows.length) return error('请提供至少一条待导入记录', 400);
      if (body.rows.length > 200) return error('单次最多导入 200 条记录', 400);
      let planRows;
      try {
        planRows = (await db.prepare('SELECT id, symbol, currency, portfolio_json FROM plans').bind().all()).results;
      } catch {
        planRows = (await db.prepare('SELECT id, symbol, currency FROM plans').bind().all()).results;
      }
      const planById = new Map(planRows.map(p => [p.id, p]));
      const planBySymbol = new Map();
      for (const p of planRows) {
        if (p.symbol !== 'PORTFOLIO' && !planBySymbol.has(p.symbol)) planBySymbol.set(p.symbol, p);
      }
      for (const p of planRows) {
        const pf = parsePortfolioJson(p.portfolio_json);
        if (!pf) continue;
        for (const leg of pf.legs) {
          if (!planBySymbol.has(leg.symbol)) planBySymbol.set(leg.symbol, p);
        }
      }
      const todayYmd = beijingDateParts(now).ymd;
      const minTs = Date.UTC(2000, 0, 1);
      const maxTs = now + 86_400_000;
      let imported = 0;
      let skipped = 0;
      const errors = [];
      for (let i = 0; i < body.rows.length; i++) {
        const item = body.rows[i] || {};
        const sym = typeof item.symbol === 'string' ? item.symbol.trim().toUpperCase() : '';
        const plan = (typeof item.planId === 'string' && planById.get(item.planId)) || (sym && planBySymbol.get(sym));
        if (!plan) { skipped++; errors.push(`第 ${i + 1} 行：未找到对应计划（${sym || '无代码'}）`); continue; }
        const rawAmt = Number(item.amount);
        if (!Number.isFinite(rawAmt) || rawAmt <= 0 || rawAmt > 1_000_000) { skipped++; errors.push(`第 ${i + 1} 行：金额无效`); continue; }
        const amount = Math.round(rawAmt * 100) / 100;
        const side = item.side === 'sell' || item.side === '卖出' ? 'sell' : 'buy';
        let unitPrice = null;
        let shares = null;
        if (item.unitPrice !== undefined && item.unitPrice !== '' && item.unitPrice !== null) {
          const p = Number(item.unitPrice);
          if (!Number.isFinite(p) || p <= 0 || p > 1_000_000) { skipped++; errors.push(`第 ${i + 1} 行：成交单价无效`); continue; }
          unitPrice = Math.round(p * 1e6) / 1e6;
          shares = Math.round((amount / unitPrice) * 1e6) / 1e6;
        }
        const timing = item.tradeTiming === 'after15' ? 'after15' : 'before15';
        let executedAt = now;
        if (typeof item.executedDate === 'string' && item.executedDate.trim()) {
          const d = item.executedDate.trim().slice(0, 10).replaceAll('/', '-');
          if (!isValidYmd(d) || d > todayYmd) { skipped++; errors.push(`第 ${i + 1} 行：日期无效（${item.executedDate}）`); continue; }
          executedAt = d === todayYmd ? now : beijingDateToMs(d, timing === 'after15' ? 16 : 14, 0);
        }
        if (!Number.isFinite(executedAt) || executedAt < minTs || executedAt > maxTs) { skipped++; errors.push(`第 ${i + 1} 行：日期超出范围`); continue; }
        let navDate = null;
        const targetSymbol = sym || plan.symbol;
        if (typeof item.navDate === 'string' && isValidYmd(item.navDate.trim())) {
          navDate = item.navDate.trim();
        } else if (isCnFundCode(targetSymbol) && unitPrice === null && side === 'buy') {
          navDate = resolveFundNavDate(executedAt, timing);
        }
        const note = typeof item.note === 'string' ? item.note.trim().slice(0, 100) : '';
        try {
          await insertExecutionRow(db, {
            id: crypto.randomUUID(),
            planId: plan.id,
            symbol: targetSymbol,
            amount,
            currency: plan.currency,
            unitPrice,
            shares,
            navDate,
            side,
            note,
            executedAt,
          });
          imported++;
        } catch (cause) {
          skipped++;
          errors.push(`第 ${i + 1} 行：${cause.message || '写入失败'}`);
        }
      }
      const [executions, { executionSummary, executionCashflows }] = await Promise.all([
        readExecutions(db),
        readExecutionSummaryAndCashflows(db),
      ]);
      return reply({ imported, skipped, errors: errors.slice(0, 10), executions, executionSummary, executionCashflows }, imported > 0 ? 201 : 400);
    }
    if (path === `${base}/checkins/sync-nav` && method === 'POST') {
      const backfill = await backfillPendingNavs(db, now, deps.fetcher ?? fetch);
      const [executions, { executionSummary, executionCashflows }] = await Promise.all([
        readExecutions(db),
        readExecutionSummaryAndCashflows(db),
      ]);
      return reply({ updated: backfill.updated, checked: backfill.checked, executions, executionSummary, executionCashflows });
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
      let plan;
      try {
        plan = await db.prepare('SELECT id, symbol, amount, currency, portfolio_json FROM plans WHERE id=?').bind(checkinMatch[1]).first();
      } catch {
        plan = await db.prepare('SELECT id, symbol, amount, currency FROM plans WHERE id=?').bind(checkinMatch[1]).first();
      }
      if (!plan) return error('找不到该计划', 404);
      const portfolio = parsePortfolioJson(plan.portfolio_json);
      let body = {};
      if ((request.headers.get('Content-Type') || '').includes('application/json')) {
        try { body = await readInput(request, 16_384); }
        catch (e) { return error(e instanceof SyntaxError ? '请求不是有效 JSON' : e.message || '打卡参数无效', 400); }
      }
      const allowedSymbols = portfolio ? new Set(portfolio.legs.map(leg => leg.symbol)) : null;
      const defaultSymbol = portfolio ? portfolio.legs[0].symbol : plan.symbol;
      const parseCheckinItem = (item) => {
        const requestedSymbol = typeof item?.symbol === 'string' && item.symbol.trim()
          ? item.symbol.trim().toUpperCase()
          : defaultSymbol;
        if (allowedSymbols && !allowedSymbols.has(requestedSymbol)) {
          return { error: `标的代码不在该组合内：${requestedSymbol}` };
        }
        if (!allowedSymbols && requestedSymbol !== plan.symbol) {
          return { error: `标的代码与该计划不匹配：${requestedSymbol}` };
        }
        const matchedLeg = portfolio?.legs.find(leg => leg.symbol === requestedSymbol);
        const fallbackAmount = matchedLeg
          ? Math.round(Number(plan.amount) * (matchedLeg.weightPct / 100) * 100) / 100
          : plan.amount;
        const rawAmount = item?.amount === undefined || item?.amount === '' ? fallbackAmount : Number(item.amount);
        if (!Number.isFinite(rawAmount) || rawAmount <= 0 || rawAmount > 1_000_000) return { error: '实投金额无效' };
        const amount = Math.round(rawAmount * 100) / 100;
        const side = item?.side === 'sell' ? 'sell' : 'buy';
        if (item?.side !== undefined && item.side !== 'buy' && item.side !== 'sell') return { error: '交易方向无效' };
        const hasPrice = item?.unitPrice !== undefined && item?.unitPrice !== '' && item?.unitPrice !== null;
        let unitPrice = null;
        let shares = null;
        if (hasPrice) {
          const rawPrice = Number(item.unitPrice);
          if (!Number.isFinite(rawPrice) || rawPrice <= 0 || rawPrice > 1_000_000) return { error: '成交单价无效' };
          unitPrice = Math.round(rawPrice * 1e6) / 1e6;
          shares = Math.round((amount / unitPrice) * 1e6) / 1e6;
        }
        const minTs = Date.UTC(2000, 0, 1);
        const maxTs = now + 86_400_000;
        const timing = item?.tradeTiming === 'after15' ? 'after15' : item?.tradeTiming === 'before15' ? 'before15' : 'auto';
        let executedAt = now;
        if (item?.executedDate !== undefined && item?.executedDate !== '' && item?.executedDate !== null) {
          if (!isValidYmd(item.executedDate)) return { error: '买入日期格式无效' };
          const todayYmd = beijingDateParts(now).ymd;
          if (item.executedDate > todayYmd) return { error: '买入日期不能晚于今天' };
          if (item.executedDate !== todayYmd) {
            const hour = timing === 'after15' ? 16 : 14;
            executedAt = beijingDateToMs(item.executedDate, hour, 0);
          }
        } else if (item?.executedAt !== undefined && item?.executedAt !== '' && item?.executedAt !== null) {
          const parsedTs = Number(item.executedAt);
          if (!Number.isFinite(parsedTs)) return { error: '买入时间无效' };
          executedAt = Math.trunc(parsedTs);
        }
        if (!Number.isFinite(executedAt) || executedAt < minTs || executedAt > maxTs) return { error: '买入日期超出有效范围' };
        let navDate = null;
        if (item?.navDate !== undefined && item?.navDate !== '' && item?.navDate !== null) {
          if (!isValidYmd(item.navDate)) return { error: '净值日期格式无效' };
          navDate = item.navDate;
        } else if (isCnFundCode(requestedSymbol) && unitPrice === null && side === 'buy') {
          navDate = resolveFundNavDate(executedAt, timing);
        }
        const note = typeof item?.note === 'string' ? item.note.trim().slice(0, 100) : '';
        return { symbol: requestedSymbol, amount, unitPrice, shares, navDate, side, note, executedAt };
      };

      const rawItems = Array.isArray(body?.items) ? body.items : [body];
      if (!rawItems.length || rawItems.length > 10) return error('单次打卡数量需在 1 至 10 条之间', 400);
      const parsedItems = [];
      for (const item of rawItems) {
        const parsed = parseCheckinItem(item);
        if (parsed.error) return error(parsed.error, 400);
        parsedItems.push(parsed);
      }

      const inserted = [];
      try {
        for (const item of parsedItems) {
          const execId = crypto.randomUUID();
          const stored = await insertExecutionRow(db, {
            id: execId, planId: plan.id, symbol: item.symbol, amount: item.amount, currency: plan.currency,
            unitPrice: item.unitPrice, shares: item.shares, navDate: item.navDate, side: item.side, note: item.note, executedAt: item.executedAt,
          });
          inserted.push(publicExecution({
            id: execId, plan_id: plan.id, symbol: item.symbol, amount: item.amount, currency: plan.currency,
            unit_price: item.unitPrice, shares: item.shares, nav_date: stored.navDate, side: stored.side, note: item.note, executed_at: item.executedAt,
          }));
        }
      } catch (cause) {
        return error(cause.message || '打卡记录保存失败', 503);
      }
      const { executionSummary, executionCashflows } = await readExecutionSummaryAndCashflows(db);
      return reply({
        execution: inserted[0],
        ...(Array.isArray(body?.items) ? { executions: inserted } : {}),
        executionSummary,
        executionCashflows,
      }, 201);
    }
    const execIdMatch = path.match(/^\/api\/plans\/checkins\/([\da-f-]{36})$/);
    if (method === 'PATCH' && execIdMatch) {
      let existing;
      for (const cols of [
        'id, plan_id, symbol, amount, currency, unit_price, shares, nav_date, side, note, executed_at',
        'id, plan_id, symbol, amount, currency, unit_price, shares, nav_date, note, executed_at',
        'id, plan_id, symbol, amount, currency, unit_price, shares, note, executed_at',
      ]) {
        try {
          existing = await db.prepare(`SELECT ${cols} FROM plan_executions WHERE id=?`).bind(execIdMatch[1]).first();
          break;
        } catch {
          // fallback
        }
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
      const { executionSummary, executionCashflows } = await readExecutionSummaryAndCashflows(db);
      return reply({
        execution: publicExecution({ ...existing, unit_price: unitPrice, shares, nav_date: navDate, note }),
        executionSummary,
        executionCashflows,
      });
    }
    if (method === 'DELETE' && execIdMatch) {
      const result = await db.prepare('DELETE FROM plan_executions WHERE id=?').bind(execIdMatch[1]).run();
      if (!result.meta.changes) return error('找不到该打卡记录', 404);
      const { executionSummary, executionCashflows } = await readExecutionSummaryAndCashflows(db);
      return reply({ ok: true, executionSummary, executionCashflows });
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
    const { symbol, amount, currency, frequency, day, time, active, dipThreshold = null, dipMultiplier = null, notifyQuote = true, portfolio = null } = input;
    const portfolioJson = portfolio ? JSON.stringify(portfolio) : null;
    const id = creating ? crypto.randomUUID() : idMatch[1];
    if (creating) {
      let result;
      try {
        result = await db.prepare(`INSERT INTO plans (id,symbol,amount,currency,frequency,day,time,active,next_at,created_at,dip_threshold,dip_multiplier,notify_quote,portfolio_json) SELECT ?,?,?,?,?,?,?,?,?,?,?,?,?,? WHERE (SELECT COUNT(*) FROM plans)<50`)
          .bind(id, symbol, amount, currency, frequency, day, time, +active, next, now, dipThreshold, dipMultiplier, +notifyQuote, portfolioJson).run();
      } catch {
        if (portfolioJson) return error('组合计划尚未完成数据库迁移，请先应用 0009_plan_portfolio.sql', 503);
        try {
          result = await db.prepare(`INSERT INTO plans (id,symbol,amount,currency,frequency,day,time,active,next_at,created_at,dip_threshold,dip_multiplier,notify_quote) SELECT ?,?,?,?,?,?,?,?,?,?,?,?,? WHERE (SELECT COUNT(*) FROM plans)<50`)
            .bind(id, symbol, amount, currency, frequency, day, time, +active, next, now, dipThreshold, dipMultiplier, +notifyQuote).run();
        } catch {
          try {
            result = await db.prepare(`INSERT INTO plans (id,symbol,amount,currency,frequency,day,time,active,next_at,created_at,dip_threshold,dip_multiplier) SELECT ?,?,?,?,?,?,?,?,?,?,?,? WHERE (SELECT COUNT(*) FROM plans)<50`)
              .bind(id, symbol, amount, currency, frequency, day, time, +active, next, now, dipThreshold, dipMultiplier).run();
          } catch {
            result = await db.prepare(`INSERT INTO plans (id,symbol,amount,currency,frequency,day,time,active,next_at,created_at) SELECT ?,?,?,?,?,?,?,?,?,? WHERE (SELECT COUNT(*) FROM plans)<50`)
              .bind(id, symbol, amount, currency, frequency, day, time, +active, next, now).run();
          }
        }
      }
      if (!result.meta.changes) return error('最多保存 50 条计划', 409);
    } else {
      let result;
      try {
        result = await db.prepare(`UPDATE plans SET symbol=?,amount=?,currency=?,frequency=?,day=?,time=?,active=?,next_at=?,retry_at=0,claim=NULL,dip_threshold=?,dip_multiplier=?,notify_quote=?,portfolio_json=? WHERE id=?`)
          .bind(symbol, amount, currency, frequency, day, time, +active, next, dipThreshold, dipMultiplier, +notifyQuote, portfolioJson, id).run();
      } catch {
        if (portfolioJson) return error('组合计划尚未完成数据库迁移，请先应用 0009_plan_portfolio.sql', 503);
        try {
          result = await db.prepare(`UPDATE plans SET symbol=?,amount=?,currency=?,frequency=?,day=?,time=?,active=?,next_at=?,retry_at=0,claim=NULL,dip_threshold=?,dip_multiplier=?,notify_quote=? WHERE id=?`)
            .bind(symbol, amount, currency, frequency, day, time, +active, next, dipThreshold, dipMultiplier, +notifyQuote, id).run();
        } catch {
          try {
            result = await db.prepare(`UPDATE plans SET symbol=?,amount=?,currency=?,frequency=?,day=?,time=?,active=?,next_at=?,retry_at=0,claim=NULL,dip_threshold=?,dip_multiplier=? WHERE id=?`)
              .bind(symbol, amount, currency, frequency, day, time, +active, next, dipThreshold, dipMultiplier, id).run();
          } catch {
            result = await db.prepare(`UPDATE plans SET symbol=?,amount=?,currency=?,frequency=?,day=?,time=?,active=?,next_at=?,retry_at=0,claim=NULL WHERE id=?`)
              .bind(symbol, amount, currency, frequency, day, time, +active, next, id).run();
          }
        }
      }
      if (!result.meta.changes) return error('找不到该计划', 404);
    }
    return reply({ plan: publicPlan({ ...input, id, next_at: next }) }, creating ? 201 : 200);
  } catch {
    return error('定投服务暂时不可用，请稍后重试', 503);
  }
}
