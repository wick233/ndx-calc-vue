<script setup>
import { computed, nextTick, onMounted, ref } from 'vue';
import FundDisclosure from './FundDisclosure.vue';
import { fundPresets } from '../data/fund-disclosures.js';
import { findMarketInstrument } from '../data/market.js';
import { consumePlanDraft, consumePlanSelection, storePlanSelection } from '../data/market-plan.js';

const endpoint = '/api/plans';
const loginPath = `${endpoint}/login`;
const weekdays = ['一', '二', '三', '四', '五', '六', '日'];
const fundsByCode = new Map(fundPresets.map(fund => [fund.code, fund]));
const dateFormat = new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});
const amountFormat = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 2 });
const plans = ref(null);
const executions = ref([]);
const barkConfigured = ref(false);
const webhookConfigured = ref(false);
const loading = ref(true);
const pending = ref(false);
const error = ref('');
const status = ref('');
const feedbackArea = ref('form');
const loginUrl = ref('');
const editing = ref(null);
const checkinPlanId = ref(null);
const checkinAmount = ref('');
const checkinNote = ref('');
const symbolField = ref(null);
const deleteDialog = ref(null);
const deleting = ref(null);
const listHeading = ref(null);
const newPlan = () => ({ symbol: '', amount: '', currency: 'USD', frequency: 'monthly', day: 1, time: '09:00' });
const form = ref(newPlan());
const selectedFund = computed(() => fundsByCode.get(form.value.symbol.trim()));
const anyNotifyConfigured = computed(() => barkConfigured.value || webhookConfigured.value);
const executionStats = computed(() => {
  const map = new Map();
  for (const row of executions.value) {
    const prev = map.get(row.planId) || { count: 0, total: 0 };
    prev.count += 1;
    prev.total += Number(row.amount) || 0;
    map.set(row.planId, prev);
  }
  return map;
});

class RequestError extends Error {}

function resetForm() {
  form.value = newPlan();
  editing.value = null;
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
    barkConfigured.value = data.barkConfigured;
    webhookConfigured.value = Boolean(data.webhookConfigured);
    const pendingSymbol = consumePlanSelection();
    const draft = consumePlanDraft();
    const selection = findMarketInstrument(new URLSearchParams(window.location.search).get('symbol') ?? pendingSymbol);
    if (selection) {
      form.value = { ...newPlan(), symbol: selection.code, currency: selection.currency };
      window.history.replaceState(null, '', '/plans');
      await nextTick();
      symbolField.value?.focus();
    } else if (draft?.symbol) {
      form.value = {
        ...newPlan(),
        symbol: String(draft.symbol).toUpperCase(),
        amount: draft.amount > 0 ? String(draft.amount) : '',
        currency: draft.currency === 'USD' ? 'USD' : 'CNY',
        frequency: draft.frequency === 'weekly' ? 'weekly' : 'monthly',
      };
      await nextTick();
      symbolField.value?.focus();
    }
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

function planFields({ symbol, amount, currency, frequency, day, time }) {
  return { symbol, amount, currency, frequency, day, time };
}

async function editPlan(plan) {
  editing.value = plan;
  form.value = { ...planFields(plan), amount: String(plan.amount) };
  error.value = '';
  status.value = '';
  await nextTick();
  symbolField.value?.focus();
}

function cancelEdit() {
  error.value = '';
  resetForm();
}

function changeFrequency() {
  form.value.day = 1;
  if (editing.value) return;
  const amount = Number(form.value.amount.trim());
  if (!Number.isFinite(amount) || amount <= 0) return;
  const ratio = form.value.frequency === 'weekly' ? 12 / 52 : 52 / 12;
  const converted = Math.round(amount * ratio * 100) / 100;
  if (converted > 0) form.value.amount = String(converted);
}

function validationError(plan, rawAmount) {
  if (!/^[A-Z0-9.-]{1,15}$/.test(plan.symbol)) return '请输入 1–15 位标的代码，仅支持英文字母、数字、点和连字符。';
  if (!/^(?:\d+(?:\.\d{1,2})?|\.\d{1,2})$/.test(rawAmount) || !(plan.amount > 0 && plan.amount <= 1e8)) {
    return '请输入大于 0 且不超过 100,000,000 的金额，最多两位小数。';
  }
  if (!['USD', 'CNY'].includes(plan.currency)) return '请选择美元或人民币。';
  const max = plan.frequency === 'weekly' ? 7 : plan.frequency === 'monthly' ? 31 : 0;
  if (!Number.isInteger(plan.day) || plan.day < 1 || plan.day > max) return '请选择有效的提醒日期。';
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(plan.time)) return '请选择有效的提醒时间。';
  return '';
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

function chooseFund(event) {
  const fund = fundsByCode.get(event.target.value);
  form.value.symbol = fund?.code ?? '';
  if (fund) form.value.currency = 'CNY';
}

function submitPlan() {
  if (pending.value) return;
  feedbackArea.value = 'form';
  status.value = '';
  const rawAmount = form.value.amount.trim();
  const payload = {
    ...planFields(form.value),
    symbol: form.value.symbol.trim().toUpperCase(),
    amount: Number(rawAmount),
  };
  error.value = validationError(payload, rawAmount);
  if (error.value) return;
  const existing = editing.value;
  return mutate('form', async () => {
    await savePlan(payload, existing);
    resetForm();
    return existing ? '计划已更新。' : '计划已创建。';
  }, '无法保存计划，请稍后重试。');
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
    if (editing.value?.id === plan.id) resetForm();
    if (checkinPlanId.value === plan.id) checkinPlanId.value = null;
    await nextTick();
    listHeading.value?.focus();
    return '计划已删除。';
  }, '无法删除计划，请稍后重试。');
}

function openCheckin(plan) {
  checkinPlanId.value = plan.id;
  checkinAmount.value = String(plan.amount);
  checkinNote.value = '';
}

function submitCheckin(plan) {
  const amt = Number(checkinAmount.value);
  if (!Number.isFinite(amt) || amt <= 0 || amt > 1_000_000) {
    feedbackArea.value = 'list';
    error.value = '请输入有效的实投金额。';
    return;
  }
  return mutate('list', async () => {
    const data = await request(`${endpoint}/${encodeURIComponent(plan.id)}/checkins`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ amount: amt, note: checkinNote.value.trim() }),
    });
    if (!data?.execution?.id) throw new Error();
    executions.value = [data.execution, ...executions.value].slice(0, 100);
    checkinPlanId.value = null;
    return `已记录 ${plan.symbol} 实盘买入 ${amountFormat.format(data.execution.amount)} ${plan.currency}。`;
  }, '无法记录打卡，请稍后重试。');
}

function deleteExecution(exec) {
  return mutate('checkins', async () => {
    const data = await request(`${endpoint}/checkins/${encodeURIComponent(exec.id)}`, { method: 'DELETE' });
    if (data?.ok !== true) throw new Error();
    executions.value = executions.value.filter(row => row.id !== exec.id);
    return '打卡记录已删除。';
  }, '无法删除打卡记录，请稍后重试。');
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

function nextReminder(nextAt) {
  return Number.isFinite(nextAt) ? dateFormat.format(nextAt) : '暂无安排';
}

onMounted(() => {
  document.title = '定投提醒';
  const params = new URLSearchParams(window.location.search);
  const selection = findMarketInstrument(params.get('symbol'));
  if (selection) storePlanSelection(selection.code);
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
        <a href="/market" class="btn">行情</a>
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
      <section class="plans-panel" aria-labelledby="plans-list-title">
        <h2 id="plans-list-title" ref="listHeading" tabindex="-1">我的计划</h2>
        <p v-if="!plans.length">暂无定投计划。</p>
        <article v-for="(plan, index) in plans" :key="plan.id" :aria-labelledby="`plan-title-${index}`">
          <div class="plans-row">
            <h3 :id="`plan-title-${index}`">{{ plan.symbol }}</h3>
            <span class="plans-badge">{{ plan.active ? '已启用' : '已暂停' }}</span>
          </div>
          <p>{{ amountFormat.format(plan.amount) }} {{ plan.currency }} · {{ plan.frequency === 'weekly' ? `每周${weekdays[plan.day - 1]}` : `每月 ${plan.day} 日` }} {{ plan.time }}</p>
          <p v-if="fundsByCode.has(plan.symbol)">{{ fundsByCode.get(plan.symbol).name }}</p>
          <p>下次提醒：<span>{{ nextReminder(plan.nextAt) }}</span></p>
          <p v-if="executionStats.has(plan.id)" class="sub">
            已打卡 {{ executionStats.get(plan.id).count }} 次 · 累计实投 {{ amountFormat.format(executionStats.get(plan.id).total) }} {{ plan.currency }}
          </p>
          <FundDisclosure v-if="fundsByCode.has(plan.symbol)" :key="plan.symbol" :fund="fundsByCode.get(plan.symbol)" />
          <div class="plans-row">
            <button type="button" class="btn" :disabled="pending" @click="openCheckin(plan)">已买入打卡</button>
            <button type="button" class="btn" :disabled="pending" @click="editPlan(plan)">编辑</button>
            <button type="button" class="btn" :disabled="pending" @click="togglePlan(plan)">{{ plan.active ? '暂停' : '恢复' }}</button>
            <button type="button" class="btn" :disabled="pending" @click="askToDelete(plan)">删除</button>
          </div>
          <form v-if="checkinPlanId === plan.id" class="plans-checkin-form" @submit.prevent="submitCheckin(plan)">
            <label>实投金额 ({{ plan.currency }}) <input v-model="checkinAmount" type="number" step="0.01" min="0.01" max="1000000" required></label>
            <label>备注（可选） <input v-model="checkinNote" type="text" maxlength="100" placeholder="如：净值 1.85 / 加仓"></label>
            <div class="plans-row">
              <button type="submit" class="btn" :disabled="pending">确认打卡</button>
              <button type="button" class="btn" :disabled="pending" @click="checkinPlanId = null">取消</button>
            </div>
          </form>
        </article>
        <template v-if="feedbackArea === 'list'">
          <p v-if="error" role="alert">{{ error }}</p>
          <p v-if="status" role="status">{{ status }}</p>
        </template>
      </section>
      <dialog ref="deleteDialog" class="plans-panel plans-dialog" role="alertdialog"
        aria-labelledby="delete-plan-title" aria-describedby="delete-plan-note" @cancel.prevent="cancelDelete">
        <h2 id="delete-plan-title">删除 {{ deleting?.symbol }} 计划？</h2>
        <p id="delete-plan-note">删除后无法恢复，也不会再安排这条计划的提醒。</p>
        <div class="plans-row">
          <button type="button" class="btn" autofocus @click="cancelDelete">取消</button>
          <button type="button" class="btn" @click="confirmDelete">确认删除</button>
        </div>
      </dialog>

      <section class="plans-panel" aria-labelledby="plans-form-title">
        <h2 id="plans-form-title">{{ editing ? `编辑 ${editing.symbol} 计划` : '新建计划' }}</h2>
        <form novalidate @submit.prevent="submitPlan">
          <fieldset :disabled="pending" aria-labelledby="plans-form-title">
            <div class="plans-fields">
              <div class="plans-field fund-presets">
                <label for="plan-fund">常用基金</label>
                <select id="plan-fund" :value="selectedFund?.code ?? ''" @change="chooseFund">
                  <option value="">手动输入</option>
                  <option v-for="fund in fundPresets" :key="fund.code" :value="fund.code">{{ fund.code }} · {{ fund.name }}</option>
                </select>
                <p v-if="selectedFund?.listed" class="sub">场内 ETF，通过券商账户交易，佣金以券商为准。</p>
                <p v-else-if="selectedFund" class="sub">{{ selectedFund.purchase }}</p>
                <FundDisclosure v-if="selectedFund" :key="selectedFund.code" :fund="selectedFund" />
              </div>
              <label>标的代码 <input ref="symbolField" v-model="form.symbol" type="text" required autocapitalize="characters" spellcheck="false" placeholder="如 QQQ 或 021000"></label>
              <label>每次金额 <input v-model="form.amount" type="text" required inputmode="decimal" placeholder="100.00"></label>
              <div class="plans-field">
                <label for="plan-currency">币种</label>
                <select id="plan-currency" v-model="form.currency"><option value="USD">USD 美元</option><option value="CNY">CNY 人民币</option></select>
              </div>
              <div class="plans-field">
                <label for="plan-frequency">频率</label>
                <select id="plan-frequency" v-model="form.frequency" @change="changeFrequency"><option value="monthly">每月</option><option value="weekly">每周</option></select>
              </div>
              <div v-if="form.frequency === 'weekly'" class="plans-field">
                <label for="plan-weekday">每周星期</label>
                <select id="plan-weekday" key="weekly" v-model.number="form.day">
                  <option v-for="(name, index) in weekdays" :key="name" :value="index + 1">星期{{ name }}</option>
                </select>
              </div>
              <div v-else class="plans-field">
                <label for="plan-monthday">每月日期</label>
                <select id="plan-monthday" key="monthly" v-model.number="form.day" aria-describedby="month-end-note">
                  <option v-for="day in 31" :key="day" :value="day">{{ day }} 日</option>
                </select>
              </div>
              <label>提醒时间 <input v-model="form.time" type="time" required></label>
            </div>
            <p v-if="form.frequency === 'monthly'" id="month-end-note" class="sub">当月没有所选日期时，将在月末提醒。</p>
            <div class="plans-row">
              <button class="btn" type="submit">{{ editing ? '保存修改' : '创建计划' }}</button>
              <button v-if="editing" class="btn" type="button" @click="cancelEdit">取消</button>
            </div>
          </fieldset>
        </form>
        <template v-if="feedbackArea === 'form'">
          <p v-if="error" role="alert">{{ error }}</p>
          <p v-if="status" role="status">{{ status }}</p>
        </template>
      </section>

      <section v-if="executions.length" class="plans-panel" aria-labelledby="checkins-title">
        <h2 id="checkins-title">实盘打卡记录</h2>
        <article v-for="exec in executions.slice(0, 20)" :key="exec.id" class="plans-row" style="justify-content: space-between;">
          <div>
            <strong>{{ exec.symbol }}</strong> · {{ amountFormat.format(exec.amount) }} {{ exec.currency }}
            <span class="sub"> · {{ dateFormat.format(exec.executedAt) }}</span>
            <span v-if="exec.note" class="sub"> · {{ exec.note }}</span>
          </div>
          <button type="button" class="btn" :disabled="pending" @click="deleteExecution(exec)">撤销</button>
        </article>
        <template v-if="feedbackArea === 'checkins'">
          <p v-if="error" role="alert">{{ error }}</p>
          <p v-if="status" role="status">{{ status }}</p>
        </template>
      </section>

      <section class="plans-panel" aria-labelledby="bark-title">
        <h2 id="bark-title">通知渠道</h2>
        <p>
          Bark：{{ barkConfigured ? '已配置' : '未配置' }} ·
          Webhook（飞书 / 钉钉 / 自定义）：{{ webhookConfigured ? '已配置' : '未配置' }}
        </p>
        <button class="btn" type="button" :disabled="!anyNotifyConfigured || pending" @click="sendTest">{{ webhookConfigured ? '发送测试通知' : '发送 Bark 测试通知' }}</button>
        <template v-if="feedbackArea === 'bark'">
          <p v-if="error" role="alert">{{ error }}</p>
          <p v-if="status" role="status">{{ status }}</p>
        </template>
      </section>
    </template>
  </main>
</template>

<style scoped>
.plans-page { max-width: 760px; }
.plans-page h2 { font-size: 17px; margin: 0 0 12px; }
.plans-page h3 { font-size: 16px; margin: 0; }
.plans-page p { overflow-wrap: anywhere; }
.plans-panel {
  background: var(--surface-1);
  border: 1px solid var(--border);
  border-radius: 12px;
  padding: 16px;
  margin-top: 16px;
}
.plans-panel article { border-top: 1px solid var(--border); padding: 14px 0; }
.plans-panel article:last-child { padding-bottom: 0; }
.plans-panel p { margin: 8px 0; }
.plans-dialog { color: var(--text-primary); margin: auto; max-width: calc(100% - 32px); }
.plans-dialog::backdrop { background: rgb(0 0 0 / 55%); }
.plans-row { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.plans-badge { color: var(--text-secondary); font-size: 12px; border: 1px solid var(--border); border-radius: 999px; padding: 2px 8px; }
.plans-checkin-form {
  margin-top: 10px;
  padding: 10px;
  border: 1px solid var(--border);
  border-radius: 8px;
  display: grid;
  gap: 8px;
}
.plans-checkin-form label { display: grid; gap: 4px; font-size: 13px; }
.plans-checkin-form input {
  font: inherit;
  background: var(--field);
  color: var(--text-primary);
  border: 1px solid var(--border);
  border-radius: 8px;
  padding: 6px 8px;
}
.plans-fields { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; margin-bottom: 12px; }
.fund-presets { grid-column: 1 / -1; }
.fund-presets p { margin: 0; }
.plans-field { display: grid; gap: 4px; min-width: 0; }
.plans-fields label { display: grid; gap: 4px; min-width: 0; font-size: 13px; }
.plans-fields :is(input, select) {
  font: inherit;
  font-size: 16px;
  background: var(--field);
  color: var(--text-primary);
  border: 1px solid var(--border);
  border-radius: 8px;
  padding: 6px 8px;
  width: 100%;
  min-width: 0;
  min-height: 36px;
}
fieldset { border: 0; padding: 0; margin: 0; min-width: 0; }
.btn:disabled { cursor: not-allowed; opacity: 0.55; }
a.btn { text-decoration: none; }
@media (max-width: 360px) { .plans-fields { grid-template-columns: minmax(0, 1fr); } }
</style>
