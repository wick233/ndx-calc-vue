<script setup>
import { computed, onMounted, ref } from 'vue';
import FundDisclosure from './FundDisclosure.vue';
import MarketChart from './MarketChart.vue';
import { useTheme } from '../core/theme.js';
import { marketInstruments, qqqMonthlyPoints } from '../data/market.js';

const { theme, toggleLabel, toggleTheme } = useTheme();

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
const publicChartUrl = computed(() => {
  const settings = { symbol: publicChartSymbol.value, interval: 'D', locale: 'zh_CN', theme: theme.value, style: '1', allow_symbol_change: true };
  return `https://www.tradingview-widget.com/embed-widget/advanced-chart/#${encodeURIComponent(JSON.stringify(settings))}`;
});

function loadPublicChart() {
  publicChartSymbol.value = requestedSymbol.value || 'NASDAQ:QQQ';
}

function select(code) {
  if (code !== activeCode.value) showListedChart.value = false;
  activeCode.value = code;
}

function search(event) {
  query.value = event.target.value;
  showListedChart.value = false;
}

onMounted(() => { document.title = '行情 · 定投计算器'; });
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
        <button class="btn" type="button" @click="toggleTheme">{{ toggleLabel }}</button>
      </nav>
    </header>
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
    <section class="market-panel" aria-labelledby="public-chart-title">
      <h2 id="public-chart-title">场内公开行情</h2>
      <p class="market-note">支持股票、ETF 和指数。行情及时性由 TradingView 和交易所决定。</p>
      <div class="market-row">
        <button v-if="!publicChartSymbol || (requestedSymbol && requestedSymbol !== publicChartSymbol)" class="btn" type="button" @click="loadPublicChart">{{ publicChartSymbol ? `查看 ${requestedSymbol}` : '加载公开行情' }}</button>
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
        <p v-else role="status">QQQ 月度数据暂不可用。</p>
        <p v-if="isQqq" class="market-note">项目月度数据{{ latest && qqqSource ? ` · 来源 ${qqqSource}` : '' }}。收盘价经过拆股调整，复权价计入分红再投资。</p>
        <template v-else>
          <p class="market-note">图中仅有季报披露的季末单位净值。日净值可在南方基金官网查看。</p>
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
