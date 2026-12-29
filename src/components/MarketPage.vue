<script setup>
import MetricHelp from './MetricHelp.vue';
import { computed, onMounted, ref, watch } from 'vue';
import FundDisclosure from './FundDisclosure.vue';
import IndexChart from './IndexChart.vue';
import MarketChart from './MarketChart.vue';
import QuoteChart from './QuoteChart.vue';
import {
  buildIndexComparisonSeries,
  computeIndexStats,
  fallbackMonthlyIndexBars,
  parseIndexBars,
  sliceBarsByRange,
} from '../core/index-chart.js';
import { useTheme } from '../core/theme.js';
import { marketInstruments, qqqMonthlyPoints } from '../data/market.js';

const { theme, toggleLabel, toggleTheme } = useTheme();

const INDEX_META = {
  ndx100: { id: 'ndx100', name: '纳指 100', ticker: '^NDX', tvSymbol: 'NASDAQ:QQQ', tvLabel: 'QQQ (纳指 100 ETF)' },
  sp500: { id: 'sp500', name: '标普 500', ticker: '^GSPC', tvSymbol: 'AMEX:SPY', tvLabel: 'SPY (标普 500 ETF)' },
};
const INDEX_RANGES = [
  ['1mo', '1月'],
  ['3mo', '3月'],
  ['6mo', '6月'],
  ['1y', '1年'],
  ['5y', '5年'],
  ['max', '全部'],
];
const INDEX_INTERVALS = [
  ['1d', '日线'],
  ['1wk', '周线'],
  ['1mo', '月线'],
];

const initialIndexParam = new URLSearchParams(window.location.search).get('index');
const indexMode = ref(['ndx100', 'sp500', 'compare'].includes(initialIndexParam) ? initialIndexParam : 'ndx100');
const indexRange = ref('1y');
const indexInterval = ref('1d');
const indexChartStyle = ref('candle');
const activeMas = ref([20, 50]);
const indexLoading = ref(false);
const indexCache = new Map();
const indexStore = ref({ ndx100: null, sp500: null });
let indexRequestSeq = 0;

const activeIndexMeta = computed(() => INDEX_META[indexMode.value] || INDEX_META.ndx100);

function indexEntry(id) {
  const name = INDEX_META[id].name;
  const live = indexStore.value[id];
  if (live?.bars?.length) return { ...live, id, name, fallback: false };
  const raw = id === 'sp500' ? window.SPX_DATA : window.NDX_DATA;
  const bars = sliceBarsByRange(fallbackMonthlyIndexBars(raw), indexRange.value);
  return { id, name, bars, source: raw?.source, prevClose: null, fallback: true };
}

const activeIndexEntry = computed(() => indexEntry(activeIndexMeta.value.id));
const activeIndexBars = computed(() => activeIndexEntry.value.bars);
const isIndexFallback = computed(() => activeIndexEntry.value.fallback);
const effectiveChartStyle = computed(() => (isIndexFallback.value ? 'line' : indexChartStyle.value));
const indexStats = computed(() => computeIndexStats(activeIndexBars.value, activeIndexEntry.value.prevClose));

const compareEntries = computed(() => ['ndx100', 'sp500'].map(indexEntry));
const visibleEntries = computed(() => indexMode.value === 'compare' ? compareEntries.value : [activeIndexEntry.value]);
function indexObservation(entry) {
  const last = entry.bars.at(-1);
  if (!last) return '接口与本地快照均不可用';
  if (entry.fallback) return `回退至本地月度快照 · ${entry.source || '来源未知'} · 截至 ${last.label}`;
  const period = INDEX_INTERVALS.find(([id]) => id === indexInterval.value)[1];
  return `Yahoo Finance · ${period} · 末根 K 线标记 ${last.date}（可能缓存或尚未收盘）`;
}
const isCompareFallback = computed(() => compareEntries.value.some(entry => entry.fallback));
const compareIndexSeries = computed(() => buildIndexComparisonSeries(compareEntries.value));

async function fetchIndexHistory(id, targetRange, targetInterval) {
  const cacheKey = `${id}:${targetRange}:${targetInterval}`;
  if (indexCache.has(cacheKey)) return indexCache.get(cacheKey);
  const response = await fetch(`/api/top100/index-history/${id}?range=${encodeURIComponent(targetRange)}&interval=${encodeURIComponent(targetInterval)}`);
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.detail || `请求失败 (${response.status})`);
  const bars = parseIndexBars(body.bars);
  if (!bars.length) throw new Error('暂无指数行情数据');
  const entry = { bars, prevClose: Number.isFinite(body.prev_close) ? body.prev_close : null };
  indexCache.set(cacheKey, entry);
  return entry;
}

async function loadIndexOverview() {
  const seq = ++indexRequestSeq;
  indexLoading.value = true;
  const targets = indexMode.value === 'compare' ? ['ndx100', 'sp500'] : [indexMode.value];
  try {
    const entries = await Promise.all(targets.map(async id => {
      try {
        return [id, await fetchIndexHistory(id, indexRange.value, indexInterval.value)];
      } catch (err) {
        return [id, { error: err?.message || '加载失败' }];
      }
    }));
    if (seq !== indexRequestSeq) return;
    indexStore.value = Object.fromEntries(entries);
  } finally {
    if (seq === indexRequestSeq) indexLoading.value = false;
  }
}

function toggleMa(period) {
  if (activeMas.value.includes(period)) {
    activeMas.value = activeMas.value.filter(p => p !== period);
  } else {
    activeMas.value = [...activeMas.value, period].sort((a, b) => a - b);
  }
}

function formatPct(value) {
  if (!Number.isFinite(value)) return '—';
  return `${value >= 0 ? '+' : ''}${value.toFixed(2)}%`;
}

watch([indexMode, indexRange, indexInterval], loadIndexOverview);

const query = ref('');
const activeCode = ref('QQQ');
const adjusted = ref(false);
const range = ref(60);
const showListedChart = ref(false);
const normalize = text => text.normalize('NFKC').toLowerCase().replace(/\s+/g, '');
const matches = computed(() => marketInstruments.filter(item =>
  normalize(`${item.code} ${item.name} ${item.benchmark} ${item.aliases}`).includes(normalize(query.value)),
));
const active = computed(() => matches.value.find(item => item.code === activeCode.value) ?? matches.value[0]);
const isQqq = computed(() => active.value?.code === 'QQQ');
const points = computed(() => {
  if (!isQqq.value) return active.value?.nav ?? [];
  const full = qqqMonthlyPoints(window.QQQ_DATA, adjusted.value);
  return range.value ? full.slice(-range.value) : full;
});
const chartTitle = computed(() => isQqq.value
  ? (adjusted.value ? '月末复权价' : '月末收盘价')
  : '季末单位净值');
const latest = computed(() => points.value.at(-1));
const qqqSource = window.QQQ_DATA?.source;
const widgetUrl = 'https://www.tradingview.com/widgetembed/?symbol=SSE%3A513650&interval=D&locale=zh_CN';
const quoteUrl = 'https://www.tradingview.com/symbols/SSE-513650/';
const searchTerm = computed(() => query.value.normalize('NFKC').trim().toUpperCase());
const lookupFundCode = computed(() => /^\d{6}$/.test(searchTerm.value) ? searchTerm.value : '');
const requestedSymbol = computed(() => /^[A-Z][A-Z0-9_]{1,15}:[A-Z0-9][A-Z0-9._-]{0,23}$/.test(searchTerm.value) ? searchTerm.value : '');
const publicChartSymbol = ref('');
const publicChartSection = ref(null);
const publicChartUrl = computed(() => {
  const settings = { symbol: publicChartSymbol.value, interval: 'D', locale: 'zh_CN', theme: theme.value, style: '1', allow_symbol_change: true };
  return `https://www.tradingview-widget.com/embed-widget/advanced-chart/#${encodeURIComponent(JSON.stringify(settings))}`;
});

function loadPublicChart() {
  publicChartSymbol.value = requestedSymbol.value || activeIndexMeta.value.tvSymbol || 'NASDAQ:QQQ';
}

function openIndexInTradingView(symbol) {
  publicChartSymbol.value = symbol;
  publicChartSection.value?.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function select(code) {
  if (code !== activeCode.value) showListedChart.value = false;
  activeCode.value = code;
}

function search(event) {
  query.value = event.target.value;
  showListedChart.value = false;
}

onMounted(() => {
  document.title = '行情 · 定投计算器';
  loadIndexOverview();
});
</script>

<template>
  <main class="wrap market-page">
    <header>
      <h1>行情</h1>
      <nav class="market-row" aria-label="页面导航">
        <a href="/" class="btn">返回计算器</a>
        <a href="/top100" class="btn">Top100</a>
        <a href="/qqq-frequency" class="btn">QQQ 定投频率对比</a>
        <a href="/plans" class="btn">定投提醒</a>
        <a href="/goal" class="btn">退休目标</a>
        <button class="btn" type="button" @click="toggleTheme">{{ toggleLabel }}</button>
      </nav>
    </header>

    <section class="market-panel" aria-labelledby="index-overview-title">
      <div class="market-heading">
        <div>
          <h2 id="index-overview-title">指数整体行情 · 纳指 100 & 标普 500</h2>
          <p class="market-note">追踪大盘指数整体走势（非个股），支持 K 线、均线、区间回撤与双指数叠加对比。</p>
        </div>
        <div class="market-row">
          <button class="btn" type="button" @click="openIndexInTradingView(activeIndexMeta.tvSymbol)">
            在 TradingView 看 {{ activeIndexMeta.tvLabel }}
          </button>
          <a class="btn" :href="indexMode === 'sp500' ? '/top100?index=sp500' : '/top100?index=ndx100'">查看成分股与涨跌榜</a>
        </div>
      </div>

      <div class="market-controls index-toolbar">
        <div class="market-row" role="group" aria-label="指数选择">
          <button class="btn" type="button" :aria-pressed="indexMode === 'ndx100'" @click="indexMode = 'ndx100'">纳指 100 (NDX)</button>
          <button class="btn" type="button" :aria-pressed="indexMode === 'sp500'" @click="indexMode = 'sp500'">标普 500 (SPX)</button>
          <button class="btn" type="button" :aria-pressed="indexMode === 'compare'" @click="indexMode = 'compare'">双指数对比 (%)</button>
        </div>
        <div v-if="indexMode !== 'compare'" class="market-row" role="group" aria-label="图表形态与均线">
          <button class="btn" type="button" :disabled="isIndexFallback" :aria-pressed="effectiveChartStyle === 'candle'" @click="indexChartStyle = 'candle'">K 线</button>
          <button class="btn" type="button" :aria-pressed="effectiveChartStyle === 'line'" @click="indexChartStyle = 'line'">收盘线</button>
          <button v-for="period in [20, 50, 200]" :key="period" class="btn" type="button"
            :aria-pressed="activeMas.includes(period)" @click="toggleMa(period)">MA{{ period }}</button>
        </div>
      </div>

      <div class="market-controls index-toolbar">
        <div class="market-row" role="group" aria-label="时间区间">
          <button v-for="[r, label] in INDEX_RANGES" :key="r" class="btn" type="button"
            :aria-pressed="indexRange === r" @click="indexRange = r">{{ label }}</button>
        </div>
        <div class="market-row" role="group" aria-label="K线周期">
          <button v-for="[iv, label] in INDEX_INTERVALS" :key="iv" class="btn" type="button"
            :aria-pressed="indexInterval === iv" @click="indexInterval = iv">{{ label }}</button>
        </div>
      </div>

      <div v-if="!indexLoading && indexMode !== 'compare' && indexStats" class="index-stats">
        <div>
          <small>最新点位 ({{ indexStats.latest.label || indexStats.latest.date }})<MetricHelp metric="daily" /></small>
          <strong>
            {{ indexStats.latest.close.toFixed(2) }}
            <span v-if="indexStats.dailyChangePct != null" :class="indexStats.dailyChangePct >= 0 ? 'up' : 'down'">
              {{ formatPct(indexStats.dailyChangePct) }}
            </span>
          </strong>
        </div>
        <div>
          <small>区间表现<MetricHelp metric="change" /></small>
          <strong :class="(indexStats.returnPct ?? 0) >= 0 ? 'up' : 'down'">{{ formatPct(indexStats.returnPct) }}</strong>
        </div>
        <div>
          <small>距区间高点回撤<MetricHelp metric="current" /></small>
          <strong :class="indexStats.drawdownFromHigh < 0 ? 'down' : ''">{{ formatPct(indexStats.drawdownFromHigh) }}</strong>
        </div>
        <div>
          <small>区间最大回撤<MetricHelp metric="maximum" /></small>
          <strong :class="indexStats.maxDrawdown < 0 ? 'down' : ''">{{ formatPct(indexStats.maxDrawdown) }}</strong>
        </div>
        <div>
          <small>区间高 / 低<MetricHelp metric="range" /></small>
          <strong>{{ indexStats.high.toFixed(2) }} / {{ indexStats.low.toFixed(2) }}</strong>
        </div>
      </div>

      <p v-if="indexLoading" class="market-note" role="status">正在加载指数走势…</p>

      <template v-else>
        <p v-for="entry in visibleEntries" :key="entry.id" class="market-note">
          {{ entry.name }} · {{ indexObservation(entry) }}
        </p>
      </template>
      <template v-if="!indexLoading && indexMode === 'compare'">
        <QuoteChart v-if="compareIndexSeries.length" :series="compareIndexSeries"
          label="纳指 100 与标普 500 区间涨跌幅对比" percent currency="%"
          :monthly="isCompareFallback || indexInterval === '1mo'" />
        <p v-else role="status" class="market-note">暂无对比数据。</p>
      </template>
      <template v-else-if="!indexLoading">
        <IndexChart v-if="activeIndexBars.length" :bars="activeIndexBars"
          :label="`${activeIndexMeta.name} ${activeIndexMeta.ticker} 指数走势`"
          :chart-style="effectiveChartStyle" :ma-periods="activeMas"
          :monthly="isIndexFallback || indexInterval === '1mo'" />
        <p v-else role="status" class="market-note">暂无指数数据。</p>
      </template>
    </section>

    <section class="market-panel" aria-label="查找标的">
      <label for="market-search">搜索标的</label>
      <input id="market-search" :value="query" type="search" placeholder="如 QQQ、110022、NASDAQ:AAPL" aria-describedby="market-search-hint" @input="search">
      <ul id="market-search-hint" class="market-note market-search-hint">
        <li>常用标的可输入代码或名称，如 QQQ、标普 500。</li>
        <li>场内行情可输入「交易所:代码」，如 NASDAQ:AAPL、SSE:513650，再点下方的行情按钮。也可在图表左上角按名称或代码搜索。</li>
        <li>场外基金可输入六位代码，如 110022，再点「查看净值」。按名称查找可进入天天基金搜索页。</li>
      </ul>
      <div class="market-row" aria-label="匹配的标的">
        <button v-for="item in matches" :key="item.code" class="btn" type="button"
          :aria-pressed="active?.code === item.code" @click="select(item.code)">{{ item.code }} · {{ item.name }}</button>
      </div>
      <p v-if="!active" role="status">没有匹配的标的资料。可继续查询场内公开行情或场外基金净值。</p>
      <div class="market-row market-lookup">
        <a v-if="lookupFundCode" :href="`https://fund.eastmoney.com/${lookupFundCode}.html`" target="_blank" rel="noopener noreferrer">查看 {{ lookupFundCode }} 净值</a>
        <a href="https://fund.eastmoney.com/data/fundsearch.html" target="_blank" rel="noopener noreferrer">按名称或代码查询场外基金 ↗</a>
      </div>
    </section>

    <section ref="publicChartSection" class="market-panel" aria-labelledby="public-chart-title">
      <h2 id="public-chart-title">场内公开行情</h2>
      <p class="market-note">支持股票、ETF 和指数（TradingView 组件）。部分官方指数直连可能受交易所授权限制，可查看对应的 QQQ / SPY。报价时间及延迟以组件标注为准。</p>
      <div class="market-row">
        <button v-if="!publicChartSymbol || (requestedSymbol && requestedSymbol !== publicChartSymbol)" class="btn" type="button" @click="loadPublicChart">{{ publicChartSymbol ? `查看 ${requestedSymbol}` : '加载公开行情' }}</button>
        <button class="btn" type="button" @click="publicChartSymbol = 'NASDAQ:QQQ'">QQQ (纳指100)</button>
        <button class="btn" type="button" @click="publicChartSymbol = 'AMEX:SPY'">SPY (标普500)</button>
        <a href="https://www.tradingview.com/chart/" target="_blank" rel="noopener noreferrer">在 TradingView 查行情 ↗</a>
      </div>
      <iframe v-if="publicChartSymbol" :key="publicChartSymbol" :src="publicChartUrl" title="TradingView 场内公开行情" referrerpolicy="no-referrer" allowfullscreen></iframe>
    </section>

    <section v-if="active" :key="active.code" class="market-panel" aria-labelledby="instrument-name">
      <div class="market-heading">
        <div>
          <h2 id="instrument-name">{{ active.code }} · {{ active.name }}</h2>
          <p class="market-note">{{ active.type }} · {{ active.currency }} · 跟踪{{ active.benchmark }}</p>
        </div>
        <a class="btn" :href="`/plans?symbol=${active.code}#plans-form-title`">新建定投提醒</a>
      </div>

      <template v-if="isQqq || active.nav">
        <div v-if="isQqq" class="market-controls">
          <div class="market-row" role="group" aria-label="价格口径">
            <button class="btn" type="button" :aria-pressed="!adjusted" @click="adjusted = false">收盘价</button>
            <button class="btn" type="button" :aria-pressed="adjusted" @click="adjusted = true">含分红复权</button>
          </div>
          <div class="market-row" role="group" aria-label="行情区间">
            <button v-for="[months, label] in [[12, '近一年'], [60, '近五年'], [0, '全部']]" :key="months"
              class="btn" type="button" :aria-pressed="range === months" @click="range = months">{{ label }}</button>
          </div>
        </div>
        <p v-if="latest" class="market-value">
          <strong>{{ latest.value.toFixed(isQqq ? 2 : 4) }}</strong> {{ active.currency }} · {{ latest.date }}
        </p>
        <MarketChart v-if="latest" :points="points" :symbol="active.code" :axis-title="chartTitle"
          :currency="active.currency" :monthly="isQqq" />
        <p v-else role="status">{{ isQqq ? 'QQQ 月度数据' : '季末净值' }}暂不可用。</p>
        <p v-if="isQqq" class="market-note">项目本地月度快照{{ latest && qqqSource ? ` · 来源 ${qqqSource}` : '' }}。收盘价经过拆股调整，复权价计入分红再投资。</p>
        <template v-else>
          <p class="market-note">来源：南方基金季报 · 本地季末单位净值快照，非日净值。日净值可在南方基金官网查看。</p>
          <details class="market-reports">
            <summary>季末净值与报告</summary>
            <ul>
              <li v-for="point in points" :key="point.date">
                <a :href="point.source" target="_blank" rel="noopener noreferrer">{{ point.date }} · {{ point.value.toFixed(4) }} CNY</a>
              </li>
            </ul>
          </details>
        </template>
      </template>
      <template v-else>
        <h3>上交所场内成交价</h3>
        <p class="market-note">TradingView 提供日终行情。场内成交价可能高于或低于基金净值。</p>
        <button v-if="!showListedChart" class="btn" type="button" @click="showListedChart = true">加载场内行情</button>
        <iframe v-else :src="widgetUrl" title="513650 场内行情" referrerpolicy="no-referrer"></iframe>
        <p><a :href="quoteUrl" target="_blank" rel="noopener noreferrer">在 TradingView 查看</a></p>
      </template>

      <FundDisclosure v-if="active.fund" :fund="active.fund" />
      <p v-else class="market-note">QQQ 年度费用率 0.18%。最新持仓和费用以 Invesco 官网为准。</p>
      <p><a :href="active.url" target="_blank" rel="noopener noreferrer">{{ isQqq ? 'Invesco 基金资料' : active.nav ? '南方基金日净值与基金资料' : '南方基金净值与基金资料' }}</a></p>
    </section>
  </main>
</template>

<style scoped>
.market-page header { margin-bottom: 16px; }
.market-row, .market-controls, .market-heading { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.market-heading, .market-controls { justify-content: space-between; }
.market-heading { margin-bottom: 16px; }
.index-toolbar { margin-bottom: 10px; }
.index-stats {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(145px, 1fr));
  gap: 10px 14px;
  margin: 12px 0 14px;
  padding: 10px 12px;
  border: 1px solid var(--border);
  border-radius: 10px;
  background: var(--field);
}
.index-stats small { display: block; color: var(--text-secondary); font-size: 12px; margin-bottom: 2px; }
.index-stats strong { font: 600 14px var(--font-mono); }
.index-stats .up { color: #28754f; }
.index-stats .down { color: #b64c45; }
.market-panel h2 { font-size: 18px; margin: 0 0 4px; }
.market-lookup { margin-top: 8px; }
.market-panel { border: 1px solid var(--border); border-radius: 12px; background: var(--surface-1); padding: clamp(12px, 3vw, 22px); margin-bottom: 14px; }
.market-panel label { display: block; margin-bottom: 6px; }
.market-panel input { width: 100%; box-sizing: border-box; font: inherit; color: var(--text-primary); background: var(--field); border: 1px solid var(--border); border-radius: 8px; padding: 10px; margin-bottom: 12px; }
.market-note { color: var(--text-secondary); font-size: 13px; margin: 5px 0; }
.market-search-hint { margin: 0 0 12px; padding-inline-start: 1.4em; line-height: 1.55; }
.market-value { margin: 14px 0 2px; }
.market-value strong { font: 600 24px var(--font-mono); }

.market-panel a:not(.btn) { color: var(--text-primary); }
.market-panel .btn[aria-pressed="true"] { background: var(--field); }
.market-reports { margin: 12px 0; }
.market-reports summary { cursor: pointer; }
.market-panel iframe { box-sizing: border-box; width: 100%; height: clamp(420px, 65vh, 640px); border: 1px solid var(--border); border-radius: 8px; margin-top: 10px; }
</style>
