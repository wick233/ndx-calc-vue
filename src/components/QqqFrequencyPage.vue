<script setup>
import MetricHelp from './MetricHelp.vue';
import ReturnGuide from './ReturnGuide.vue';
import { stockHistory } from '../data/market-service.js';
import { computed, onMounted, ref, shallowRef } from 'vue';
import QuoteChart from './QuoteChart.vue';
import { compareQqqFrequencies, qqqCloseHistory, shiftMonth } from '../core/qqq-frequency.js';
import { useTheme } from '../core/theme.js';
import { storePlanDraft } from '../data/market-plan.js';

const { toggleLabel, toggleTheme } = useTheme();
const presets = ['QQQ', 'SPY', 'VOO', 'NVDA', 'AAPL'];
const rangePresets = [
  { key: 'current', label: '本月' },
  { months: 3, label: '近 3 月' },
  { months: 6, label: '近半年' },
  { months: 12, label: '近 1 年' },
  { months: 36, label: '近 3 年' },
  { months: 0, label: '近 5 年（全部）' },
];
const symbol = ref('QQQ');
const customSymbol = ref('');
const labels = { daily: '每个交易日', weekly: '每周', monthly: '每月' };
const dollars = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });
const money = value => dollars.format(value);
const history = shallowRef(null);
const result = shallowRef(null);
const loading = ref(false);
const loadError = ref(false);
const formError = ref('');
const start = ref('');
const end = ref('');
const budget = ref(1000);
const chartSeries = computed(() => result.value
  ? result.value.strategies.map(strategy => ({ name: labels[strategy.id], points: strategy.points }))
  : []);

function startForMonths(months) {
  if (!history.value) return '';
  if (!months) return history.value.minMonth;
  const candidate = shiftMonth(history.value.maxMonth, -(months - 1));
  return candidate < history.value.minMonth ? history.value.minMonth : candidate;
}

function isRangeActive(item) {
  if (!history.value) return false;
  if (item.key === 'current') {
    return start.value === history.value.currentMonth && end.value === history.value.currentMonth;
  }
  return end.value === history.value.maxMonth && start.value === startForMonths(item.months);
}

function applyRange(item) {
  if (!history.value) return;
  if (item.key === 'current') {
    start.value = history.value.currentMonth;
    end.value = history.value.currentMonth;
  } else {
    start.value = startForMonths(item.months);
    end.value = history.value.maxMonth;
  }
  calculate();
}

function calculate() {
  formError.value = '';
  try {
    result.value = compareQqqFrequencies(history.value.prices, {
      start: start.value,
      end: end.value,
      budget: Number(budget.value),
      allowCurrentMonth: end.value === history.value?.currentMonth,
    });
  } catch (error) {
    result.value = null;
    formError.value = error.message;
  }
}

async function load(nextSymbol = symbol.value, syncUrl = true) {
  const ticker = String(nextSymbol || 'QQQ').trim().toUpperCase();
  if (!/^[A-Z][A-Z0-9.-]{0,11}$/.test(ticker)) {
    formError.value = '请输入有效的美股或 ETF 代码（如 QQQ、SPY、AAPL）。';
    return;
  }
  symbol.value = ticker;
  document.title = `${ticker} 定投频率对比 · 定投计算器`;
  if (syncUrl) {
    const nextUrl = ticker === 'QQQ' ? '/qqq-frequency' : `/qqq-frequency?symbol=${encodeURIComponent(ticker)}`;
    window.history.replaceState(null, '', nextUrl);
  }
  loading.value = true;
  loadError.value = false;
  formError.value = '';
  result.value = null;
  try {
    history.value = qqqCloseHistory(await stockHistory(ticker, '5y', '1d'), ticker);
    start.value = history.value.defaultStart;
    end.value = history.value.maxMonth;
    calculate();
  } catch {
    history.value = null;
    loadError.value = true;
  } finally {
    loading.value = false;
  }
}

function preparePlanDraft() {
  const amt = Number(budget.value);
  storePlanDraft({
    symbol: symbol.value,
    amount: Number.isFinite(amt) && amt > 0 ? Math.round(amt * 100) / 100 : 1000,
    currency: 'USD',
    frequency: 'monthly',
  });
}

onMounted(() => {
  const param = new URLSearchParams(window.location.search).get('symbol')?.trim().toUpperCase() || '';
  const initial = /^[A-Z][A-Z0-9.-]{0,11}$/.test(param) ? param : 'QQQ';
  load(initial, false);
});
</script>

<template>
  <main class="wrap frequency-page">
    <header>
      <h1>{{ symbol }} 定投频率对比</h1>
      <nav aria-label="页面导航">
        <a class="btn" href="/">返回计算器</a>
        <a class="btn" href="/market">行情</a>
        <a class="btn" href="/top100">Top100</a>
        <a class="btn" href="/plans">定投提醒</a>
        <a class="btn" href="/goal">退休目标</a>
        <button class="btn" type="button" @click="toggleTheme">{{ toggleLabel }}</button>
      </nav>
    </header>
    <p>用相同的月度预算，比较每个交易日、每周和每月买入 {{ symbol }} 的历史结果。</p>
    <div class="frequency-panel frequency-symbols">
      <div class="frequency-row">
        <button v-for="item in presets" :key="item" class="btn" type="button" :aria-pressed="symbol === item" @click="load(item)">{{ item }}</button>
      </div>
      <form class="frequency-row" @submit.prevent="load(customSymbol)">
        <input v-model="customSymbol" type="text" placeholder="其他代码如 MSFT" aria-label="自定义美股或 ETF 代码" maxlength="12">
        <button class="btn" type="submit" :disabled="loading">切换标的</button>
      </form>
    </div>
    <p v-if="loading" role="status">正在加载 {{ symbol }} 日线…</p>
    <div v-if="loadError" class="frequency-panel">
      <p role="alert">暂时无法加载 {{ symbol }} 日线。</p>
      <button class="btn" type="button" @click="load(symbol)">重新加载</button>
    </div>
    <form v-if="history" class="frequency-panel" @input="result = null; formError = ''" @submit.prevent="calculate">
      <p id="frequency-coverage" class="note">可选月份 {{ history.minMonth }} 至 {{ history.currentMonth }}（默认展示近 5 年完整月份；点「本月」可看当月截至最新交易日）。日线最近观测日 {{ history.prices.at(-1)[0] }}，来源 Yahoo Finance；不是盘中实时报价。</p>
      <div class="frequency-row" role="group" aria-label="快捷时间区间" style="margin-bottom: 12px;">
        <button v-for="item in rangePresets" :key="item.key ?? item.months" class="btn" type="button" :aria-pressed="isRangeActive(item)" @click="applyRange(item)">{{ item.label }}</button>
      </div>
      <div class="frequency-fields">
        <label>每月预算（美元）<input v-model="budget" type="number" min="0.01" max="1000000" step="0.01" required></label>
        <label>起始月份<input v-model="start" type="month" placeholder="YYYY-MM" :min="history.minMonth" :max="history.currentMonth" aria-describedby="frequency-coverage" required></label>
        <label>结束月份<input v-model="end" type="month" placeholder="YYYY-MM" :min="history.minMonth" :max="history.currentMonth" aria-describedby="frequency-coverage" required></label>
      </div>
      <button class="btn" type="submit">计算对比</button>
      <p v-if="formError" role="alert">{{ formError }}</p>
    </form>
    <section v-if="result" class="frequency-panel" aria-labelledby="frequency-results">
      <div class="frequency-result-head">
        <h2 id="frequency-results">回测结果</h2>
        <ReturnGuide view="frequency" />
        <a class="btn" :href="`/plans?symbol=${encodeURIComponent(symbol)}#plans-form-title`" style="text-decoration:none" @click="preparePlanDraft">按 {{ symbol }} 设为定投提醒 →</a>
      </div>
      <p class="note">
        {{ result.startDate }} 至 {{ result.endDate }} · 各方案累计投入 {{ money(result.contributed) }} · 期末收盘价 {{ money(result.endClose) }}
        <span v-if="result.isPartialEnd"> · 含本月截至最新交易日（预算按已发生交易日均分）</span>
      </p>
      <div class="frequency-results">
        <article v-for="strategy in result.strategies" :key="strategy.id">
          <h3>{{ labels[strategy.id] }}</h3>
          <dl>
            <div><dt>平均买入成本／股<MetricHelp metric="cost" /></dt><dd>{{ money(strategy.averageCost) }}</dd></div>
            <div><dt>期末账户资产（含现金）<MetricHelp metric="assets" /></dt><dd>{{ money(strategy.value) }}</dd></div>
            <div><dt>盈亏<MetricHelp metric="profit" /></dt><dd>{{ money(strategy.gain) }}</dd></div>
            <div><dt>盈亏／累计投入<MetricHelp metric="simple" /></dt><dd>{{ strategy.returnPct.toFixed(2) }}%</dd></div>
            <div><dt>买入次数<MetricHelp metric="buys" /></dt><dd>{{ strategy.count }}</dd></div>
          </dl>
        </article>
      </div>
      <div v-if="chartSeries.length" class="frequency-chart">
        <QuoteChart :series="chartSeries" :label="`${symbol} 不同定投频率市值对比`" axis-title="账户市值 (USD)" currency="USD" />
      </div>
    </section>
    <section class="frequency-panel" aria-labelledby="frequency-method">
      <h2 id="frequency-method">买入规则</h2>
      <ul>
        <li>每月第一个交易日到账同一笔预算。每日在每个交易日买入，每周在回测期内该周首个交易日买入，每月在当月首个交易日买入。周一至周日算一周，跨月的一周只买一次。</li>
        <li>每种方案把当月预算均分给该月的买入日，按日收盘价买入，允许碎股。用结束月份最后一个交易日的收盘价估值。</li>
        <li>只比较美元价格变化。分红、交易费用、税、汇率和闲置现金利息均未计入。</li>
      </ul>
    </section>
  </main>
</template>

<style scoped>
.frequency-page nav { display: flex; flex-wrap: wrap; gap: 8px; }
.frequency-page nav a { text-decoration: none; }
.frequency-symbols { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 10px; }
.frequency-result-head { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 10px; margin-bottom: 8px; }
.frequency-result-head h2 { margin: 0; }
.frequency-row { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.frequency-row input { min-height: 36px; padding: 6px 10px; border: 1px solid var(--border); border-radius: 8px; background: var(--field); color: var(--text-primary); font: inherit; }
.frequency-chart { margin-top: 16px; }
.frequency-panel { border: 1px solid var(--border); border-radius: 12px; background: var(--surface-1); padding: clamp(12px, 3vw, 22px); margin-block: 14px; }
.frequency-panel h2 { font-size: 18px; margin: 0 0 8px; }
.frequency-panel p { margin: 0 0 12px; }
.frequency-panel .note { color: var(--text-secondary); font-size: 13px; }
.frequency-fields, .frequency-results { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 12px; }
.frequency-fields { margin-bottom: 12px; }
.frequency-fields label { display: grid; min-width: 0; gap: 6px; }
.frequency-fields input { box-sizing: border-box; min-width: 0; width: 100%; min-height: 44px; padding: 8px; border: 1px solid var(--border); border-radius: 8px; color: var(--text-primary); background: var(--field); font: inherit; }
.frequency-results article { border: 1px solid var(--border); border-radius: 8px; padding: 12px; min-width: 0; }
.frequency-results h3 { margin: 0 0 8px; }
.frequency-results dl, .frequency-results dd { margin: 0; }
.frequency-results dl div { display: flex; justify-content: space-between; flex-wrap: wrap; column-gap: 8px; padding-block: 4px; }
.frequency-results dd { font-variant-numeric: tabular-nums; }
.frequency-panel ul { padding-inline-start: 1.4em; margin: 0; }
.frequency-panel li + li { margin-top: 5px; }
@media (max-width: 720px) {
  .frequency-fields, .frequency-results { grid-template-columns: minmax(0, 1fr); }
}
</style>
