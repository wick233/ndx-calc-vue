<script setup>
import { computed, onMounted, ref, watch } from 'vue';
import { fundPresets } from '../data/fund-disclosures.js';
import { toMonthlyEquivalent } from '../core/plan-projection.js';
import { computePortfolioDashboard, latestUsdCnyRate } from '../core/portfolio-stats.js';
import {
  DEFAULT_GOAL,
  computeAllocationBreakdown,
  computeGoalSummary,
  computeMonthlyPnlStats,
  loadLocalGoal,
  normalizeGoalConfig,
  saveLocalGoal,
} from '../core/goal-calc.js';
import { useTheme } from '../core/theme.js';

const { toggleLabel, toggleTheme } = useTheme();
const endpoint = '/api/plans';
const fundNameByCode = new Map(fundPresets.map(f => [f.code, f.name]));
const moneyFmt = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 0 });
const money2Fmt = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 2 });

const goal = ref(loadLocalGoal());
const authState = ref('loading'); // 'loading' | 'authenticated' | 'guest'
const useManualMode = ref(false);
const cloudMigrated = ref(true);
const syncStatus = ref('');
const syncError = ref('');
const saving = ref(false);
const saveTimer = ref(null);
const loadedFromCloud = ref(false);

const plans = ref([]);
const executions = ref([]);
const executionSummary = ref([]);
const executionCashflows = ref(null);
const quotesBySymbol = ref({});
const fxRate = ref(7.2);

function isCnFund(symbol) {
  return /^\d{6}$/.test(String(symbol || '').trim());
}
function isUsTicker(symbol) {
  return /^[A-Z][A-Z0-9.-]{0,9}$/.test(String(symbol || '').trim().toUpperCase()) && symbol !== 'PORTFOLIO';
}
function formatWan(value) {
  const n = Number(value) || 0;
  if (Math.abs(n) >= 10000) return `¥${(n / 10000).toFixed(n >= 100000 ? 1 : 2)} 万`;
  return `¥${moneyFmt.format(Math.round(n))}`;
}
function formatSigned(value) {
  const n = Number(value) || 0;
  return `${n >= 0 ? '+' : '-'}¥${moneyFmt.format(Math.abs(Math.round(n)))}`;
}
function formatMonths(months) {
  if (months == null) return '50 年以上';
  if (months === 0) return '已达成';
  const y = Math.floor(months / 12);
  const m = months % 12;
  if (y === 0) return `${m} 个月`;
  if (m === 0) return `${y} 年`;
  return `${y} 年 ${m} 个月`;
}

const summaryMap = computed(() => new Map((executionSummary.value || []).map(row => [row.planId, row])));

const portfolioDashboard = computed(() => computePortfolioDashboard({
  plans: plans.value,
  executions: executions.value,
  executionCashflows: executionCashflows.value,
  summaryMap: summaryMap.value,
  quotesBySymbol: quotesBySymbol.value,
  fxRate: fxRate.value,
}));

const activeMonthlyBudgetCny = computed(() => {
  let total = 0;
  for (const plan of plans.value) {
    if (!plan.active) continue;
    const mon = toMonthlyEquivalent(plan.amount, plan.frequency);
    total += plan.currency === 'USD' ? mon * fxRate.value : mon;
  }
  return Math.round(total * 100) / 100;
});

const hasLivePortfolio = computed(() => authState.value === 'authenticated' && (portfolioDashboard.value.totalMarketValueCny > 0 || activeMonthlyBudgetCny.value > 0));
const usingLiveData = computed(() => authState.value === 'authenticated' && !useManualMode.value && hasLivePortfolio.value);

const extraCapitalNum = computed(() => {
  const n = Number(goal.value.extraCapital);
  return Number.isFinite(n) && n > 0 ? n : 0;
});
const baseCapitalCny = computed(() => (usingLiveData.value ? portfolioDashboard.value.totalMarketValueCny : (Number(goal.value.manualCapital) || 0)));
const effectiveCapitalCny = computed(() => Math.max(0, baseCapitalCny.value + extraCapitalNum.value));
const effectiveMonthlyCny = computed(() => (usingLiveData.value ? activeMonthlyBudgetCny.value : goal.value.manualMonthlyContribution));

const baseGoalSummary = computed(() => (extraCapitalNum.value > 0
  ? computeGoalSummary({
    goal: goal.value,
    currentCapitalCny: baseCapitalCny.value,
    monthlyContributionCny: effectiveMonthlyCny.value,
  })
  : null));

const goalSummary = computed(() => computeGoalSummary({
  goal: goal.value,
  currentCapitalCny: effectiveCapitalCny.value,
  monthlyContributionCny: effectiveMonthlyCny.value,
  horizonMonths: baseGoalSummary.value?.chartMonths ?? null,
}));

const monthsSavedByExtra = computed(() => {
  const baseM = baseGoalSummary.value?.monthsToGoal;
  const curM = goalSummary.value.monthsToGoal;
  if (extraCapitalNum.value <= 0 || curM == null) return null;
  if (baseM == null) return 'from_unreachable';
  return Math.max(0, baseM - curM);
});

const monthlyPnlStats = computed(() => computeMonthlyPnlStats({
  executions: executions.value,
  plans: plans.value,
  totalMarketValueCny: portfolioDashboard.value.totalMarketValueCny,
  totalPnlCny: portfolioDashboard.value.totalPnlCny,
  fxRate: fxRate.value,
  maxMonths: 12,
}));

const allocation = computed(() => computeAllocationBreakdown({
  holdings: portfolioDashboard.value.holdings,
  fxRate: fxRate.value,
  goal: goal.value,
  fundNameByCode,
}));

const projectionChart = computed(() => {
  const pts = goalSummary.value.projectionPoints;
  if (!pts.length) return null;
  const W = 720;
  const H = 276;
  const pad = { top: 34, right: 24, bottom: 32, left: 72 };
  const plotW = W - pad.left - pad.right;
  const plotH = H - pad.top - pad.bottom;
  const target = goalSummary.value.targetCapitalCny;
  const basePts = baseGoalSummary.value?.projectionPoints || [];
  const maxVal = Math.max(target * 1.15, ...pts.map(p => p.value), ...basePts.map(p => p.value), 10000);
  const xAt = i => pad.left + (pts.length <= 1 ? 0 : (i / (pts.length - 1)) * plotW);
  const baseXAt = i => pad.left + (basePts.length <= 1 ? 0 : (i / (basePts.length - 1)) * plotW);
  const yAt = v => pad.top + plotH - (Math.max(0, v) / maxVal) * plotH;

  const valPath = pts.map((p, i) => `${i === 0 ? 'M' : 'L'}${xAt(i).toFixed(1)},${yAt(p.value).toFixed(1)}`).join(' ');
  const prinPath = pts.map((p, i) => `${i === 0 ? 'M' : 'L'}${xAt(i).toFixed(1)},${yAt(p.principal).toFixed(1)}`).join(' ');
  const basePath = basePts.length >= 2
    ? basePts.map((p, i) => `${i === 0 ? 'M' : 'L'}${baseXAt(i).toFixed(1)},${yAt(p.value).toFixed(1)}`).join(' ')
    : '';
  const areaPath = `${valPath} L${xAt(pts.length - 1).toFixed(1)},${(pad.top + plotH).toFixed(1)} L${xAt(0).toFixed(1)},${(pad.top + plotH).toFixed(1)} Z`;
  const targetY = yAt(target);
  const startPoint = { x: xAt(0), y: yAt(pts[0].value) };

  let baseCrossPoint = null;
  for (let i = 0; i < basePts.length; i++) {
    if (basePts[i].value >= target && target > 0) {
      baseCrossPoint = { x: baseXAt(i), y: yAt(basePts[i].value), label: basePts[i].label };
      break;
    }
  }

  let crossPoint = null;
  for (let i = 0; i < pts.length; i++) {
    if (pts[i].value >= target && target > 0) {
      const cx = xAt(i);
      const cy = yAt(pts[i].value);
      const placeBelow = cy - 26 < pad.top;
      crossPoint = {
        x: cx,
        y: cy,
        label: pts[i].label,
        labelX: Math.min(W - pad.right - 46, Math.max(pad.left + 46, cx)),
        labelY: placeBelow ? cy + 20 : cy - 12,
      };
      break;
    }
  }

  // Keep the target-line label on the opposite side of the crossing callout so they never overlap.
  const targetOnRight = Boolean(crossPoint && crossPoint.labelX < pad.left + plotW * 0.42);
  const targetLabelX = targetOnRight ? W - pad.right - 4 : pad.left + 4;
  const targetLabelAnchor = targetOnRight ? 'end' : 'start';
  const targetLabelY = targetY - 8 < pad.top - 14 ? targetY + 16 : targetY - 8;

  const yTicks = [0, 0.25, 0.5, 0.75, 1].map((ratio, idx) => ({
    key: idx,
    value: maxVal * ratio,
    y: yAt(maxVal * ratio),
    label: formatWan(maxVal * ratio).replace('¥', ''),
  }));
  const xTickRatios = [0, 0.33, 0.66, 1];
  const xTicks = xTickRatios.map((ratio, idx) => {
    const ptIdx = Math.min(pts.length - 1, Math.round(ratio * (pts.length - 1)));
    return {
      key: idx,
      x: xAt(ptIdx),
      anchor: idx === 0 ? 'start' : idx === xTickRatios.length - 1 ? 'end' : 'middle',
      label: pts[ptIdx].label,
    };
  });

  return {
    W, H, pad, plotW, plotH, valPath, prinPath, basePath, areaPath, targetY,
    targetLabelX, targetLabelY, targetLabelAnchor,
    startPoint, baseCrossPoint, crossPoint, yTicks, xTicks,
  };
});

const monthlyBarChart = computed(() => {
  const rows = monthlyPnlStats.value.months;
  if (!rows.length) return null;
  const W = 720;
  const H = 220;
  const pad = { top: 24, right: 16, bottom: 28, left: 58 };
  const plotW = W - pad.left - pad.right;
  const plotH = H - pad.top - pad.bottom;
  const target = goal.value.targetMonthlyIncome;
  const values = rows.map(r => r.pnlCny);
  const maxPos = Math.max(target, ...values, 100);
  const maxNeg = Math.min(0, ...values);
  const span = Math.max(100, maxPos - maxNeg);
  const yAt = v => pad.top + ((maxPos - v) / span) * plotH;
  const zeroY = yAt(0);
  const targetY = yAt(target);
  const step = plotW / rows.length;
  const barW = Math.min(36, Math.max(10, step * 0.62));
  const bars = rows.map((row, i) => {
    const x = pad.left + i * step + (step - barW) / 2;
    const y = row.pnlCny >= 0 ? yAt(row.pnlCny) : zeroY;
    const h = Math.max(2, Math.abs(yAt(row.pnlCny) - zeroY));
    return { ...row, x, y, h, barW, shortLabel: row.month.slice(2) };
  });
  return { W, H, pad, plotW, plotH, zeroY, targetY, target, bars };
});

function setPresetIncome(val) {
  goal.value = normalizeGoalConfig({ ...goal.value, targetMonthlyIncome: val });
}
function setPresetSwr(val) {
  goal.value = normalizeGoalConfig({ ...goal.value, swrPct: val });
}
function setPresetMix(ndx, spx) {
  goal.value = normalizeGoalConfig({ ...goal.value, ndxWeightPct: ndx, spxWeightPct: spx });
}
function setPresetExtraCapital(val) {
  goal.value = normalizeGoalConfig({ ...goal.value, extraCapital: val });
}
function onNdxWeightInput(event) {
  const ndx = Math.max(0, Math.min(100, Math.round(Number(event.target.value) || 0)));
  goal.value = normalizeGoalConfig({ ...goal.value, ndxWeightPct: ndx, spxWeightPct: 100 - ndx });
}

async function fetchFxRate() {
  try {
    const res = await fetch('/fx-data.js');
    if (!res.ok) return;
    const text = await res.text();
    const match = text.match(/closes\s*:\s*\[([^\]]+)\]/);
    if (!match) return;
    const closes = match[1].split(',').map(s => Number(s.trim())).filter(Number.isFinite);
    const rate = latestUsdCnyRate({ closes });
    if (rate > 0) fxRate.value = rate;
  } catch { /* keep default 7.2 */ }
}

async function fetchQuote(symbol) {
  if (isCnFund(symbol)) {
    try {
      const res = await fetch(`${endpoint}/fund-nav/${encodeURIComponent(symbol)}`, { cache: 'no-store' });
      if (!res.ok) return;
      const data = await res.json();
      const price = Number(data?.price);
      if (Number.isFinite(price) && price > 0) {
        quotesBySymbol.value = { ...quotesBySymbol.value, [symbol]: { price, date: data.date || '' } };
      }
    } catch { /* ignore */ }
    return;
  }
  if (!isUsTicker(symbol)) return;
  try {
    const res = await fetch(`/api/top100/stock/${encodeURIComponent(symbol)}?range=1wk&interval=1d`);
    if (!res.ok) return;
    const data = await res.json();
    const valid = (data?.bars || [])
      .map(b => ({ date: b?.[0] || '', close: Number(b?.[2]) }))
      .filter(r => Number.isFinite(r.close) && r.close > 0);
    if (!valid.length) return;
    const latest = valid[valid.length - 1];
    const prev = valid.length >= 2 ? valid[valid.length - 2].close : null;
    quotesBySymbol.value = { ...quotesBySymbol.value, [symbol]: { price: latest.close, prevClose: prev, date: latest.date } };
  } catch { /* ignore */ }
}

async function loadCloudData() {
  try {
    const res = await fetch(endpoint, { cache: 'no-store' });
    if (res.status === 401 || res.status === 403 || res.status === 503) {
      authState.value = 'guest';
      return;
    }
    if (!res.ok) {
      authState.value = 'guest';
      return;
    }
    const data = await res.json();
    authState.value = 'authenticated';
    plans.value = Array.isArray(data?.plans) ? data.plans : [];
    executions.value = Array.isArray(data?.executions) ? data.executions : [];
    executionSummary.value = Array.isArray(data?.executionSummary) ? data.executionSummary : [];
    executionCashflows.value = Array.isArray(data?.executionCashflows) ? data.executionCashflows : null;

    // Fetch latest quotes for active holdings so totalMarketValueCny matches /plans.
    const needed = new Set();
    for (const plan of plans.value) {
      const stat = summaryMap.value.get(plan.id);
      if (!stat || !(stat.totalShares > 0)) continue;
      if (plan.portfolio?.legs?.length && stat.bySymbol) {
        for (const leg of Object.values(stat.bySymbol)) {
          if (leg.totalShares > 0) needed.add(leg.symbol);
        }
      } else {
        needed.add(plan.symbol);
      }
    }
    await Promise.all([...needed].map(sym => fetchQuote(sym)));

    // Fetch cloud goal settings.
    const goalRes = await fetch(`${endpoint}/goal`, { cache: 'no-store' });
    if (goalRes.ok) {
      const goalData = await goalRes.json();
      cloudMigrated.value = goalData?.migrated !== false;
      if (goalData?.goal) {
        loadedFromCloud.value = true;
        goal.value = normalizeGoalConfig(goalData.goal);
        saveLocalGoal(goal.value);
        syncStatus.value = '已从云端同步目标配置。';
      } else if (cloudMigrated.value) {
        syncStatus.value = '已连接实盘数据；修改目标后将自动同步至云端。';
        loadedFromCloud.value = true;
      } else {
        syncStatus.value = '云端目标表尚未迁移，当前配置暂存本机。';
      }
    }
  } catch {
    authState.value = 'guest';
  }
}

async function saveGoalToCloud(showMessage = false) {
  if (authState.value !== 'authenticated' || !cloudMigrated.value) return;
  saving.value = true;
  syncError.value = '';
  try {
    const payload = normalizeGoalConfig(goal.value);
    const res = await fetch(`${endpoint}/goal`, {
      method: 'PUT',
      cache: 'no-store',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    if (res.status === 503) {
      cloudMigrated.value = false;
      syncStatus.value = '云端目标表尚未迁移，当前配置暂存本机。';
      return;
    }
    if (res.status === 401 || res.status === 403) {
      authState.value = 'guest';
      syncStatus.value = '登录已失效，当前配置已保存在本机。';
      return;
    }
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      syncError.value = body.error || '云端保存失败，配置已暂存本机。';
      return;
    }
    const data = await res.json();
    if (data?.goal) saveLocalGoal(data.goal);
    syncStatus.value = showMessage ? '目标配置已保存并同步至云端。' : '已自动同步至云端。';
  } catch {
    syncError.value = '网络异常，配置已暂存本机。';
  } finally {
    saving.value = false;
  }
}

function resetGoalDefaults() {
  goal.value = { ...DEFAULT_GOAL };
  saveLocalGoal(goal.value);
  if (authState.value === 'authenticated' && cloudMigrated.value) saveGoalToCloud(true);
}

watch(goal, (next) => {
  saveLocalGoal(next);
  if (authState.value !== 'authenticated' || !cloudMigrated.value || !loadedFromCloud.value) return;
  clearTimeout(saveTimer.value);
  saveTimer.value = setTimeout(() => { saveGoalToCloud(false); }, 600);
}, { deep: true });

onMounted(() => {
  document.title = '退休目标 · 收益追踪';
  fetchFxRate();
  loadCloudData();
});
</script>

<template>
  <main class="wrap goal-page">
    <header class="goal-header">
      <div>
        <h1>退休目标 · 收益追踪</h1>
        <p class="sub">把「每月收益达到 ¥{{ moneyFmt.format(goal.targetMonthlyIncome) }}」拆成清晰的目标本金、当前进度与纳指100 / 标普500 定投规划。</p>
      </div>
      <nav class="goal-nav" aria-label="页面导航">
        <a class="btn" href="/">计算器</a>
        <a class="btn" href="/plans">定投提醒</a>
        <a class="btn" href="/market">行情</a>
        <a class="btn" href="/top100">Top100</a>
        <a class="btn" href="/qqq-frequency">频率对比</a>
        <button class="btn" type="button" @click="toggleTheme">{{ toggleLabel }}</button>
      </nav>
    </header>

    <section class="goal-banner" role="status">
      <div v-if="authState === 'loading'">正在检测登录状态与实盘持仓…</div>
      <template v-else-if="authState === 'authenticated'">
        <div>
          <strong>{{ usingLiveData ? '实盘模式' : '手动模拟模式' }}</strong>
          <span class="sub"> · {{ syncStatus || '已登录' }}</span>
          <span v-if="syncError" class="goal-err"> · {{ syncError }}</span>
        </div>
        <div class="goal-banner-actions">
          <button v-if="hasLivePortfolio" class="btn" type="button" @click="useManualMode = !useManualMode">
            {{ useManualMode ? '切回实盘数据' : '临时手动模拟' }}
          </button>
          <button class="btn" type="button" :disabled="saving || !cloudMigrated" @click="saveGoalToCloud(true)">
            {{ saving ? '同步中…' : '立即同步云端' }}
          </button>
        </div>
      </template>
      <template v-else>
        <div>
          <strong>本地测算模式</strong>
          <span class="sub"> · 目标配置已自动保存至本机浏览器；登录后可自动关联实盘收益并跨设备同步。</span>
        </div>
        <a class="btn" href="/plans">登录关联实盘 →</a>
      </template>
    </section>

    <section class="goal-panel goal-hero" aria-labelledby="goal-progress-title">
      <div class="goal-hero-head">
        <div>
          <p class="goal-eyebrow">目标进度（按 {{ goal.swrPct }}% 安全提取率）</p>
          <h2 id="goal-progress-title">
            {{ goalSummary.reached ? '已达成目标本金 🎉' : `距每月 ¥${moneyFmt.format(goal.targetMonthlyIncome)} 还差 ¥${moneyFmt.format(Math.round(goalSummary.monthlyIncomeGap))}/月` }}
          </h2>
        </div>
        <div class="goal-pct">
          <strong>{{ goalSummary.rawProgressPct.toFixed(1) }}%</strong>
          <span class="sub">目标总资产 {{ formatWan(goalSummary.targetCapitalCny) }}</span>
        </div>
      </div>

      <div class="goal-progress-track" role="progressbar" :aria-valuenow="Math.round(goalSummary.progressPct)" aria-valuemin="0" aria-valuemax="100">
        <div class="goal-progress-fill" :style="{ width: `${Math.max(goalSummary.progressPct > 0 ? 1.5 : 0, goalSummary.progressPct)}%` }"></div>
      </div>

      <div class="goal-kpis">
        <div class="goal-kpi">
          <small>当前可持续月收益</small>
          <strong>¥{{ moneyFmt.format(Math.round(goalSummary.sustainableMonthlyIncome)) }} / 月</strong>
          <span class="sub">按 {{ goal.swrPct }}% 提取率 ÷ 12 折算</span>
        </div>
        <div class="goal-kpi">
          <small>{{ usingLiveData ? (extraCapitalNum > 0 ? '测算总资产（含额外本金）' : '实盘估算总资产') : (extraCapitalNum > 0 ? '测算总资产（含额外本金）' : '当前投入本金') }}</small>
          <strong>{{ formatWan(goalSummary.currentCapitalCny) }}</strong>
          <span class="sub">
            <template v-if="extraCapitalNum > 0">{{ usingLiveData ? '实盘' : '本金' }} {{ formatWan(baseCapitalCny) }} + 额外 {{ formatWan(extraCapitalNum) }} · </template>
            {{ goalSummary.reached ? '已覆盖目标资产' : `本金还差 ${formatWan(goalSummary.capitalGap)}` }}
          </span>
        </div>
        <div class="goal-kpi">
          <small>预计达标时间</small>
          <strong>{{ formatMonths(goalSummary.monthsToGoal) }}</strong>
          <span class="sub">
            <template v-if="goalSummary.estimatedGoalYm && !goalSummary.reached">预计 {{ goalSummary.estimatedGoalYm }} · </template>
            净年化 {{ goalSummary.effectiveNetRatePct.toFixed(2) }}%
          </span>
        </div>
        <div class="goal-kpi">
          <small>{{ goal.targetYears }} 年达标需月投</small>
          <strong>¥{{ moneyFmt.format(Math.round(goalSummary.requiredMonthlyForTargetYears)) }} / 月</strong>
          <span class="sub">
            当前月投 ¥{{ moneyFmt.format(Math.round(goalSummary.monthlyContributionCny)) }} ·
            <template v-if="goalSummary.monthlyContributionGap > 0">差 ¥{{ moneyFmt.format(Math.round(goalSummary.monthlyContributionGap)) }}/月</template>
            <template v-else>已满足目标节奏</template>
          </span>
        </div>
      </div>
    </section>

    <section v-if="usingLiveData && portfolioDashboard.hasValuation" class="goal-panel" aria-labelledby="goal-live-pnl-title">
      <div class="goal-panel-head">
        <h2 id="goal-live-pnl-title">实盘收益 vs 目标对照</h2>
        <span class="sub">参考汇率 1 USD ≈ ¥{{ fxRate.toFixed(2) }} · <a href="/plans">查看打卡明细 →</a></span>
      </div>
      <div class="goal-kpis">
        <div class="goal-kpi">
          <small>当月估算盈亏</small>
          <strong v-if="monthlyPnlStats.currentMonthPnlCny != null" :class="monthlyPnlStats.currentMonthPnlCny >= 0 ? 'pnl-up' : 'pnl-down'">
            {{ formatSigned(monthlyPnlStats.currentMonthPnlCny) }}
          </strong>
          <strong v-else>—</strong>
          <span v-if="monthlyPnlStats.currentMonthPnlCny != null" class="sub">
            距目标 {{ monthlyPnlStats.currentMonthPnlCny >= goal.targetMonthlyIncome ? `超出 ${formatSigned(monthlyPnlStats.currentMonthPnlCny - goal.targetMonthlyIncome)}` : `差 ¥${moneyFmt.format(Math.round(goal.targetMonthlyIncome - monthlyPnlStats.currentMonthPnlCny))}` }}
          </span>
        </div>
        <div class="goal-kpi">
          <small>历史月均盈亏（{{ monthlyPnlStats.monthsHeld }} 个月）</small>
          <strong v-if="monthlyPnlStats.avgMonthlyPnlCny != null" :class="monthlyPnlStats.avgMonthlyPnlCny >= 0 ? 'pnl-up' : 'pnl-down'">
            {{ formatSigned(monthlyPnlStats.avgMonthlyPnlCny) }}
          </strong>
          <strong v-else>—</strong>
          <span v-if="monthlyPnlStats.avgMonthlyPnlCny != null" class="sub">
            距目标 {{ monthlyPnlStats.avgMonthlyPnlCny >= goal.targetMonthlyIncome ? `超出 ${formatSigned(monthlyPnlStats.avgMonthlyPnlCny - goal.targetMonthlyIncome)}` : `差 ¥${moneyFmt.format(Math.round(goal.targetMonthlyIncome - monthlyPnlStats.avgMonthlyPnlCny))}` }}
          </span>
        </div>
        <div class="goal-kpi">
          <small>累计总盈亏（含已落袋）</small>
          <strong :class="portfolioDashboard.totalPnlCny >= 0 ? 'pnl-up' : 'pnl-down'">
            {{ formatSigned(portfolioDashboard.totalPnlCny) }}
          </strong>
          <span v-if="portfolioDashboard.totalReturnPct != null" class="sub">
            总收益率 {{ portfolioDashboard.totalReturnPct >= 0 ? '+' : '' }}{{ portfolioDashboard.totalReturnPct.toFixed(2) }}%
          </span>
        </div>
        <div class="goal-kpi">
          <small>实盘年化（XIRR）</small>
          <strong v-if="portfolioDashboard.xirrPct != null" :class="portfolioDashboard.xirrPct >= 0 ? 'pnl-up' : 'pnl-down'">
            {{ portfolioDashboard.xirrPct >= 0 ? '+' : '' }}{{ portfolioDashboard.xirrPct.toFixed(2) }}%
          </strong>
          <strong v-else class="sub">
            {{ portfolioDashboard.xirrStatus === 'too_short' ? '持仓满 30 天展示' : portfolioDashboard.xirrStatus === 'incomplete' ? '需全部打卡记录' : '暂无' }}
          </strong>
          <span class="sub">与预设净年化 {{ goalSummary.effectiveNetRatePct.toFixed(2) }}% 对照</span>
        </div>
      </div>

      <div v-if="monthlyBarChart" class="goal-chart-block">
        <div class="goal-panel-head">
          <h3>近 {{ monthlyBarChart.bars.length }} 个月盈亏估算（虚线为 ¥{{ moneyFmt.format(monthlyBarChart.target) }} 目标）</h3>
          <span class="sub">按月成交价与最新价估算，权益资产单月波动属正常现象。</span>
        </div>
        <svg class="goal-svg" :viewBox="`0 0 ${monthlyBarChart.W} ${monthlyBarChart.H}`" role="img" aria-label="月度盈亏柱状图">
          <line :x1="monthlyBarChart.pad.left" :x2="monthlyBarChart.W - monthlyBarChart.pad.right" :y1="monthlyBarChart.zeroY" :y2="monthlyBarChart.zeroY" class="axis-line" />
          <line :x1="monthlyBarChart.pad.left" :x2="monthlyBarChart.W - monthlyBarChart.pad.right" :y1="monthlyBarChart.targetY" :y2="monthlyBarChart.targetY" class="target-line" />
          <text :x="monthlyBarChart.pad.left - 6" :y="monthlyBarChart.targetY + 4" text-anchor="end" class="tick-target">¥{{ moneyFmt.format(monthlyBarChart.target) }}</text>
          <g v-for="bar in monthlyBarChart.bars" :key="bar.month">
            <rect :x="bar.x" :y="bar.y" :width="bar.barW" :height="bar.h" :class="bar.pnlCny >= 0 ? 'bar-up' : 'bar-down'" rx="3">
              <title>{{ bar.month }}: {{ formatSigned(bar.pnlCny) }}</title>
            </rect>
            <text :x="bar.x + bar.barW / 2" :y="monthlyBarChart.H - 8" text-anchor="middle" class="tick-text">{{ bar.shortLabel }}</text>
          </g>
        </svg>
      </div>
    </section>

    <div class="goal-grid">
      <section class="goal-panel" aria-labelledby="goal-settings-title">
        <div class="goal-panel-head">
          <h2 id="goal-settings-title">目标参数设定</h2>
          <button class="btn" type="button" @click="resetGoalDefaults">恢复默认</button>
        </div>

        <div class="goal-form">
          <div class="goal-field">
            <label for="goal-monthly">目标每月收益（元）</label>
            <input id="goal-monthly" v-model.number="goal.targetMonthlyIncome" type="number" min="100" max="1000000" step="100" />
            <div class="goal-chips">
              <button v-for="v in [1500, 3000, 5000, 10000]" :key="v" type="button" class="btn" :aria-pressed="goal.targetMonthlyIncome === v" @click="setPresetIncome(v)">¥{{ moneyFmt.format(v) }}</button>
            </div>
          </div>

          <div class="goal-field">
            <label for="goal-swr">安全提取率（年化 %）</label>
            <input id="goal-swr" v-model.number="goal.swrPct" type="number" min="1" max="12" step="0.1" />
            <div class="goal-chips">
              <button v-for="v in [3.5, 4, 5]" :key="v" type="button" class="btn" :aria-pressed="goal.swrPct === v" @click="setPresetSwr(v)">{{ v }}%</button>
            </div>
          </div>

          <div class="goal-field-row">
            <div class="goal-field">
              <label for="goal-return">预期年化收益率（%）</label>
              <input id="goal-return" v-model.number="goal.expectedAnnualReturnPct" type="number" min="-5" max="30" step="0.5" />
            </div>
            <div class="goal-field">
              <label for="goal-fee">综合年费率（%）</label>
              <input id="goal-fee" v-model.number="goal.feePct" type="number" min="0" max="3" step="0.05" />
            </div>
          </div>

          <div class="goal-field-row">
            <div class="goal-field">
              <label for="goal-inflation">计入年通胀（%）</label>
              <input id="goal-inflation" v-model.number="goal.inflationPct" type="number" min="0" max="10" step="0.1" />
            </div>
            <div class="goal-field">
              <label for="goal-years">期望达标年限（年）</label>
              <input id="goal-years" v-model.number="goal.targetYears" type="number" min="1" max="40" step="1" />
            </div>
          </div>

          <div v-if="!usingLiveData" class="goal-field-row">
            <div class="goal-field">
              <label for="goal-capital">当前本金（元）</label>
              <input id="goal-capital" v-model.number="goal.manualCapital" type="number" min="0" max="1000000000" step="1000" />
            </div>
            <div class="goal-field">
              <label for="goal-contribution">每月定投金额（元）</label>
              <input id="goal-contribution" v-model.number="goal.manualMonthlyContribution" type="number" min="0" max="10000000" step="100" />
            </div>
          </div>

          <div class="goal-field">
            <label for="goal-extra-capital">额外本金 / 计划加仓（元）</label>
            <input id="goal-extra-capital" v-model.number="goal.extraCapital" type="number" min="0" max="1000000000" step="1000" />
            <div class="goal-chips">
              <button v-for="v in [0, 30000, 50000, 100000]" :key="v" type="button" class="btn" :aria-pressed="extraCapitalNum === v" @click="setPresetExtraCapital(v)">
                {{ v === 0 ? '不加仓' : `+${v / 10000}万` }}
              </button>
            </div>
            <p class="sub">可用于叠加未录入打卡的场外本金，或试算一次性/分批加仓后的达标时间（不影响实盘收益统计）。</p>
          </div>

          <div class="goal-field">
            <label for="goal-ndx-weight">纳指 100 / 标普 500 目标配比（{{ goal.ndxWeightPct }}% / {{ goal.spxWeightPct }}%）</label>
            <input id="goal-ndx-weight" type="range" min="0" max="100" step="5" :value="goal.ndxWeightPct" @input="onNdxWeightInput" />
            <div class="goal-chips">
              <button type="button" class="btn" :aria-pressed="goal.ndxWeightPct === 60 && goal.spxWeightPct === 40" @click="setPresetMix(60, 40)">60 / 40</button>
              <button type="button" class="btn" :aria-pressed="goal.ndxWeightPct === 50 && goal.spxWeightPct === 50" @click="setPresetMix(50, 50)">50 / 50</button>
              <button type="button" class="btn" :aria-pressed="goal.ndxWeightPct === 70 && goal.spxWeightPct === 30" @click="setPresetMix(70, 30)">70 / 30</button>
              <button type="button" class="btn" :aria-pressed="goal.ndxWeightPct === 30 && goal.spxWeightPct === 70" @click="setPresetMix(30, 70)">30 / 70</button>
            </div>
            <p class="sub">
              按当前月投 ¥{{ moneyFmt.format(Math.round(effectiveMonthlyCny)) }} 分配：
              纳指 100 约 <strong>¥{{ moneyFmt.format(Math.round(effectiveMonthlyCny * goal.ndxWeightPct / 100)) }}</strong>，
              标普 500 约 <strong>¥{{ moneyFmt.format(Math.round(effectiveMonthlyCny * goal.spxWeightPct / 100)) }}</strong>。
            </p>
          </div>
        </div>
      </section>

      <section class="goal-panel" aria-labelledby="goal-alloc-title">
        <h2 id="goal-alloc-title">纳指100 / 标普500 配比偏离</h2>
        <template v-if="usingLiveData && allocation.totalCny > 0">
          <p class="sub">{{ allocation.rebalanceHint }}</p>
          <div class="goal-alloc-rows">
            <div class="goal-alloc-item">
              <div class="goal-alloc-head">
                <strong>纳指 100</strong>
                <span>实盘 {{ allocation.actualNdxPct.toFixed(1) }}% · 目标 {{ allocation.targetNdxPct }}%</span>
              </div>
              <div class="goal-progress-track">
                <div class="goal-progress-fill ndx" :style="{ width: `${Math.min(100, allocation.actualNdxPct)}%` }"></div>
              </div>
              <small class="sub">市值 ¥{{ moneyFmt.format(Math.round(allocation.buckets.ndx)) }}（偏离 {{ allocation.ndxDiffPct >= 0 ? '+' : '' }}{{ allocation.ndxDiffPct.toFixed(1) }}%）</small>
            </div>
            <div class="goal-alloc-item">
              <div class="goal-alloc-head">
                <strong>标普 500</strong>
                <span>实盘 {{ allocation.actualSpxPct.toFixed(1) }}% · 目标 {{ allocation.targetSpxPct }}%</span>
              </div>
              <div class="goal-progress-track">
                <div class="goal-progress-fill spx" :style="{ width: `${Math.min(100, allocation.actualSpxPct)}%` }"></div>
              </div>
              <small class="sub">市值 ¥{{ moneyFmt.format(Math.round(allocation.buckets.spx)) }}（偏离 {{ allocation.spxDiffPct >= 0 ? '+' : '' }}{{ allocation.spxDiffPct.toFixed(1) }}%）</small>
            </div>
            <div v-if="allocation.actualOtherPct > 0.1" class="goal-alloc-item">
              <div class="goal-alloc-head">
                <strong>其他标的</strong>
                <span>实盘 {{ allocation.actualOtherPct.toFixed(1) }}%</span>
              </div>
              <small class="sub">市值 ¥{{ moneyFmt.format(Math.round(allocation.buckets.other)) }}</small>
            </div>
          </div>
        </template>
        <template v-else>
          <p class="sub">目标配比：纳指 100 <strong>{{ goal.ndxWeightPct }}%</strong> + 标普 500 <strong>{{ goal.spxWeightPct }}%</strong>。</p>
          <p class="sub">登录后并录入实盘打卡记录，这里会自动对照你的实际持仓比例并提示下次定投优先补哪边。</p>
        </template>

        <div class="goal-links">
          <a class="btn" href="/plans">管理定投计划与打卡 →</a>
          <a class="btn" href="/">去计算器做历史回测 →</a>
        </div>
      </section>
    </div>

    <section v-if="projectionChart" class="goal-panel" aria-labelledby="goal-chart-title">
      <div class="goal-panel-head">
        <h2 id="goal-chart-title">资产增长与目标线（{{ formatWan(goalSummary.targetCapitalCny) }}）</h2>
        <span class="sub">
          假设净年化 {{ goalSummary.effectiveNetRatePct.toFixed(2) }}%，每月末定投 ¥{{ moneyFmt.format(Math.round(goalSummary.monthlyContributionCny)) }}
          <template v-if="monthsSavedByExtra === 'from_unreachable'"> · 叠加额外本金后预计可达成目标</template>
          <template v-else-if="monthsSavedByExtra > 0"> · 相比未加仓提前 <strong>{{ formatMonths(monthsSavedByExtra) }}</strong> 达标</template>
        </span>
      </div>
      <svg class="goal-svg" :viewBox="`0 0 ${projectionChart.W} ${projectionChart.H}`" role="img" aria-label="资产增长预测与目标线图表">
        <g v-for="tick in projectionChart.yTicks" :key="tick.key">
          <line :x1="projectionChart.pad.left" :x2="projectionChart.W - projectionChart.pad.right" :y1="tick.y" :y2="tick.y" class="grid-line" />
          <text :x="projectionChart.pad.left - 8" :y="tick.y + 4" text-anchor="end" class="tick-text">{{ tick.label }}</text>
        </g>
        <path :d="projectionChart.areaPath" class="proj-area" />
        <path v-if="projectionChart.basePath" :d="projectionChart.basePath" class="proj-base" />
        <path :d="projectionChart.prinPath" class="proj-principal" />
        <path :d="projectionChart.valPath" class="proj-value" />
        <circle :cx="projectionChart.startPoint.x" :cy="projectionChart.startPoint.y" r="3.5" class="start-dot" />
        <line :x1="projectionChart.pad.left" :x2="projectionChart.W - projectionChart.pad.right" :y1="projectionChart.targetY" :y2="projectionChart.targetY" class="target-line" />
        <text :x="projectionChart.targetLabelX" :y="projectionChart.targetLabelY" :text-anchor="projectionChart.targetLabelAnchor" class="tick-target">目标 {{ formatWan(goalSummary.targetCapitalCny) }}</text>
        <circle v-if="projectionChart.baseCrossPoint" :cx="projectionChart.baseCrossPoint.x" :cy="projectionChart.baseCrossPoint.y" r="4" class="base-cross-dot">
          <title>未加仓预计 {{ projectionChart.baseCrossPoint.label }}</title>
        </circle>
        <g v-if="projectionChart.crossPoint">
          <circle :cx="projectionChart.crossPoint.x" :cy="projectionChart.crossPoint.y" r="5" class="cross-dot" />
          <text :x="projectionChart.crossPoint.labelX" :y="projectionChart.crossPoint.labelY" text-anchor="middle" class="tick-target">预计 {{ projectionChart.crossPoint.label }}</text>
        </g>
        <text v-for="tick in projectionChart.xTicks" :key="tick.key" :x="tick.x" :y="projectionChart.H - 8" :text-anchor="tick.anchor" class="tick-text">{{ tick.label }}</text>
      </svg>
      <div class="goal-legend">
        <span><i class="swatch swatch-val"></i>{{ extraCapitalNum > 0 ? '预计总资产（含额外本金）' : '预计总资产' }}</span>
        <span v-if="projectionChart.basePath"><i class="swatch swatch-base"></i>未加仓原轨迹</span>
        <span><i class="swatch swatch-prin"></i>累计投入本金</span>
        <span><i class="swatch swatch-target"></i>目标本金线</span>
      </div>
    </section>

    <footer class="goal-footer">
      注：权益指数基金无固定月分红，「可持续月收益」按 <strong>总资产 × 安全提取率 ÷ 12</strong> 折算；历史收益及预期年化不代表未来表现，仅供参考，不构成投资建议。
    </footer>
  </main>
</template>

<style scoped>
.goal-page { max-width: 1120px; margin: 0 auto; padding: 24px clamp(16px, 3vw, 28px); color: var(--text-primary); }
.goal-header { display: flex; justify-content: space-between; align-items: flex-start; gap: 16px; flex-wrap: wrap; margin-bottom: 16px; }
.goal-header h1 { margin: 0 0 6px; font-size: clamp(24px, 4vw, 34px); }
.goal-nav { display: flex; flex-wrap: wrap; gap: 6px; }
.goal-nav a.btn, .goal-links a.btn, .goal-banner a.btn { text-decoration: none; }
.goal-banner { display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 10px; padding: 10px 14px; border: 1px solid var(--border); border-radius: 10px; background: var(--field); margin-bottom: 16px; font-size: 13px; }
.goal-banner-actions { display: flex; flex-wrap: wrap; gap: 8px; }
.goal-err { color: #b64c45; }

.goal-panel { border: 1px solid var(--border); border-radius: 12px; background: var(--surface-1); padding: clamp(14px, 3vw, 22px); margin-bottom: 16px; }
.goal-panel-head { display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 8px; margin-bottom: 12px; }
.goal-panel h2 { margin: 0; font-size: 18px; }
.goal-panel h3 { margin: 0; font-size: 14px; }
.goal-panel-head a { color: var(--text-primary); }

.goal-hero-head { display: flex; justify-content: space-between; align-items: flex-end; flex-wrap: wrap; gap: 12px; margin-bottom: 12px; }
.goal-eyebrow { margin: 0 0 4px; font: 12px var(--font-mono); color: var(--text-secondary); letter-spacing: .04em; }
.goal-hero h2 { margin: 0; font-size: clamp(20px, 3.2vw, 26px); }
.goal-pct { text-align: right; }
.goal-pct strong { display: block; font: 700 28px var(--font-mono); }

.goal-progress-track { width: 100%; height: 12px; background: var(--field); border-radius: 999px; overflow: hidden; border: 1px solid var(--border); }
.goal-progress-fill { height: 100%; background: linear-gradient(90deg, #4b7cf5, #28a06b); border-radius: 999px; transition: width .25s ease; }
.goal-progress-fill.ndx { background: #4b7cf5; }
.goal-progress-fill.spx { background: #28a06b; }

.goal-kpis { display: grid; grid-template-columns: repeat(auto-fit, minmax(190px, 1fr)); gap: 12px; margin-top: 16px; }
.goal-kpi { padding: 12px; border-radius: 10px; background: var(--field); min-width: 0; }
.goal-kpi small { display: block; font-size: 12px; color: var(--text-secondary); }
.goal-kpi strong { display: block; margin: 4px 0; font: 700 18px var(--font-mono); font-variant-numeric: tabular-nums; overflow-wrap: anywhere; }
.goal-kpi .sub { font-size: 12px; }

.goal-grid { display: grid; grid-template-columns: 1.25fr 1fr; gap: 16px; }
.goal-form { display: flex; flex-direction: column; gap: 14px; }
.goal-field { display: flex; flex-direction: column; gap: 6px; min-width: 0; }
.goal-field-row { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; }
.goal-field label { font-size: 13px; color: var(--text-secondary); }
.goal-field input[type="number"] { width: 100%; box-sizing: border-box; padding: 8px 10px; border: 1px solid var(--border); border-radius: 8px; background: var(--field); color: var(--text-primary); font: 14px var(--font-mono); }
.goal-field input[type="range"] { width: 100%; }
.goal-chips { display: flex; flex-wrap: wrap; gap: 6px; }
.goal-chips .btn { padding: 4px 10px; font-size: 12px; }

.goal-alloc-rows { display: flex; flex-direction: column; gap: 14px; margin-top: 12px; }
.goal-alloc-head { display: flex; justify-content: space-between; align-items: baseline; font-size: 13px; margin-bottom: 6px; gap: 8px; }
.goal-links { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 16px; }

.goal-chart-block { margin-top: 18px; padding-top: 16px; border-top: 1px solid var(--border); }
.goal-svg { width: 100%; height: auto; display: block; overflow: visible; }
.grid-line { stroke: var(--border); stroke-width: 1; }
.axis-line { stroke: var(--text-secondary); stroke-width: 1; opacity: 0.6; }
.target-line { stroke: #d97706; stroke-width: 1.5; stroke-dasharray: 5 4; }
.proj-area { fill: color-mix(in srgb, #4b7cf5 14%, transparent); }
.proj-value { fill: none; stroke: #4b7cf5; stroke-width: 2.4; }
.proj-base { fill: none; stroke: #0d9488; stroke-width: 1.9; stroke-dasharray: 6 4; opacity: 0.92; }
.proj-principal { fill: none; stroke: var(--text-secondary); stroke-width: 1.6; stroke-dasharray: 4 3; opacity: 0.85; }
.start-dot { fill: #4b7cf5; stroke: var(--surface-1); stroke-width: 1.5; }
.base-cross-dot { fill: #0d9488; stroke: var(--surface-1); stroke-width: 1.5; }
.cross-dot { fill: #d97706; stroke: var(--surface-1); stroke-width: 2; }
.bar-up { fill: #28754f; }
.bar-down { fill: #b64c45; }
.tick-text { fill: var(--text-secondary); font: 11px var(--font-mono); }
.tick-target { fill: #d97706; font: 600 11px var(--font-mono); paint-order: stroke fill; stroke: var(--surface-1); stroke-width: 4px; stroke-linejoin: round; }

.goal-legend { display: flex; flex-wrap: wrap; gap: 14px; font-size: 12px; color: var(--text-secondary); margin-top: 8px; }
.swatch { display: inline-block; width: 12px; height: 3px; vertical-align: middle; margin-right: 5px; border-radius: 2px; }
.swatch-val { background: #4b7cf5; }
.swatch-base { background: transparent; border-top: 2px dashed #0d9488; height: 0; border-radius: 0; }
.swatch-prin { background: transparent; border-top: 2px dashed var(--text-secondary); height: 0; border-radius: 0; }
.swatch-target { background: transparent; border-top: 2px dashed #d97706; height: 0; border-radius: 0; }

.pnl-up { color: #28754f; }
.pnl-down { color: #b64c45; }
.goal-footer { padding: 10px 0 24px; color: var(--text-secondary); font-size: 12px; line-height: 1.6; }

@media (max-width: 820px) {
  .goal-grid { grid-template-columns: 1fr; }
  .goal-field-row { grid-template-columns: 1fr; }
  .goal-pct { text-align: left; }
}
</style>
