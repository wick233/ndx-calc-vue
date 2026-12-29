<script setup>
import { planFields } from '../core/plan-form.js';
import ReturnGuide from './ReturnGuide.vue';
import { fxObservation, latestQuote } from '../data/market-service.js';
import { computed, nextTick, onMounted, ref } from 'vue';
import BackupPanel from './BackupPanel.vue';
import PlanPerformance from './PlanPerformance.vue';
import { buildExecutionStats, summarizePlans, valuePlan } from '../core/plan-ledger.js';
import {
  loadCalculatorDefaults,
  mapSymbolToCalcIdx,
  projectPlanCompounding,
  resolvePlanFeePct,
} from '../core/plan-projection.js';
import { computePortfolioDashboard } from '../core/portfolio-stats.js';
import { useTheme } from '../core/theme.js';
import { fundPresets } from '../data/fund-disclosures.js';
import { parsePlanSymbol, storeCalcDraft, storePlanSelection } from '../data/market-plan.js';
import PlanCard from './PlanCard.vue';
import PlanCheckin from './PlanCheckin.vue';
import PlanEditor from './PlanEditor.vue';
import PlanHistory from './PlanHistory.vue';
import PlanNotifications from './PlanNotifications.vue';
import { usePlanEditor } from './usePlanEditor.js';
import { usePlanCheckin } from './usePlanCheckin.js';
import { amountFormat, formatCompactMoney, isCnFund, isQuoteFetchable, planDisplayTitle } from './planDisplay.js';

const fxSnapshot = fxObservation(window.FX_DATA);
const { toggleLabel, toggleTheme } = useTheme();
const endpoint = '/api/plans';
const loginPath = `${endpoint}/login`;
const plans = ref(null);
const executions = ref([]);
const executionSummary = ref(null);
const executionCashflows = ref(null);
const hasMoreExecutions = ref(false);
const checkinFilter = ref('all');
const quotesBySymbol = ref({});
const barkConfigured = ref(false);
const webhookConfigured = ref(false);
const loading = ref(true);
const pending = ref(false);
const error = ref('');
const status = ref('');
const feedbackArea = ref('form');
const loginUrl = ref('');
const deleteDialog = ref(null);
const deleting = ref(null);
const listHeading = ref(null);
const calcDefaults = loadCalculatorDefaults();
const anyNotifyConfigured = computed(() => barkConfigured.value || webhookConfigured.value);
const executionStats = computed(() => buildExecutionStats(executionSummary.value, executions.value));

const portfolioDashboard = computed(() => computePortfolioDashboard({
  plans: plans.value || [],
  executions: executions.value,
  executionCashflows: executionCashflows.value,
  hasMoreExecutions: hasMoreExecutions.value,
  summaryMap: executionStats.value,
  quotesBySymbol: quotesBySymbol.value,
  fxRate: fxSnapshot.rate,
}));
const portfolioOverview = computed(() => summarizePlans(plans.value, executionStats.value));
class RequestError extends Error {}

const ledger = {
  endpoint, request, pending, feedbackArea, status, error, mutate, plans, executions,
  executionSummary, executionCashflows, refreshQuotesForPricedHoldings, checkinFilter,
  executionStats, hasMoreExecutions,
};
const editor = usePlanEditor({
  pending, feedbackArea, status, error, mutate, savePlan, postPlanCheckinEntries,
  calcDefaults, executionStats, planValuation,
});
const { editing, editPlan, resetForm, restoreDraft, previewRate, previewYears, pendingInitialCheckin } = editor;
const checkin = usePlanCheckin({
  endpoint, quotesBySymbol, fetchLatestClose, feedbackArea, error, mutate, postPlanCheckinEntries,
});
const { openCheckin, checkinPlanId } = checkin;

const portfolioLongTermProjection = computed(() => {
  if (!portfolioOverview.value) return null;
  const fx = portfolioDashboard.value.fxRate;
  const monthlyCny = portfolioOverview.value.monthlyByCurrency.CNY + portfolioOverview.value.monthlyByCurrency.USD * fx;
  const currentCny = portfolioDashboard.value.totalMarketValueCny || 0;
  if (!(monthlyCny > 0) && !(currentCny > 0)) return null;
  const rate = Number(previewRate.value);
  const validRate = Number.isFinite(rate) && rate >= -10 && rate <= 30 ? rate : 12;
  return projectPlanCompounding({
    lump: currentCny,
    monthly: monthlyCny,
    annualRatePct: validRate,
    feePct: calcDefaults.fee,
    years: 10,
  });
});

function sendPlanToCalculator(plan) {
  const val = planValuation(plan);
  const stat = executionStats.value.get(plan.id);
  const lump = val?.value > 0 ? val.value : (stat?.pricedAmount > 0 ? stat.pricedAmount : (stat?.total || 0));
  const rate = Number(previewRate.value);
  storeCalcDraft({
    lump: Math.round(lump),
    amount: Number(plan.amount) || 1000,
    frequency: plan.frequency,
    rate: Number.isFinite(rate) && rate >= -10 && rate <= 30 ? rate : 12,
    fee: resolvePlanFeePct(plan.symbol, fundPresets, calcDefaults.fee),
    yrs: previewYears.value,
    idx: plan.portfolio ? 'mix' : mapSymbolToCalcIdx(plan.symbol),
  });
}

function planValuation(plan) {
  return valuePlan(plan, executionStats.value, quotesBySymbol.value);
}

async function fetchLatestClose(symbol) {
  if (!isQuoteFetchable(symbol)) return null;
  try {
    const quote = await latestQuote(symbol, isCnFund(symbol));
    if (quote) quotesBySymbol.value = { ...quotesBySymbol.value, [symbol]: quote };
    return quote;
  } catch { return null; }
}

async function refreshQuotesForPricedHoldings() {
  if (!plans.value?.length) return;
  const needed = new Set();
  for (const plan of plans.value) {
    const stat = executionStats.value.get(plan.id);
    if (!stat || !(stat.totalShares > 0)) continue;
    if (plan.portfolio?.legs?.length && stat.bySymbol) {
      for (const legStat of Object.values(stat.bySymbol)) {
        if (legStat.totalShares > 0 && isQuoteFetchable(legStat.symbol) && !quotesBySymbol.value[legStat.symbol]) {
          needed.add(legStat.symbol);
        }
      }
    } else if (isQuoteFetchable(plan.symbol) && !quotesBySymbol.value[plan.symbol]) {
      needed.add(plan.symbol);
    }
  }
  await Promise.all([...needed].map(symbol => fetchLatestClose(symbol)));
}

async function request(path, options) {
  const response = await fetch(path, { redirect: 'manual', cache: 'no-store', ...options });
  if (response.status === 401 || response.status === 403) {
    plans.value = null;
    resetForm();
    const data = await response.json().catch(() => null);
    loginUrl.value = response.status === 401 && data?.loginUrl === loginPath ? loginPath : '';
    throw new RequestError(response.status === 403 ? '无法访问定投计划，请从正式域名打开。' : '请登录后查看定投计划。');
  }
  if (response.status === 503) {
    throw new RequestError(path === `${endpoint}/test` ? 'Bark 通知服务尚未配置。' : '定投提醒服务尚未配置。');
  }
  if (!response.ok) throw new Error();
  return response.json();
}

async function loadPlans(feedback = '') {
  loading.value = true;
  error.value = '';
  loginUrl.value = '';
  try {
    const data = await request(endpoint);
    if (!Array.isArray(data?.plans) || typeof data.barkConfigured !== 'boolean') throw new Error();
    plans.value = data.plans;
    executions.value = Array.isArray(data.executions) ? data.executions : [];
    executionSummary.value = Array.isArray(data.executionSummary) ? data.executionSummary : null;
    executionCashflows.value = Array.isArray(data.executionCashflows) ? data.executionCashflows : null;
    hasMoreExecutions.value = executions.value.length >= 100;
    barkConfigured.value = data.barkConfigured;
    webhookConfigured.value = Boolean(data.webhookConfigured);
    if (data.autoFilledNavCount > 0) {
      feedbackArea.value = 'checkins';
      status.value = `已自动补录 ${data.autoFilledNavCount} 条国内基金确认净值。`;
    }
    await restoreDraft();
    refreshQuotesForPricedHoldings();
  } catch (cause) {
    error.value = loginUrl.value && feedback ? feedback : cause instanceof RequestError ? cause.message : '无法读取定投计划，请稍后重试。';
  } finally {
    loading.value = false;
  }
}

async function logout() {
  if (pending.value) return;
  pending.value = true;
  try {
    await request(`${endpoint}/logout`, { method: 'POST' });
    plans.value = null;
    executions.value = [];
    executionSummary.value = null;
    executionCashflows.value = null;
    resetForm();
    status.value = '';
    await loadPlans();
  } catch {
    error.value = '无法退出登录，请稍后重试。';
    feedbackArea.value = 'session';
  } finally {
    pending.value = false;
  }
}

async function mutate(area, action, fallback) {
  if (pending.value || !plans.value) return;
  feedbackArea.value = area;
  pending.value = true;
  error.value = '';
  status.value = '';
  try {
    status.value = await action();
  } catch (cause) {
    error.value = cause instanceof RequestError ? cause.message : fallback;
  } finally {
    pending.value = false;
  }
}

async function savePlan(payload, existing) {
  const path = existing ? `${endpoint}/${encodeURIComponent(existing.id)}` : endpoint;
  const data = await request(path, {
    method: existing ? 'PUT' : 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(existing ? { ...payload, active: existing.active } : payload),
  });
  const plan = data?.plan;
  if (plan?.id == null || (existing && plan.id !== existing.id)) throw new Error();
  plans.value = existing ? plans.value.map(row => row.id === plan.id ? plan : row) : [...plans.value, plan];
  return plan;
}

async function postPlanCheckinEntries(planId, body) {
  const data = await request(`${endpoint}/${encodeURIComponent(planId)}/checkins`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const added = Array.isArray(data?.executions) ? data.executions : (data?.execution ? [data.execution] : []);
  if (!added.length || added.some(item => !item?.id)) throw new Error();
  executions.value = [...added, ...executions.value].sort((a, b) => (b.executedAt || 0) - (a.executedAt || 0));
  if (Array.isArray(data.executionSummary)) executionSummary.value = data.executionSummary;
  if (Array.isArray(data.executionCashflows)) executionCashflows.value = data.executionCashflows;
  if (added.some(item => item.shares > 0)) refreshQuotesForPricedHoldings();
  return added;
}

function togglePlan(plan) {
  return mutate('list', async () => {
    const updated = await savePlan(planFields(plan), { ...plan, active: !plan.active });
    if (editing.value?.id === updated.id) editing.value = updated;
    return updated.active ? '计划已恢复。' : '计划已暂停。';
  }, '无法更新计划状态，请稍后重试。');
}

function askToDelete(plan) {
  if (pending.value) return;
  deleting.value = plan;
  deleteDialog.value.showModal();
}

function cancelDelete() {
  deleteDialog.value.close();
  deleting.value = null;
}

function confirmDelete() {
  const plan = deleting.value;
  cancelDelete();
  if (!plan) return;
  return mutate('list', async () => {
    const data = await request(`${endpoint}/${encodeURIComponent(plan.id)}`, { method: 'DELETE' });
    if (data?.ok !== true) throw new Error();
    plans.value = plans.value.filter(row => row.id !== plan.id);
    executions.value = executions.value.filter(row => row.planId !== plan.id);
    if (Array.isArray(executionSummary.value)) {
      executionSummary.value = executionSummary.value.filter(row => row.planId !== plan.id);
    }
    if (Array.isArray(executionCashflows.value)) {
      executionCashflows.value = executionCashflows.value.filter(row => row.planId !== plan.id);
    }
    if (checkinFilter.value === plan.id) checkinFilter.value = 'all';
    if (editing.value?.id === plan.id) resetForm();
    if (checkinPlanId.value === plan.id) checkinPlanId.value = null;
    if (pendingInitialCheckin.value?.planId === plan.id) editor.dismissInitialPrincipalCheckin();
    await nextTick();
    listHeading.value?.focus();
    return '计划已删除。';
  }, '无法删除计划，请稍后重试。');
}

function sendTest() {
  if (!anyNotifyConfigured.value) return;
  const label = webhookConfigured.value ? '测试通知' : 'Bark 测试通知';
  return mutate('bark', async () => {
    const data = await request(`${endpoint}/test`, { method: 'POST' });
    if (data?.ok !== true) throw new Error();
    return `${label}已发送。`;
  }, `无法发送 ${label}，请稍后重试。`);
}

onMounted(() => {
  document.title = '定投提醒';
  const params = new URLSearchParams(window.location.search);
  const selection = parsePlanSymbol(params.get('symbol'));
  if (selection) storePlanSelection(selection.symbol);
  const result = params.get('login');
  const feedback = result === 'denied' ? '这个 GitHub 账号没有权限，请切换账号后重试。' : result === 'failed' ? 'GitHub 登录未完成，请重新登录。' : '';
  if (feedback) window.history.replaceState(null, '', '/plans');
  loadPlans(feedback);
});
</script>

<template>
  <main class="wrap plans-page">
    <header>
      <h1>定投提醒</h1>
      <div class="plans-row">
        <a href="/" class="btn">返回计算器</a>
        <a href="/goal" class="btn">退休目标</a>
        <a href="/market" class="btn">行情</a>
        <a href="/top100" class="btn">Top100</a>
        <a href="/qqq-frequency" class="btn">频率对比</a>
        <button class="btn" type="button" @click="toggleTheme">{{ toggleLabel }}</button>
        <button v-if="plans" class="btn" type="button" :disabled="pending" @click="logout">退出登录</button>
      </div>
    </header>
    <p class="sub">私人定投计划 · 所有时间均为北京时间（Asia/Shanghai）。提醒不会自动下单。</p>
    <p v-if="loading" role="status">正在加载定投计划…</p>
    <p v-if="error && (!plans || feedbackArea === 'session')" role="alert">{{ error }}</p>
    <div v-if="!plans && error && !loading" class="plans-row">
      <a v-if="loginUrl" :href="loginUrl" class="btn">用 GitHub 登录</a>
      <button class="btn" type="button" @click="loadPlans()">重新加载</button>
    </div>
    <template v-if="plans">
      <section v-if="portfolioOverview" class="plans-panel plans-overview" aria-label="计划总览">
        <div>
          <small>启用计划</small>
          <strong>{{ portfolioOverview.activeCount }} 条<span v-if="portfolioOverview.pausedCount" class="sub">（暂停 {{ portfolioOverview.pausedCount }}）</span></strong>
        </div>
        <div>
          <small>等效月定投预算</small>
          <strong>
            <span v-if="portfolioOverview.monthlyByCurrency.CNY > 0">¥{{ amountFormat.format(portfolioOverview.monthlyByCurrency.CNY) }}</span>
            <span v-if="portfolioOverview.monthlyByCurrency.CNY > 0 && portfolioOverview.monthlyByCurrency.USD > 0"> + </span>
            <span v-if="portfolioOverview.monthlyByCurrency.USD > 0">${{ amountFormat.format(portfolioOverview.monthlyByCurrency.USD) }}</span>
            <span v-if="portfolioOverview.monthlyByCurrency.CNY === 0 && portfolioOverview.monthlyByCurrency.USD === 0">0</span>
          </strong>
        </div>
        <div>
          <small>累计打卡</small>
          <strong>{{ portfolioOverview.totalCheckins }} 次</strong>
        </div>
        <div v-if="portfolioOverview.investedByCurrency.CNY > 0 || portfolioOverview.investedByCurrency.USD > 0">
          <small>累计实投总额</small>
          <strong>
            <span v-if="portfolioOverview.investedByCurrency.CNY > 0">¥{{ amountFormat.format(portfolioOverview.investedByCurrency.CNY) }}</span>
            <span v-if="portfolioOverview.investedByCurrency.CNY > 0 && portfolioOverview.investedByCurrency.USD > 0"> + </span>
            <span v-if="portfolioOverview.investedByCurrency.USD > 0">${{ amountFormat.format(portfolioOverview.investedByCurrency.USD) }}</span>
          </strong>
        </div>
        <div v-if="portfolioLongTermProjection">
          <small>坚持 10 年预计总资产</small>
          <strong>{{ formatCompactMoney(portfolioLongTermProjection.value, 'CNY') }}</strong>
          <span class="sub">按启用计划 + 现有持仓 · 净年化 {{ portfolioLongTermProjection.netRatePct.toFixed(1) }}%</span>
        </div>
      </section>

      <section v-if="portfolioDashboard.hasValuation" class="plans-panel plans-pnl-panel" aria-labelledby="pnl-dashboard-title">
        <ReturnGuide view="plans" />
        <div class="plans-checkins-head">
          <h2 id="pnl-dashboard-title">实盘收益总览</h2>
          <span class="sub">折人民币参考汇率 1 USD ≈ ¥{{ portfolioDashboard.fxRate.toFixed(2) }}（{{ fxSnapshot.label }}） · <a href="/goal">退休目标与差距 →</a></span>
        </div>
        <PlanPerformance :portfolio-dashboard="portfolioDashboard" :quotes="quotesBySymbol" />
      </section>

      <section class="plans-panel" aria-labelledby="plans-list-title">
        <h2 id="plans-list-title" ref="listHeading" tabindex="-1">我的计划</h2>
        <p v-if="!plans.length">暂无定投计划。</p>
        <PlanCard v-for="(plan, index) in plans" :key="plan.id"
          :plan="plan" :index="index" :stats="executionStats.get(plan.id)" :valuation="planValuation(plan)"
          :quote="quotesBySymbol[plan.symbol]" :pending="pending"
          @checkin="openCheckin" @edit="editPlan" @calculate="sendPlanToCalculator"
          @toggle="togglePlan" @delete="askToDelete">
          <PlanCheckin v-if="checkinPlanId === plan.id" :plan="plan" :checkin="checkin"
            :quotes-by-symbol="quotesBySymbol" :pending="pending" />
        </PlanCard>
        <template v-if="feedbackArea === 'list'">
          <p v-if="error" role="alert">{{ error }}</p>
          <p v-if="status" role="status">{{ status }}</p>
        </template>
      </section>
      <dialog ref="deleteDialog" class="plans-panel plans-dialog" role="alertdialog"
        aria-labelledby="delete-plan-title" aria-describedby="delete-plan-note" @cancel.prevent="cancelDelete">
        <h2 id="delete-plan-title">删除 {{ deleting ? planDisplayTitle(deleting) : '' }} 计划？</h2>
        <p id="delete-plan-note">删除后无法恢复，也不会再安排这条计划的提醒。</p>
        <div class="plans-row">
          <button type="button" class="btn" autofocus @click="cancelDelete">取消</button>
          <button type="button" class="btn" @click="confirmDelete">确认删除</button>
        </div>
      </dialog>

      <PlanEditor :editor="editor" :pending="pending">
        <template v-if="feedbackArea === 'form'">
          <p v-if="error" role="alert">{{ error }}</p>
          <p v-if="status" role="status">{{ status }}</p>
        </template>
      </PlanEditor>
      <PlanHistory :ledger="ledger" />
      <BackupPanel @restored="loadPlans()" />
      <PlanNotifications :bark-configured="barkConfigured" :webhook-configured="webhookConfigured"
        :pending="pending" @test="sendTest">
        <template v-if="feedbackArea === 'bark'">
          <p v-if="error" role="alert">{{ error }}</p>
          <p v-if="status" role="status">{{ status }}</p>
        </template>
      </PlanNotifications>
    </template>
  </main>
</template>

<style scoped src="./plan-performance.css"></style>
<style>
.plans-page { max-width: 760px; }
.plans-page h2 { font-size: 17px; margin: 0 0 12px; }
.plans-page h3 { font-size: 16px; margin: 0; }
.plans-page p { overflow-wrap: anywhere; }
.plans-page .plans-panel {
  background: var(--surface-1);
  border: 1px solid var(--border);
  border-radius: 12px;
  padding: 16px;
  margin-top: 16px;
}

.plans-page .plans-panel article { border-top: 1px solid var(--border); padding: 14px 0; }
.plans-page .plans-panel article:last-child { padding-bottom: 0; }
.plans-page .plans-panel p { margin: 8px 0; }
.plans-page .plans-dialog { color: var(--text-primary); margin: auto; max-width: calc(100% - 32px); }
.plans-page .plans-dialog::backdrop { background: rgb(0 0 0 / 55%); }
.plans-page .plans-row { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.plans-page .plans-checkins-head { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 8px; margin-bottom: 8px; }
.plans-page .plans-checkins-head h2 { margin: 0; }
.plans-page .plans-badge { color: var(--text-secondary); font-size: 12px; border: 1px solid var(--border); border-radius: 999px; padding: 2px 8px; }
.plans-page .plans-badge-sell { color: #b64c45; border-color: rgba(182, 76, 69, 0.45); margin-right: 4px; }
.plans-page .btn:disabled { cursor: not-allowed; opacity: 0.55; }
.plans-page a.btn { text-decoration: none; }
</style>
