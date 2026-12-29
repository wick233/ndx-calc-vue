<script setup>
import MetricHelp from './MetricHelp.vue';
import ReturnGuide from './ReturnGuide.vue';
import { computed, onMounted, ref, watch } from 'vue';
import QuoteChart from './QuoteChart.vue';
import { computePriceMetrics } from '../core/stock-metrics.js';
import { useTheme } from '../core/theme.js';

const { toggleLabel, toggleTheme } = useTheme();
const watchlistKey = 'qd_top100_watchlist';
const cloudSyncKey = 'qd_top100_cloud_sync';
function loadWatchlist() {
  try {
    const raw = JSON.parse(localStorage.getItem(watchlistKey) || '[]');
    return new Set(Array.isArray(raw) ? raw.filter(item => typeof item === 'string') : []);
  } catch {
    return new Set();
  }
}
function loadCloudSyncOptIn() {
  try { return localStorage.getItem(cloudSyncKey) === '1'; } catch { return false; }
}
function saveCloudSyncOptIn(enabled) {
  try {
    if (enabled) localStorage.setItem(cloudSyncKey, '1');
    else localStorage.removeItem(cloudSyncKey);
  } catch { /* ignore */ }
}

const initialTop100Index = new URLSearchParams(window.location.search).get('index');
const indices = ref([]);
const index = ref(['top100', 'sp500', 'ndx100'].includes(initialTop100Index) ? initialTop100Index : 'top100');
const stocks = ref([]);
const query = ref('');
const sort = ref('rank');
const onlyWatchlist = ref(false);
const range = ref('1mo');
const mode = ref('chart');
const selected = ref('');
const bars = ref([]);
const profile = ref(null);
const rankRows = ref([]);
const comparison = ref(null);
const loading = ref(false);
const error = ref('');
const requestId = ref(0);
const rankRequestId = ref(0);
const rankLoading = ref(false);
const rankError = ref('');
const supportedRankRanges = new Set(['1d', '1wk', '1mo', '3mo', '6mo', '1y']);
const baseRangeOptions = [['1wk', '近5日'], ['1mo', '1月'], ['3mo', '3月'], ['6mo', '6月'], ['1y', '1年'], ['5y', '5年']];
const rangeOptions = computed(() => (mode.value === 'rank' ? [['1d', '当日'], ...baseRangeOptions] : baseRangeOptions));
const rankBySymbol = computed(() => new Map(rankRows.value.map(row => [row.symbol, row])));
const ranked = computed(() => rankRows.value.filter(row => row.chg_pct != null).sort((a, b) => b.chg_pct - a.chg_pct));
const moverGroups = computed(() => [
  { title: '市场领涨', rows: ranked.value.slice(0, 10) },
  { title: '市场领跌', rows: ranked.value.slice(-10).reverse() },
]);
const providers = { tencent: '腾讯财经', yahoo: 'Yahoo Finance', bundled: '项目内置快照', slickcharts: 'Slickcharts' };
function observation(source, date, fallback) {
  return [providers[source] || '来源未知', fallback ? '回退' : '', date || '日期未知'].filter(Boolean).join(' · ');
}
function rankObservation(row) {
  return observation(row.rankSource, row.date, row.rankFallback);
}
function capObservation(row) {
  return observation(row.capSource, row.capDate, row.capSource === 'bundled');
}
const compareSelected = ref(new Set());
const watchlist = ref(loadWatchlist());
const cloudSyncEnabled = ref(loadCloudSyncOptIn());
const syncingWatchlist = ref(false);
const syncNotice = ref('');
const syncNeedsLogin = ref(false);

const filteredStocks = computed(() => {
  const term = query.value.trim().toLowerCase();
  const result = stocks.value.map(item => ({ ...item, chg_pct: rankBySymbol.value.get(item.symbol)?.chg_pct })).filter(item => {
    if (onlyWatchlist.value && !watchlist.value.has(item.symbol)) return false;
    return !term || `${item.symbol} ${item.name}`.toLowerCase().includes(term);
  });
  if (sort.value === 'name') return [...result].sort((a, b) => a.name.localeCompare(b.name));
  if (sort.value === 'mover') return [...result].sort((a, b) => (b.chg_pct ?? -Infinity) - (a.chg_pct ?? -Infinity));
  return [...result].sort((a, b) => Number(watchlist.value.has(b.symbol)) - Number(watchlist.value.has(a.symbol)));
});
const hasWeights = computed(() => index.value !== 'top100' && stocks.value.some(item => item.weight_pct != null));
const rankSortLabel = computed(() => {
  if (index.value === 'top100') return '市值顺序';
  return hasWeights.value ? '权重顺序' : '指数顺序';
});
const selectedStock = computed(() => stocks.value.find(item => item.symbol === selected.value));
const selectedRank = computed(() => rankBySymbol.value.get(selected.value));
const selectedCap = computed(() => {
  const cap = profile.value?.metrics?.market_cap;
  if (Number.isFinite(cap) && cap > 0) return { value: cap / 1e9, label: capObservation(profile.value) };
  const row = selectedStock.value;
  return row?.market_cap_b ? { value: row.market_cap_b, label: capObservation(row) } : null;
});
const chartPoints = computed(() => bars.value.map(([date, , value]) => ({ date, time: Date.parse(date), value }))
  .filter(point => Number.isFinite(point.time) && Number.isFinite(point.value)));
const stockMetrics = computed(() => computePriceMetrics(chartPoints.value));
const priceSeries = computed(() => [{ name: selected.value, points: chartPoints.value }]);
const compareSeries = computed(() => Object.entries(comparison.value?.series ?? {}).flatMap(([name, series]) => {
  const raw = series.data.filter(([time, price]) => Number.isFinite(time) && Number.isFinite(price) && price > 0);
  if (!raw.length) return [];
  const baseline = raw[0][1];
  return [{ name, points: raw.map(([time, price]) => ({ time, value: (price / baseline - 1) * 100 })) }];
}));
const compareMetrics = computed(() => Object.entries(comparison.value?.series ?? {}).flatMap(([name, series]) => {
  const pts = (series?.data || []).map(([time, value]) => ({ time, value }));
  const metrics = computePriceMetrics(pts);
  return metrics ? [{ symbol: name, ...metrics, date: new Date(pts.at(-1).time).toISOString().slice(0, 10) }] : [];
}));
const compareSymbols = computed(() => [...compareSelected.value]);

async function api(path) {
  const response = await fetch(`/api/top100${path}`);
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.detail || `请求失败 (${response.status})`);
  return body;
}

async function loadIndices() {
  indices.value = await api('/indices');
}

async function loadStocks() {
  const id = ++requestId.value;
  rankRequestId.value += 1;
  stocks.value = [];
  bars.value = [];
  profile.value = null;
  loading.value = true;
  error.value = '';
  rankRows.value = [];
  rankError.value = '';
  try {
    const rows = await api(`/stocks?index=${encodeURIComponent(index.value)}`);
    if (id !== requestId.value) return;
    stocks.value = rows;
    if (!selected.value || !rows.some(row => row.symbol === selected.value)) selected.value = rows[0]?.symbol || '';
    await loadRank();
    if (id === requestId.value && selected.value) await loadDetail(selected.value);
  } catch (cause) {
    if (id === requestId.value) error.value = `公司列表加载失败：${cause.message}`;
  } finally {
    if (id === requestId.value) loading.value = false;
  }
}

async function loadRank() {
  const id = ++rankRequestId.value;
  rankRows.value = [];
  const currentIndex = index.value;
  const currentRange = range.value;
  if (!supportedRankRanges.has(currentRange)) {
    rankLoading.value = false;
    rankRows.value = [];
    rankError.value = '涨跌榜仅支持当日、近5日、1月、3月、6月、1年区间。';
    return;
  }
  rankLoading.value = true;
  rankError.value = '';
  try {
    const rows = await api(`/rank?index=${encodeURIComponent(currentIndex)}&range=${encodeURIComponent(currentRange)}&includeMeta=1`);
    if (id !== rankRequestId.value) return;
    rankRows.value = rows;
  } catch (cause) {
    if (id !== rankRequestId.value) return;
    rankRows.value = [];
    rankError.value = `涨跌榜加载失败：${cause.message}`;
  } finally {
    if (id === rankRequestId.value) rankLoading.value = false;
  }
}

async function loadDetail(symbol = selected.value) {
  if (!symbol) return;
  const id = ++requestId.value;
  loading.value = true;
  error.value = '';
  selected.value = symbol;
  profile.value = null;
  bars.value = [];
  try {
    const requestRange = range.value === '1d' ? '1wk' : range.value;
    const [history, fundamentals] = await Promise.all([
      api(`/stock/${encodeURIComponent(symbol)}?range=${requestRange}&interval=1d`),
      api(`/fundamentals/${encodeURIComponent(symbol)}`),
    ]);
    if (id !== requestId.value) return;
    bars.value = history.bars || [];
    profile.value = fundamentals;
    const liveCap = fundamentals?.metrics?.market_cap;
    if (Number.isFinite(liveCap) && liveCap > 0) {
      const capB = liveCap / 1e9;
      stocks.value = stocks.value.map(stock => (
        stock.symbol === symbol && !stock.market_cap_b ? { ...stock, market_cap_b: capB, capSource: fundamentals.capSource, capDate: fundamentals.capDate } : stock
      ));
    }
  } catch (cause) {
    if (id === requestId.value) error.value = `行情加载失败：${cause.message}`;
  } finally {
    if (id === requestId.value) loading.value = false;
  }
}

async function loadComparison() {
  comparison.value = null;
  if (!compareSymbols.value.length) return;
  const id = ++requestId.value;
  loading.value = true;
  error.value = '';
  try {
    const requestRange = range.value === '1d' ? '1wk' : range.value;
    const data = await api(`/compare?symbols=${encodeURIComponent(compareSymbols.value.join(','))}&range=${requestRange}`);
    if (id === requestId.value) comparison.value = data;
  } catch (cause) {
    if (id === requestId.value) error.value = `对比数据加载失败：${cause.message}`;
  } finally {
    if (id === requestId.value) loading.value = false;
  }
}

function saveLocalWatchlist(set) {
  watchlist.value = set;
  try { localStorage.setItem(watchlistKey, JSON.stringify([...set])); } catch { /* ignore */ }
}

async function pushWatchlistToCloud(symbols) {
  const response = await fetch('/api/plans/watchlist', {
    method: 'PUT',
    cache: 'no-store',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ symbols }),
  });
  if (response.status === 401 || response.status === 403) {
    cloudSyncEnabled.value = false;
    saveCloudSyncOptIn(false);
    syncNeedsLogin.value = true;
    syncNotice.value = '登录已失效，当前自选仅保存在本机浏览器。';
    return false;
  }
  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    syncNotice.value = body.error || '云端同步失败，当前自选已保存在本机。';
    return false;
  }
  return true;
}

async function syncWatchlist(silent = false) {
  if (syncingWatchlist.value) return;
  syncingWatchlist.value = true;
  if (!silent) {
    syncNotice.value = '';
    syncNeedsLogin.value = false;
  }
  try {
    const response = await fetch('/api/plans/watchlist', { cache: 'no-store' });
    if (response.status === 401 || response.status === 403) {
      cloudSyncEnabled.value = false;
      saveCloudSyncOptIn(false);
      syncNeedsLogin.value = true;
      if (!silent) syncNotice.value = '请先登录「定投提醒」后再开启云端自选同步。';
      return;
    }
    if (!response.ok) {
      if (!silent) syncNotice.value = '定投云端服务暂不可用，当前自选保存在本机。';
      return;
    }
    const data = await response.json();
    if (data?.migrated === false) {
      if (!silent) syncNotice.value = '云端自选数据表尚未迁移，暂存本机浏览器。';
      return;
    }
    const remote = Array.isArray(data?.symbols) ? data.symbols : [];
    const merged = new Set([...remote, ...watchlist.value]);
    saveLocalWatchlist(merged);
    const mergedList = [...merged];
    const remoteSet = new Set(remote);
    const needsPush = mergedList.length !== remoteSet.size || mergedList.some(sym => !remoteSet.has(sym));
    if (needsPush) {
      const ok = await pushWatchlistToCloud(mergedList);
      if (!ok) return;
    }
    cloudSyncEnabled.value = true;
    saveCloudSyncOptIn(true);
    syncNeedsLogin.value = false;
    if (!silent) syncNotice.value = `已与云端同步（共 ${mergedList.length} 只自选）。`;
  } catch {
    if (!silent) syncNotice.value = '网络异常，暂无法连接云端自选。';
  } finally {
    syncingWatchlist.value = false;
  }
}

function toggleWatchlist(symbol) {
  if (!symbol) return;
  const next = new Set(watchlist.value);
  if (next.has(symbol)) next.delete(symbol);
  else next.add(symbol);
  saveLocalWatchlist(next);
  if (cloudSyncEnabled.value) {
    pushWatchlistToCloud([...next]).then(ok => {
      if (ok) syncNotice.value = `已同步云端（${next.size} 只自选）`;
    });
  }
}
function compareWatchlist() {
  const symbols = [...watchlist.value].slice(0, 5);
  if (symbols.length < 2) return;
  compareSelected.value = new Set(symbols);
  loadComparison();
}
function toggleCompare(symbol) {
  const next = new Set(compareSelected.value);
  if (next.has(symbol)) next.delete(symbol);
  else if (next.size < 5) next.add(symbol);
  compareSelected.value = next;
}
function changeIndex(value) {
  index.value = value;
}
function changeRange(value) {
  range.value = value;
  loadRank();
  if (mode.value === 'compare') loadComparison();
  else if (mode.value === 'chart') loadDetail();
}
function selectStock(symbol) {
  if (mode.value === 'compare') {
    toggleCompare(symbol);
    return;
  }
  selected.value = symbol;
  loadDetail(symbol);
}
function useMode(value) {
  mode.value = value;
  if (value !== 'rank' && range.value === '1d') {
    range.value = '1mo';
    loadRank();
  }
  if (value === 'compare') loadComparison();
  else if (value === 'chart') loadDetail();
}
function formatMoney(value) {
  return value == null ? '—' : `$${Number(value).toLocaleString('en-US', { maximumFractionDigits: 2 })}`;
}
function formatPercent(value) {
  return value == null ? '—' : `${Number(value) >= 0 ? '+' : ''}${Number(value).toFixed(2)}%`;
}
function formatWeight(value) {
  return value == null ? '—' : `${Number(value).toFixed(2)}%`;
}
function displayCap(value) {
  if (!value) return '—';
  return Number(value) >= 1000 ? `$${(value / 1000).toFixed(2)}T` : `$${Math.round(value)}B`;
}
function formatSidebarSize(stock) {
  if (sort.value === 'mover') return formatPercent(stock.chg_pct);
  if (hasWeights.value) {
    return stock.weight_pct != null ? formatWeight(stock.weight_pct) : displayCap(stock.market_cap_b);
  }
  return displayCap(stock.market_cap_b);
}
function sidebarSizeTitle(stock) {
  if (sort.value === 'mover') return stock.chg_pct == null ? '涨跌幅不可用' : rankObservation(rankBySymbol.value.get(stock.symbol));
  if (hasWeights.value && stock.weight_pct != null) return `指数权重 ${formatWeight(stock.weight_pct)}`;
  return `市值 ${displayCap(stock.market_cap_b)} · ${capObservation(stock)}`;
}

watch(index, () => {
  selected.value = '';
  compareSelected.value = new Set();
  comparison.value = null;
  loadStocks();
});

onMounted(async () => {
  document.title = 'Top100 · 行情';
  try { await loadIndices(); await loadStocks(); } catch (cause) { error.value = `页面初始化失败：${cause.message}`; }
  if (cloudSyncEnabled.value) syncWatchlist(true);
});
</script>

<template>
  <main class="top100-page">
    <header class="top100-header">
      <div>
        <p class="eyebrow">MARKET LETTER</p>
        <h1>美国市场 · 精选公司</h1>
        <p class="top100-subtitle">指数成分、个股走势、涨跌榜与公司资料。</p>
      </div>
      <nav class="top100-nav" aria-label="页面导航">
        <a class="btn" href="/">计算器</a>
        <a class="btn" href="/market">行情搜索</a>
        <a class="btn" href="/qqq-frequency">频率对比</a>
        <a class="btn" href="/plans">定投提醒</a>
        <a class="btn" href="/goal">退休目标</a>
        <button class="btn" type="button" @click="toggleTheme">{{ toggleLabel }}</button>
      </nav>
    </header>

    <section class="top100-tabs" aria-label="指数">
      <button v-for="item in indices" :key="item.id" class="btn" :aria-pressed="index === item.id" type="button" @click="changeIndex(item.id)">{{ item.name }}</button>
      <a v-if="index === 'sp500' || index === 'ndx100'" class="btn" :href="`/market?index=${index}`">查看{{ index === 'sp500' ? '标普500' : '纳指100' }}整体图表 ↗</a>
    </section>

    <div class="top100-layout">
      <aside class="top100-rail" aria-label="公司列表">
        <div class="top100-rail-head"><h2>公司索引</h2><span>{{ filteredStocks.length }} 家</span></div>
        <small v-if="stocks.length" class="top100-muted">成分名单 · {{ observation(stocks[0].constituentSource, null, stocks[0].constituentFallback) }}</small>
        <small v-if="sort === 'mover' && rankError" class="top100-muted">{{ rankError }}</small>
        <label class="top100-search">搜索公司或代码<input v-model="query" type="search" placeholder="如 AAPL、苹果" /></label>
        <div class="top100-sort" role="group" aria-label="排序">
          <button class="btn" :aria-pressed="sort === 'rank'" type="button" @click="sort = 'rank'">{{ rankSortLabel }}</button>
          <button class="btn" :aria-pressed="sort === 'name'" type="button" @click="sort = 'name'">名称 A-Z</button>
          <button class="btn" :aria-pressed="sort === 'mover'" type="button" @click="sort = 'mover'">涨跌榜</button>
          <button class="btn" :aria-pressed="onlyWatchlist" type="button" @click="onlyWatchlist = !onlyWatchlist">自选 ({{ watchlist.size }})</button>
          <button class="btn" :aria-pressed="cloudSyncEnabled" :disabled="syncingWatchlist" type="button" @click="syncWatchlist(false)">{{ syncingWatchlist ? '同步中…' : cloudSyncEnabled ? '✓ 云同步' : '云同步' }}</button>
        </div>
        <p v-if="syncNotice" class="top100-sync-note" role="status">
          {{ syncNotice }}
          <a v-if="syncNeedsLogin" href="/plans">前往登录 →</a>
        </p>
        <div class="top100-list">
          <button v-for="(stock, position) in filteredStocks" :key="stock.symbol" class="top100-stock" :class="{ active: selected === stock.symbol }" type="button" @click="selectStock(stock.symbol)">
            <span class="top100-rank">{{ String(stock.rank || position + 1).padStart(2, '0') }}</span><span class="top100-symbol">{{ watchlist.has(stock.symbol) ? '★ ' : '' }}{{ stock.symbol }}<small>{{ stock.name }}</small></span><span class="top100-size" :title="sidebarSizeTitle(stock)">{{ formatSidebarSize(stock) }}</span>
            <small v-if="sort === 'mover' && stock.chg_pct != null" class="top100-observation">{{ rankObservation(rankBySymbol.get(stock.symbol)) }}</small>
            <small v-else-if="sort !== 'mover' && stock.weight_pct == null && stock.market_cap_b" class="top100-observation">{{ capObservation(stock) }}</small>
          </button>
          <p v-if="!filteredStocks.length" class="top100-muted">没有匹配的公司</p>
        </div>
      </aside>

      <section class="top100-content">
        <div v-if="error" class="top100-error" role="alert">{{ error }}</div>
        <div class="top100-toolbar" role="group" aria-label="视图和时间范围">
          <div><button class="btn" :aria-pressed="mode === 'chart'" type="button" @click="useMode('chart')">个股走势</button><button class="btn" :aria-pressed="mode === 'compare'" type="button" @click="useMode('compare')">多股对比</button><button class="btn" :aria-pressed="mode === 'rank'" type="button" @click="useMode('rank')">涨跌榜</button></div>
          <div><button v-for="item in rangeOptions" :key="item[0]" class="btn" :aria-pressed="range === item[0]" type="button" @click="changeRange(item[0])">{{ item[1] }}</button></div>
        </div>

        <template v-if="mode === 'chart'">
          <section class="top100-card" aria-labelledby="top100-company-title">
            <div class="top100-company-heading">
              <div>
                <p class="eyebrow">{{ selected }}</p>
                <h2 id="top100-company-title">{{ profile?.name || selectedStock?.name || '选择一家公司' }}</h2>
                <p class="top100-muted">{{ profile?.sector || selectedStock?.sector || '美国上市公司' }}<span v-if="profile?.industry"> · {{ profile.industry }}</span></p>
              </div>
              <div class="top100-price">
                {{ formatMoney(chartPoints.at(-1)?.value) }}
                <small>{{ chartPoints.at(-1)?.date || '等待行情' }}</small>
              </div>
            </div>
            <div v-if="selected" class="top100-actions">
              <button class="btn" type="button" :aria-pressed="watchlist.has(selected)" @click="toggleWatchlist(selected)">{{ watchlist.has(selected) ? '★ 已自选' : '☆ 加自选' }}</button>
              <a class="btn" :href="`/qqq-frequency?symbol=${encodeURIComponent(selected)}`">测该股定投频率</a>
              <a class="btn" :href="`/plans?symbol=${encodeURIComponent(selected)}#plans-form-title`">设为定投提醒</a>
            </div>
            <p v-if="chartPoints.length" class="top100-muted">个股走势 · Yahoo Finance · 日线日期 {{ chartPoints.at(-1).date }}（可能缓存或尚未收盘）</p>
            <p v-if="selectedRank?.chg_pct != null" class="top100-muted">区间表现取自涨跌榜 · {{ rankObservation(selectedRank) }}</p>
            <p v-else-if="stockMetrics" class="top100-muted">区间表现按个股走势计算{{ supportedRankRanges.has(range) ? '（榜单暂无报价）' : '' }}</p>
            <p v-if="selectedCap" class="top100-muted">市值 · {{ selectedCap.label }}</p>
            <div class="top100-metrics">
              <div><small>区间表现<MetricHelp :metric="selectedRank?.chg_pct != null ? 'rank' : 'change'" /></small><strong :class="{ positive: (selectedRank?.chg_pct ?? stockMetrics?.returnPct ?? 0) > 0, negative: (selectedRank?.chg_pct ?? stockMetrics?.returnPct ?? 0) < 0 }">{{ formatPercent(selectedRank?.chg_pct ?? stockMetrics?.returnPct) }}</strong></div>
              <div v-if="selectedStock?.weight_pct != null"><small>指数权重<MetricHelp metric="weight" /></small><strong>{{ formatWeight(selectedStock.weight_pct) }}</strong></div>
              <div><small>市值<MetricHelp metric="cap" /></small><strong>{{ displayCap(selectedCap?.value) }}</strong></div>
              <div><small>区间最高 / 最低<MetricHelp metric="range" /></small><strong>{{ stockMetrics ? `${formatMoney(stockMetrics.high)} / ${formatMoney(stockMetrics.low)}` : '—' }}</strong></div>
              <div><small>距区间高点回撤<MetricHelp metric="current" /></small><strong :class="{ negative: stockMetrics && stockMetrics.drawdownFromHigh < 0 }">{{ stockMetrics ? `${stockMetrics.drawdownFromHigh.toFixed(2)}%` : '—' }}</strong></div>
              <div><small>区间最大回撤<MetricHelp metric="maximum" /></small><strong :class="{ negative: stockMetrics && stockMetrics.maxDrawdown < 0 }">{{ stockMetrics ? `${stockMetrics.maxDrawdown.toFixed(2)}%` : '—' }}</strong></div>
              <div><small>年化波动率<MetricHelp metric="volatility" /></small><strong>{{ stockMetrics?.annualizedVolatility != null ? `${stockMetrics.annualizedVolatility.toFixed(1)}%` : '—' }}</strong></div>
            </div>
            <div class="top100-chart-wrap">
              <QuoteChart v-if="chartPoints.length" :series="priceSeries" :label="`${selected} 价格走势`" />
              <p v-else class="top100-muted">{{ loading ? '行情加载中…' : '暂无行情数据' }}</p>
            </div>
            <section v-if="profile?.business_summary" class="top100-profile"><h3>公司简介</h3><p>{{ profile.business_summary }}</p><small>资料以接口返回和项目内置中文简介为准；行情数据仅供参考。</small></section>
          </section>
        </template>

        <template v-else-if="mode === 'compare'">
          <section class="top100-card">
            <h2>多股对比</h2>
            <p class="top100-muted">在左侧选择 2 至 5 家公司，再点击加载对比。当前已选 {{ compareSymbols.length }} 家。</p>
            <div class="top100-nav">
              <button class="btn" type="button" :disabled="compareSymbols.length < 2" @click="loadComparison">加载对比</button>
              <button v-if="watchlist.size >= 2" class="btn" type="button" @click="compareWatchlist">对比自选股 ({{ Math.min(watchlist.size, 5) }})</button>
            </div>
            <div v-if="compareSeries.length" class="top100-chart-wrap">
              <p class="top100-muted">Yahoo Finance · 各股以区间内首个可用收盘价为基准。</p>
              <QuoteChart :series="compareSeries" label="多家公司相对走势" percent />
              <div v-if="compareMetrics.length" class="top100-compare-table-wrap">
                <table class="top100-compare-table">
                  <thead>
                    <tr><th>标的</th><th>区间涨跌<MetricHelp metric="change" /></th><th>距高点回撤<MetricHelp metric="current" /></th><th>最大回撤<MetricHelp metric="maximum" /></th><th>年化波动率<MetricHelp metric="volatility" /></th></tr>
                  </thead>
                  <tbody>
                    <tr v-for="row in compareMetrics" :key="row.symbol">
                      <td><strong>{{ row.symbol }}</strong><br><small>{{ row.date }}</small></td>
                      <td :class="{ positive: row.returnPct > 0, negative: row.returnPct < 0 }">{{ formatPercent(row.returnPct) }}</td>
                      <td :class="{ negative: row.drawdownFromHigh < 0 }">{{ row.drawdownFromHigh.toFixed(2) }}%</td>
                      <td :class="{ negative: row.maxDrawdown < 0 }">{{ row.maxDrawdown.toFixed(2) }}%</td>
                      <td>{{ row.annualizedVolatility != null ? `${row.annualizedVolatility.toFixed(1)}%` : '—' }}</td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </div>
          </section>
        </template>

        <template v-else>
          <section class="top100-card">
            <h2>涨跌榜<MetricHelp metric="rank" /></h2>
            <p class="top100-muted">{{ range }} 区间表现 · 各股报价日期可能不同，未取得报价的公司不参与排名。</p>
            <p v-if="rankLoading" class="top100-muted" role="status">涨跌榜加载中…</p>
            <p v-else-if="rankError" class="top100-muted" role="alert">{{ rankError }}</p>
            <p v-else-if="!ranked.length" class="top100-muted">暂无可用报价</p>
            <div v-else class="top100-mover-grid">
              <div v-for="group in moverGroups" :key="group.title">
                <h3>{{ group.title }}</h3>
                <button v-for="row in group.rows" :key="row.symbol" type="button" @click="selectStock(row.symbol)">
                  <span>{{ row.symbol }}</span><b :class="row.chg_pct >= 0 ? 'positive' : 'negative'">{{ formatPercent(row.chg_pct) }}</b>
                  <small>{{ rankObservation(row) }}</small>
                </button>
              </div>
            </div>
          </section>
        </template>
      </section>
    </div>
    <ReturnGuide view="market" />
    <footer class="top100-footer">行情数据来自公开数据源，仅供参考，不构成投资建议。</footer>
  </main>
</template>

<style scoped>
.top100-page { max-width: 1440px; margin: 0 auto; padding: 24px clamp(16px, 3vw, 36px); color: var(--text-primary); }
.top100-header, .top100-company-heading, .top100-toolbar, .top100-rail-head { display: flex; justify-content: space-between; align-items: center; gap: 16px; }
.top100-header { padding-bottom: 22px; border-bottom: 1px solid var(--border); } .top100-header h1 { margin: 4px 0; font-size: clamp(24px, 4vw, 38px); } .top100-subtitle, .top100-muted { color: var(--text-secondary); font-size: 13px; }
.eyebrow { color: var(--text-secondary); font: 11px var(--font-mono); letter-spacing: .12em; margin: 0; } .top100-nav, .top100-tabs, .top100-toolbar > div { display: flex; flex-wrap: wrap; gap: 6px; }
.top100-tabs { padding: 14px 0; } .top100-layout { display: grid; grid-template-columns: minmax(230px, 300px) minmax(0, 1fr); gap: 22px; } .top100-rail { min-width: 0; border-right: 1px solid var(--border); padding-right: 16px; }
.top100-rail-head h2, .top100-card h2 { margin: 0; font-size: 20px; } .top100-rail-head span { color: var(--text-secondary); font: 12px var(--font-mono); }
.top100-search { display: block; margin: 14px 0 8px; color: var(--text-secondary); font-size: 13px; } .top100-search input { width: 100%; box-sizing: border-box; margin-top: 6px; padding: 9px; border: 1px solid var(--border); border-radius: 8px; background: var(--field); color: var(--text-primary); }
.top100-sort { display: flex; flex-wrap: wrap; gap: 4px; margin-bottom: 8px; } .top100-sort .btn { padding: 6px 7px; font-size: 12px; } .top100-sync-note { margin: 0 0 8px; font-size: 12px; color: var(--text-secondary); } .top100-sync-note a { color: var(--text-primary); } .top100-list { max-height: 690px; overflow: auto; } .top100-observation { grid-column: 1 / -1; color: var(--text-secondary); font-size: 11px; } .top100-stock { width: 100%; display: grid; grid-template-columns: 28px 1fr auto; gap: 7px; align-items: center; text-align: left; padding: 9px 6px; border: 0; border-bottom: 1px solid var(--border); background: transparent; color: var(--text-primary); } .top100-stock:hover, .top100-stock.active { background: var(--field); }
.top100-rank, .top100-size { color: var(--text-secondary); font: 12px var(--font-mono); } .top100-symbol small { display: block; color: var(--text-secondary); font-size: 11px; margin-top: 2px; } .top100-size { text-align: right; } .top100-content { min-width: 0; } .top100-toolbar { margin-bottom: 14px; align-items: flex-start; } .top100-card { border: 1px solid var(--border); border-radius: 10px; background: var(--surface-1); padding: clamp(14px, 3vw, 24px); }
.top100-company-heading { align-items: flex-start; } .top100-company-heading h2 { margin: 5px 0 3px; font-size: clamp(21px, 3vw, 30px); } .top100-price { font: 600 23px var(--font-mono); text-align: right; } .top100-price small { display: block; color: var(--text-secondary); font: 11px var(--font-mono); margin-top: 4px; }
.top100-actions { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 12px; } .top100-actions a.btn, .top100-nav a.btn { text-decoration: none; }
.top100-metrics { display: grid; grid-template-columns: repeat(auto-fit, minmax(135px, 1fr)); gap: 10px 14px; margin: 16px 0; padding: 12px 0; border-top: 1px solid var(--border); border-bottom: 1px solid var(--border); } .top100-metrics div { min-width: 0; } .top100-metrics small, .top100-metrics strong { display: block; } .top100-metrics small { color: var(--text-secondary); font-size: 12px; } .top100-metrics strong { margin-top: 4px; font: 600 14px var(--font-mono); overflow-wrap: anywhere; }
.top100-compare-table-wrap { margin-top: 14px; overflow-x: auto; }
.top100-compare-table { width: 100%; border-collapse: collapse; font-size: 13px; }
.top100-compare-table th, .top100-compare-table td { text-align: right; padding: 8px 6px; border-bottom: 1px solid var(--border); font-variant-numeric: tabular-nums; white-space: nowrap; }
.top100-compare-table th:first-child, .top100-compare-table td:first-child { text-align: left; }
.top100-compare-table th { color: var(--text-secondary); font-weight: 500; font-size: 12px; }
.top100-chart-wrap { margin-top: 14px; background: var(--field); border-radius: 8px; padding: 12px; }
.top100-profile { margin-top: 22px; border-top: 1px solid var(--border); padding-top: 14px; } .top100-profile h3, .top100-mover-grid h3 { font-size: 15px; margin: 0 0 6px; } .top100-profile p { line-height: 1.7; margin: 0 0 6px; } .top100-profile small { color: var(--text-secondary); } .top100-error { padding: 10px 12px; margin-bottom: 12px; border: 1px solid #d99; color: #a33; background: #fff7f7; border-radius: 8px; }
.top100-compare-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(110px, 1fr)); gap: 8px; margin-top: 12px; } .top100-compare-grid div { border-top: 1px solid var(--border); padding-top: 8px; } .top100-compare-grid span { display: block; font: 13px var(--font-mono); margin-top: 5px; } .top100-mover-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 20px; margin-top: 18px; } .top100-mover-grid small { flex-basis: 100%; color: var(--text-secondary); } .top100-mover-grid button { display: flex; flex-wrap: wrap; justify-content: space-between; width: 100%; padding: 9px 0; border: 0; border-bottom: 1px solid var(--border); background: transparent; color: var(--text-primary); text-align: left; } .positive { color: #28754f; } .negative { color: #b64c45; } .top100-footer { padding: 22px 0; color: var(--text-secondary); font-size: 12px; }
@media (max-width: 760px) { .top100-page { padding-top: 14px; } .top100-header { align-items: flex-start; flex-direction: column; } .top100-layout { display: flex; flex-direction: column; } .top100-rail { border-right: 0; border-bottom: 1px solid var(--border); padding: 0 0 12px; } .top100-list { max-height: 300px; display: grid; grid-template-columns: 1fr 1fr; gap: 0 7px; } .top100-stock { grid-template-columns: 23px 1fr; } .top100-size { display: none; } .top100-toolbar { flex-direction: column; align-items: stretch; } .top100-toolbar > div { justify-content: flex-start; } .top100-mover-grid { grid-template-columns: 1fr; gap: 20px; } }
</style>
