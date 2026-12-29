<script setup>
import { computed, ref } from 'vue';
import { amountFormat, priceFormat, sharesFormat, dateFormat } from './planDisplay.js';
import { useCheckinCsv } from './useCheckinCsv.js';

const props = defineProps({ ledger: Object });
const {
  endpoint, request, pending, feedbackArea, status, error, mutate, plans, executions,
  executionSummary, executionCashflows, refreshQuotesForPricedHoldings, checkinFilter,
  executionStats, hasMoreExecutions,
} = props.ledger;
const visibleLimit = ref(20);
const editingExecId = ref(null);
const editingExecPrice = ref('');
const syncingPendingNav = ref(false);
const pendingNavCount = computed(() => executions.value.filter(row => !row.unitPrice && row.navDate).length);
const filteredExecutions = computed(() => {
  if (checkinFilter.value === 'all') return executions.value;
  return executions.value.filter(row => row.planId === checkinFilter.value);
});

const displayedExecutions = computed(() => filteredExecutions.value.slice(0, visibleLimit.value));

const checkinFilterOptions = computed(() => {
  const seen = new Map();
  for (const plan of plans.value || []) {
    const stat = executionStats.value.get(plan.id);
    if (stat?.count) seen.set(plan.id, `${plan.portfolio ? '组合定投' : plan.symbol} (${stat.count})`);
  }
  for (const row of executions.value) {
    if (!seen.has(row.planId)) seen.set(row.planId, row.symbol);
  }
  return [...seen.entries()];
});
function startEditExecutionPrice(exec) {
  editingExecId.value = exec.id;
  editingExecPrice.value = exec.unitPrice ? String(exec.unitPrice) : '';
}

function submitEditExecutionPrice(exec) {
  const parsedPrice = Number(String(editingExecPrice.value ?? '').trim());
  if (!Number.isFinite(parsedPrice) || parsedPrice <= 0 || parsedPrice > 1_000_000) {
    feedbackArea.value = 'checkins';
    error.value = '请输入大于 0 的有效成交单价/净值。';
    return;
  }
  return mutate('checkins', async () => {
    const data = await request(`${endpoint}/checkins/${encodeURIComponent(exec.id)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ unitPrice: parsedPrice }),
    });
    if (!data?.execution?.id) throw new Error();
    executions.value = executions.value.map(row => row.id === data.execution.id ? data.execution : row);
    if (Array.isArray(data.executionSummary)) executionSummary.value = data.executionSummary;
    if (Array.isArray(data.executionCashflows)) executionCashflows.value = data.executionCashflows;
    editingExecId.value = null;
    refreshQuotesForPricedHoldings();
    return `已更新 ${exec.symbol} 净值为 ${priceFormat.format(data.execution.unitPrice)}（折算 ${sharesFormat.format(data.execution.shares)} 份）。`;
  }, '无法更新净值，请稍后重试。');
}

async function syncPendingNavsNow() {
  if (syncingPendingNav.value || pending.value) return;
  syncingPendingNav.value = true;
  try {
    await mutate('checkins', async () => {
      const data = await request(`${endpoint}/checkins/sync-nav`, { method: 'POST' });
      if (Array.isArray(data?.executions)) executions.value = data.executions;
      if (Array.isArray(data?.executionSummary)) executionSummary.value = data.executionSummary;
      if (Array.isArray(data?.executionCashflows)) executionCashflows.value = data.executionCashflows;
      if (data?.updated > 0) {
        refreshQuotesForPricedHoldings();
        return `已自动补录 ${data.updated} 条确认净值。`;
      }
      return '目标交易日净值暂未公布，系统将在净值公布后继续自动补录。';
    }, '检查净值失败，请稍后重试。');
  } finally {
    syncingPendingNav.value = false;
  }
}

function deleteExecution(exec) {
  return mutate('checkins', async () => {
    const data = await request(`${endpoint}/checkins/${encodeURIComponent(exec.id)}`, { method: 'DELETE' });
    if (data?.ok !== true) throw new Error();
    executions.value = executions.value.filter(row => row.id !== exec.id);
    if (Array.isArray(data.executionSummary)) executionSummary.value = data.executionSummary;
    if (Array.isArray(data.executionCashflows)) executionCashflows.value = data.executionCashflows;
    return '打卡记录已删除。';
  }, '无法删除打卡记录，请稍后重试。');
}

async function showMoreExecutions() {
  visibleLimit.value += 20;
  if (!hasMoreExecutions.value || filteredExecutions.value.length >= visibleLimit.value) return;
  try {
    const data = await request(`${endpoint}/checkins?limit=100&offset=${executions.value.length}`);
    if (Array.isArray(data?.executions) && data.executions.length) {
      const existingIds = new Set(executions.value.map(item => item.id));
      executions.value = [...executions.value, ...data.executions.filter(item => !existingIds.has(item.id))];
    }
    hasMoreExecutions.value = Boolean(data?.hasMore);
  } catch {
    hasMoreExecutions.value = false;
  }
}

const {
  showCsvImport, csvImportText, importingCsv, exportingCsv,
  handleCsvFile, submitCsvImport, exportCheckinsCsv,
} = useCheckinCsv({
  endpoint, request, dateFormat, pending, feedbackArea, status, error,
  filteredExecutions, hasMoreExecutions, checkinFilter, executions,
  executionSummary, executionCashflows, refreshQuotesForPricedHoldings,
});
</script>

<template>
  <section v-if="executions.length || plans.length" class="plans-panel" aria-labelledby="checkins-title">
    <div class="plans-checkins-head">
      <h2 id="checkins-title">实盘打卡记录</h2>
      <div class="plans-row">
        <button v-if="pendingNavCount > 0" type="button" class="btn" :disabled="syncingPendingNav || pending" @click="syncPendingNavsNow">
          {{ syncingPendingNav ? '检查中…' : `检查待补录净值 (${pendingNavCount})` }}
        </button>
        <select v-if="checkinFilterOptions.length > 1" v-model="checkinFilter" aria-label="按计划筛选打卡记录" class="plans-filter-select">
          <option value="all">全部计划</option>
          <option v-for="[id, label] in checkinFilterOptions" :key="id" :value="id">{{ label }}</option>
        </select>
        <button type="button" class="btn" @click="showCsvImport = !showCsvImport">{{ showCsvImport ? '收起导入' : '批量导入 CSV' }}</button>
        <button v-if="executions.length" type="button" class="btn" :disabled="exportingCsv" @click="exportCheckinsCsv">{{ exportingCsv ? '导出中…' : '导出 CSV' }}</button>
      </div>
    </div>
    <div v-if="showCsvImport" class="plans-import-box">
      <p class="sub">每行格式：<code>日期,标的,金额,单价(可选),方向(买入/卖出),备注(可选)</code>，或直接导入本页导出的 CSV 文件（需先建好对应标的的计划）。</p>
      <div class="plans-row">
        <label class="btn" style="cursor:pointer">选择 CSV 文件<input type="file" accept=".csv,text/csv,text/plain" style="display:none" @change="handleCsvFile"></label>
      </div>
      <textarea v-model="csvImportText" rows="5" aria-label="CSV 批量导入内容" placeholder="2026-10-15,021000,200,1.95,买入,补记历史&#10;2026-11-01,QQQ,500,500,买入,定投"></textarea>
      <div class="plans-row">
        <button type="button" class="btn" :disabled="importingCsv || pending" @click="submitCsvImport">{{ importingCsv ? '导入中…' : '开始导入' }}</button>
        <button type="button" class="btn" @click="showCsvImport = false">取消</button>
      </div>
    </div>
    <p v-if="!executions.length && !showCsvImport" class="sub">暂无打卡记录，可在上方计划卡片点击「已买入打卡」或点「批量导入 CSV」。</p>
    <article v-for="exec in displayedExecutions" :key="exec.id" class="plans-exec-row">
      <div class="plans-row" style="justify-content: space-between;">
        <div>
          <span v-if="exec.side === 'sell'" class="plans-badge plans-badge-sell">卖出</span>
          <strong>{{ exec.symbol }}</strong> · {{ amountFormat.format(exec.amount) }} {{ exec.currency }}
          <span v-if="exec.unitPrice" class="sub">
            · 单价 {{ priceFormat.format(exec.unitPrice) }} · {{ sharesFormat.format(exec.shares) }} 份<template v-if="exec.navDate">（{{ exec.navDate }} 净值）</template>
          </span>
          <span v-else-if="exec.navDate" class="plans-badge">待自动补录 {{ exec.navDate }} 净值</span>
          <span class="sub"> · {{ dateFormat.format(exec.executedAt) }}</span>
          <span v-if="exec.note" class="sub"> · {{ exec.note }}</span>
        </div>
        <div class="plans-row">
          <button type="button" class="btn" :disabled="pending" @click="startEditExecutionPrice(exec)">{{ exec.unitPrice ? '改净值' : '补录净值' }}</button>
          <button type="button" class="btn" :disabled="pending" @click="deleteExecution(exec)">撤销</button>
        </div>
      </div>
      <form v-if="editingExecId === exec.id" class="plans-row plans-inline-edit" @submit.prevent="submitEditExecutionPrice(exec)">
        <input v-model="editingExecPrice" type="number" step="any" min="0.0001" max="1000000" aria-label="补录成交单价或净值" placeholder="输入确认单价/净值" required>
        <button type="submit" class="btn" :disabled="pending">保存</button>
        <button type="button" class="btn" :disabled="pending" @click="editingExecId = null">取消</button>
      </form>
    </article>
    <div v-if="filteredExecutions.length > visibleLimit || hasMoreExecutions" class="plans-row" style="margin-top: 12px;">
      <button type="button" class="btn" :disabled="pending" @click="showMoreExecutions">加载更多</button>
    </div>
    <template v-if="feedbackArea === 'checkins'">
      <p v-if="error" role="alert">{{ error }}</p>
      <p v-if="status" role="status">{{ status }}</p>
    </template>
  </section>
</template>

<style scoped>
.plans-filter-select {
  font: inherit;
  font-size: 13px;
  background: var(--field);
  color: var(--text-primary);
  border: 1px solid var(--border);
  border-radius: 8px;
  padding: 5px 8px;
  min-height: 32px;
}
.plans-import-box {
  margin: 10px 0 14px;
  padding: 12px;
  border: 1px solid var(--border);
  border-radius: 8px;
  display: grid;
  gap: 8px;
}
.plans-import-box textarea {
  width: 100%;
  box-sizing: border-box;
  font: 13px/1.5 var(--font-mono);
  background: var(--field);
  color: var(--text-primary);
  border: 1px solid var(--border);
  border-radius: 8px;
  padding: 8px;
  resize: vertical;
}
.plans-inline-edit { margin-top: 8px; }
.plans-inline-edit input {
  font: inherit;
  background: var(--field);
  color: var(--text-primary);
  border: 1px solid var(--border);
  border-radius: 8px;
  padding: 5px 8px;
  min-width: 140px;
}
</style>
