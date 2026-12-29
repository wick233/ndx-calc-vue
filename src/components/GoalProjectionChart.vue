<script setup>
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';

const props = defineProps({
  points: { type: Array, required: true },
  basePoints: { type: Array, default: () => [] },
  targetCapital: { type: Number, required: true },
  swrPct: { type: Number, default: 4 },
  effectiveNetRatePct: { type: Number, default: 0 },
  monthlyContribution: { type: Number, default: 0 },
  monthsSavedByExtra: { type: [Number, String], default: null },
  hasExtraCapital: { type: Boolean, default: false },
});

const view = ref('chart');
const boxRef = ref(null);
const svgWidth = ref(720);
const activeIdx = ref(null);
let resizeObserver = null;

const moneyFmt = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 0 });
const formatYuan = v => `¥${moneyFmt.format(Math.round(Number(v) || 0))}`;
const formatWan = v => {
  const n = Number(v) || 0;
  if (Math.abs(n) >= 1e8) return `¥${(n / 1e8).toFixed(2)} 亿`;
  if (Math.abs(n) >= 1e4) return `¥${(n / 1e4).toFixed(Math.abs(n) >= 1e5 ? 1 : 2)} 万`;
  return formatYuan(n);
};
const axisFmt = v => {
  const a = Math.abs(v);
  if (a >= 1e8) return `${(v / 1e8).toFixed(1)}亿`;
  if (a >= 1e4) return `${Math.round(v / 1e4)}万`;
  return String(Math.round(v));
};
const formatMonths = months => {
  if (!Number.isFinite(months) || months <= 0) return '';
  const y = Math.floor(months / 12);
  const m = months % 12;
  if (y === 0) return `${m} 个月`;
  if (m === 0) return `${y} 年`;
  return `${y} 年 ${m} 个月`;
};

function niceTicks(max) {
  if (max <= 0) return [0, 1];
  const raw = max / 5;
  const mag = Math.pow(10, Math.floor(Math.log10(raw)));
  const n = raw / mag;
  const step = (n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10) * mag;
  const top = Math.ceil(max / step) * step;
  const out = [];
  for (let v = 0; v <= top + step * 0.001; v += step) out.push(v);
  return out;
}

const baseByOffset = computed(() => {
  const map = new Map();
  for (const pt of props.basePoints || []) map.set(pt.monthOffset, pt);
  return map;
});

const geometry = computed(() => {
  const pts = props.points || [];
  if (!pts.length) return null;
  const basePts = props.basePoints || [];
  const W = Math.max(260, Math.round(svgWidth.value || 720));
  const PLOT_H = 300;
  const M = { t: 34, r: 20, b: 34, l: 60 };
  const H = PLOT_H + M.t + M.b;
  const iw = Math.max(140, W - M.l - M.r);
  const ih = PLOT_H;

  const maxOffset = Math.max(1, pts[pts.length - 1].monthOffset || 1);
  let top = Math.max(props.targetCapital * 1.12, 10000);
  for (const p of pts) top = Math.max(top, p.value, p.principal);
  for (const p of basePts) top = Math.max(top, p.value);
  const ticks = niceTicks(top);
  const ymax = ticks[ticks.length - 1] || 1;

  const X = offset => M.l + (offset / maxOffset) * iw;
  const Y = v => M.t + ih - (Math.max(0, v) / ymax) * ih;

  // X-axis year ticks adaptive to width
  const totalYears = maxOffset / 12;
  const startYear = Number(String(pts[0].label || '').slice(0, 4)) || new Date().getFullYear();
  const stepY = Math.max(1, Math.ceil(totalYears / Math.max(3, Math.floor(iw / 52))));
  const xTicks = [];
  for (let y = 0; y <= Math.floor(totalYears); y += stepY) {
    xTicks.push({
      key: y,
      x: X(y * 12),
      label: String(startYear + y),
    });
  }

  const valLine = pts.map((p, i) => `${i ? 'L' : 'M'}${X(p.monthOffset).toFixed(1)} ${Y(p.value).toFixed(1)}`).join(' ');
  const prinLine = pts.map((p, i) => `${i ? 'L' : 'M'}${X(p.monthOffset).toFixed(1)} ${Y(p.principal).toFixed(1)}`).join(' ');
  const prinArea = `${prinLine} L${X(pts[pts.length - 1].monthOffset).toFixed(1)} ${Y(0).toFixed(1)} L${X(pts[0].monthOffset).toFixed(1)} ${Y(0).toFixed(1)} Z`;
  const revPrin = [...pts].reverse().map(p => `L${X(p.monthOffset).toFixed(1)} ${Y(p.principal).toFixed(1)}`).join(' ');
  const gainArea = `${valLine} ${revPrin} Z`;
  const baseLine = basePts.length >= 2
    ? basePts.map((p, i) => `${i ? 'L' : 'M'}${X(p.monthOffset).toFixed(1)} ${Y(p.value).toFixed(1)}`).join(' ')
    : '';

  const targetY = Y(props.targetCapital);
  const startDot = { x: X(pts[0].monthOffset), y: Y(pts[0].value) };

  // Target crossing marker
  let crossPoint = null;
  for (const p of pts) {
    if (props.targetCapital > 0 && p.value >= props.targetCapital) {
      const cx = X(p.monthOffset);
      const cy = Y(p.value);
      crossPoint = {
        x: cx,
        y: cy,
        label: p.label,
        labelX: Math.min(M.l + iw - 46, Math.max(M.l + 46, cx)),
        labelY: cy - 26 < M.t ? cy + 20 : cy - 12,
      };
      break;
    }
  }
  let baseCrossPoint = null;
  for (const p of basePts) {
    if (props.targetCapital > 0 && p.value >= props.targetCapital) {
      baseCrossPoint = { x: X(p.monthOffset), y: Y(p.value), label: p.label };
      break;
    }
  }

  // Keep target label cleanly away from crossing label and right-edge endpoint labels
  const targetOnRight = Boolean(crossPoint && crossPoint.labelX < M.l + iw * 0.42);
  const targetLabel = {
    x: targetOnRight ? M.l + iw - 6 : M.l + 6,
    y: targetY - 8 < M.t - 10 ? targetY + 16 : targetY - 8,
    anchor: targetOnRight ? 'end' : 'start',
  };

  // Endpoint direct labels (exact calculator collision-avoidance algorithm)
  const last = pts[pts.length - 1];
  const lx = X(last.monthOffset);
  const yv = Y(last.value);
  const yp = Y(last.principal);
  const lo = M.t - 2;
  const hi = M.t + ih - 5;
  const valAbove = yv <= yp;
  let up = (valAbove ? yv : yp) - 11;
  let dn = (valAbove ? yp : yv) + 19;
  if (dn - up < 24) {
    const mid = (up + dn) / 2;
    up = mid - 12;
    dn = mid + 12;
  }
  if (up < lo) { dn += lo - up; up = lo; }
  if (dn > hi) { up -= dn - hi; dn = hi; }
  if (up < lo) up = lo;

  const endpointLabels = [
    { key: 'val', x: lx, y: yv, textY: valAbove ? up : dn, color: 'var(--series-2)', text: formatYuan(last.value) },
    { key: 'prin', x: lx, y: yp, textY: valAbove ? dn : up, color: 'var(--series-1)', text: formatYuan(last.principal) },
  ];

  // If target label sits on the right AND collides vertically with endpoint labels, nudge it above/below the target line.
  if (targetOnRight && endpointLabels.some(el => Math.abs(el.textY - targetLabel.y) < 16)) {
    targetLabel.y = targetY + 16 <= hi ? targetY + 16 : Math.max(lo, targetY - 28);
  }

  return {
    W, H, M, iw, ih, ticks, ymax, X, Y, xTicks,
    valLine, prinLine, prinArea, gainArea, baseLine,
    targetY, targetLabel, startDot, crossPoint, baseCrossPoint,
    endpointLabels,
  };
});

const activePoint = computed(() => {
  const g = geometry.value;
  const pts = props.points || [];
  if (!g || activeIdx.value == null || !pts[activeIdx.value]) return null;
  const pt = pts[activeIdx.value];
  const basePt = baseByOffset.value.get(pt.monthOffset) || null;
  const gain = pt.value - pt.principal;
  const gainPct = pt.principal > 0 ? (gain / pt.principal) * 100 : 0;
  const sustainMonthly = (pt.value * (props.swrPct / 100)) / 12;
  const gap = props.targetCapital - pt.value;
  const x = g.X(pt.monthOffset);
  const yVal = g.Y(pt.value);
  const yPrin = g.Y(pt.principal);
  const yBase = basePt ? g.Y(basePt.value) : null;
  const tipLeft = x > g.M.l + g.iw * 0.56 ? Math.max(8, x - 224) : Math.min(g.W - 224, x + 14);
  const tipTop = Math.max(8, Math.min(g.H - 165, Math.min(yVal, yPrin) - 10));
  return {
    pt, basePt, gain, gainPct, sustainMonthly, gap,
    x, yVal, yPrin, yBase,
    diffVsBase: basePt ? pt.value - basePt.value : null,
    style: { left: `${tipLeft}px`, top: `${tipTop}px` },
  };
});

const tableRows = computed(() => {
  const pts = props.points || [];
  if (!pts.length) return [];
  const lastOffset = pts[pts.length - 1].monthOffset;
  return pts
    .filter(p => p.monthOffset === 0 || p.monthOffset % 12 === 0 || p.monthOffset === lastOffset)
    .map(p => {
      const basePt = baseByOffset.value.get(p.monthOffset) || null;
      const gain = p.value - p.principal;
      const sustainMonthly = (p.value * (props.swrPct / 100)) / 12;
      const progressPct = props.targetCapital > 0 ? (p.value / props.targetCapital) * 100 : 0;
      return {
        ...p,
        yearNum: (p.monthOffset / 12).toFixed(p.monthOffset % 12 === 0 ? 0 : 1),
        gain,
        sustainMonthly,
        progressPct,
        baseValue: basePt?.value ?? null,
        diffVsBase: basePt ? p.value - basePt.value : null,
      };
    });
});

function pickClosest(clientX) {
  const g = geometry.value;
  const pts = props.points || [];
  if (!g || !pts.length || !boxRef.value) return;
  const rect = boxRef.value.querySelector('svg')?.getBoundingClientRect();
  if (!rect || !rect.width) return;
  const relX = ((clientX - rect.left) / rect.width) * g.W;
  let best = 0;
  let bestDist = Infinity;
  for (let i = 0; i < pts.length; i++) {
    const dist = Math.abs(g.X(pts[i].monthOffset) - relX);
    if (dist < bestDist) {
      bestDist = dist;
      best = i;
    }
  }
  activeIdx.value = best;
}

function onPointerMove(event) {
  pickClosest(event.clientX);
}
function onPointerLeave() {
  activeIdx.value = null;
}
function onKeyDown(event) {
  const pts = props.points || [];
  if (!pts.length) return;
  if (event.key === 'ArrowRight') {
    event.preventDefault();
    activeIdx.value = activeIdx.value == null ? 0 : Math.min(pts.length - 1, activeIdx.value + 1);
  } else if (event.key === 'ArrowLeft') {
    event.preventDefault();
    activeIdx.value = activeIdx.value == null ? pts.length - 1 : Math.max(0, activeIdx.value - 1);
  } else if (event.key === 'Home') {
    event.preventDefault();
    activeIdx.value = 0;
  } else if (event.key === 'End') {
    event.preventDefault();
    activeIdx.value = pts.length - 1;
  } else if (event.key === 'Escape') {
    activeIdx.value = null;
  }
}

function exportCsv() {
  const headers = ['年份', '第N年', '累计本金', '投资收益', '预计总资产', '可持续月收益', '目标完成度(%)'];
  if (props.hasExtraCapital) headers.push('未加仓原资产', '加仓多出资产');
  const lines = [headers.join(',')];
  for (const row of tableRows.value) {
    const cols = [
      row.label,
      row.yearNum,
      Math.round(row.principal),
      Math.round(row.gain),
      Math.round(row.value),
      Math.round(row.sustainMonthly),
      row.progressPct.toFixed(1),
    ];
    if (props.hasExtraCapital) {
      cols.push(row.baseValue != null ? Math.round(row.baseValue) : '');
      cols.push(row.diffVsBase != null ? Math.round(row.diffVsBase) : '');
    }
    lines.push(cols.join(','));
  }
  const blob = new Blob([`\uFEFF${lines.join('\n')}`], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'goal-projection.csv';
  a.click();
  URL.revokeObjectURL(url);
}

function measureWidth() {
  const w = Math.round(boxRef.value?.clientWidth || 0);
  if (w > 0) svgWidth.value = w;
}

onMounted(() => {
  measureWidth();
  if (typeof ResizeObserver !== 'undefined' && boxRef.value) {
    resizeObserver = new ResizeObserver(measureWidth);
    resizeObserver.observe(boxRef.value);
  }
});
onBeforeUnmount(() => {
  resizeObserver?.disconnect();
});
</script>

<template>
  <section class="goal-panel goal-proj-card" aria-labelledby="goal-chart-title">
    <div class="goal-proj-head">
      <div>
        <h2 id="goal-chart-title">资产增长与目标线（{{ formatWan(targetCapital) }}）</h2>
        <p class="sub goal-proj-sub">
          假设净年化 {{ effectiveNetRatePct.toFixed(2) }}%，每月末定投 {{ formatYuan(monthlyContribution) }}
          <template v-if="monthsSavedByExtra === 'from_unreachable'"> · 叠加额外本金后预计可达成目标</template>
          <template v-else-if="monthsSavedByExtra > 0"> · 相比未加仓提前 <strong>{{ formatMonths(monthsSavedByExtra) }}</strong> 达标</template>
        </p>
      </div>
      <div class="goal-proj-tools">
        <div class="seg" role="group" aria-label="切换图表或表格">
          <button class="btn" type="button" :aria-pressed="view === 'chart'" @click="view = 'chart'">图表</button>
          <button class="btn" type="button" :aria-pressed="view === 'table'" @click="view = 'table'">表格</button>
        </div>
        <button class="btn" type="button" @click="exportCsv">导出 CSV</button>
      </div>
    </div>

    <div v-show="view === 'chart'">
      <div ref="boxRef" class="chart-box">
        <div class="chart-scroll">
          <svg
            v-if="geometry"
            :width="geometry.W"
            :height="geometry.H"
            :viewBox="`0 0 ${geometry.W} ${geometry.H}`"
            role="img"
            tabindex="0"
            aria-label="资产增长预测与目标线图表"
            @pointermove="onPointerMove"
            @pointerdown="onPointerMove"
            @pointerleave="onPointerLeave"
            @keydown="onKeyDown"
          >
            <!-- Y gridlines & ticks -->
            <g v-for="tick in geometry.ticks" :key="tick">
              <line :x1="geometry.M.l" :x2="geometry.M.l + geometry.iw" :y1="geometry.Y(tick)" :y2="geometry.Y(tick)" stroke="var(--gridline)" stroke-width="1" />
              <text :x="geometry.M.l - 9" :y="geometry.Y(tick) + 4" text-anchor="end" fill="var(--text-muted)" font-size="11" class="num-txt">{{ axisFmt(tick) }}</text>
            </g>

            <!-- X ticks & baseline -->
            <line :x1="geometry.M.l" :x2="geometry.M.l + geometry.iw" :y1="geometry.Y(0)" :y2="geometry.Y(0)" stroke="var(--baseline)" stroke-width="1" />
            <text v-for="tick in geometry.xTicks" :key="tick.key" :x="tick.x" :y="geometry.M.t + geometry.ih + 19" text-anchor="middle" fill="var(--text-muted)" font-size="11" class="num-txt">{{ tick.label }}</text>

            <!-- Dual stacked areas (matches calculator chart) -->
            <path :d="geometry.prinArea" fill="var(--series-1)" fill-opacity="0.18" />
            <path :d="geometry.gainArea" fill="var(--series-2)" fill-opacity="0.16" />

            <!-- Baseline curve without extra capital -->
            <path v-if="geometry.baseLine" :d="geometry.baseLine" class="proj-base" fill="none" stroke="#0d9488" stroke-width="1.9" stroke-dasharray="6 4" opacity="0.92" />

            <!-- Principal line with surface gap halo -->
            <path :d="geometry.prinLine" fill="none" stroke="var(--surface-1)" stroke-width="4" />
            <path :d="geometry.prinLine" fill="none" stroke="var(--series-1)" stroke-width="1.5" />

            <!-- Total value line -->
            <path :d="geometry.valLine" fill="none" stroke="var(--series-2)" stroke-width="2.2" stroke-linejoin="round" stroke-linecap="round" />

            <!-- Goal target horizontal line -->
            <line :x1="geometry.M.l" :x2="geometry.M.l + geometry.iw" :y1="geometry.targetY" :y2="geometry.targetY" stroke="#d97706" stroke-width="1.5" stroke-dasharray="5 4" />
            <text :x="geometry.targetLabel.x" :y="geometry.targetLabel.y" :text-anchor="geometry.targetLabel.anchor" class="tick-target">目标 {{ formatWan(targetCapital) }}</text>

            <!-- Start dot -->
            <circle :cx="geometry.startDot.x" :cy="geometry.startDot.y" r="3.5" fill="var(--series-2)" stroke="var(--surface-1)" stroke-width="1.5" />

            <!-- Base crossing dot -->
            <circle v-if="geometry.baseCrossPoint" :cx="geometry.baseCrossPoint.x" :cy="geometry.baseCrossPoint.y" r="4" fill="#0d9488" stroke="var(--surface-1)" stroke-width="1.5">
              <title>未加仓预计 {{ geometry.baseCrossPoint.label }}</title>
            </circle>

            <!-- Crossing dot & callout -->
            <g v-if="geometry.crossPoint">
              <line :x1="geometry.crossPoint.x" :x2="geometry.crossPoint.x" :y1="geometry.M.t" :y2="geometry.M.t + geometry.ih" stroke="#d97706" stroke-width="1" stroke-dasharray="3 3" opacity="0.45" />
              <circle :cx="geometry.crossPoint.x" :cy="geometry.crossPoint.y" r="5" fill="#d97706" stroke="var(--surface-1)" stroke-width="2" />
              <text :x="geometry.crossPoint.labelX" :y="geometry.crossPoint.labelY" text-anchor="middle" class="tick-target">预计 {{ geometry.crossPoint.label }}</text>
            </g>

            <!-- Endpoint direct labels (hidden while hovering) -->
            <g v-if="!activePoint">
              <g v-for="el in geometry.endpointLabels" :key="el.key">
                <circle :cx="el.x" :cy="el.y" r="4.5" :fill="el.color" stroke="var(--surface-1)" stroke-width="2" />
                <text :x="el.x - 9" :y="el.textY" text-anchor="end" :fill="el.color" font-size="12" font-weight="600" class="endpoint-txt">{{ el.text }}</text>
              </g>
            </g>

            <!-- Interactive crosshair & highlighted dots -->
            <g v-if="activePoint" pointer-events="none">
              <line :x1="activePoint.x" :x2="activePoint.x" :y1="geometry.M.t" :y2="geometry.M.t + geometry.ih" stroke="var(--baseline)" stroke-width="1" />
              <circle v-if="activePoint.yBase != null" :cx="activePoint.x" :cy="activePoint.yBase" r="4.5" fill="#0d9488" stroke="var(--surface-1)" stroke-width="2" />
              <circle :cx="activePoint.x" :cy="activePoint.yPrin" r="5" fill="var(--series-1)" stroke="var(--surface-1)" stroke-width="2" />
              <circle :cx="activePoint.x" :cy="activePoint.yVal" r="5" fill="var(--series-2)" stroke="var(--surface-1)" stroke-width="2" />
            </g>
          </svg>
        </div>

        <!-- Floating tooltip (same look as calculator) -->
        <div v-if="activePoint" class="tip on" :style="activePoint.style" aria-live="polite">
          <div class="t">{{ activePoint.pt.label }}（第 {{ (activePoint.pt.monthOffset / 12).toFixed(activePoint.pt.monthOffset % 12 === 0 ? 0 : 1) }} 年）</div>
          <div class="r"><span class="lb"><span class="swatch" style="background:var(--series-2)"></span>预计总资产</span><b>{{ formatYuan(activePoint.pt.value) }}</b></div>
          <div class="r"><span class="lb"><span class="swatch" style="background:var(--series-1)"></span>累计本金</span><b>{{ formatYuan(activePoint.pt.principal) }}</b></div>
          <div class="r"><span class="lb"><span class="swatch" style="background:var(--series-2);opacity:.45"></span>复利收益</span><b>{{ activePoint.gain >= 0 ? '+' : '' }}{{ formatYuan(activePoint.gain) }} ({{ activePoint.gainPct.toFixed(1) }}%)</b></div>
          <div class="hr"></div>
          <div class="r"><span class="lb">可持续月收益</span><b>{{ formatYuan(activePoint.sustainMonthly) }} / 月</b></div>
          <div class="r">
            <span class="lb">距目标 {{ formatWan(targetCapital) }}</span>
            <b :style="{ color: activePoint.gap <= 0 ? 'var(--good)' : 'var(--text-primary)' }">
              {{ activePoint.gap <= 0 ? `超出 ${formatYuan(Math.abs(activePoint.gap))}` : `差 ${formatYuan(activePoint.gap)}` }}
            </b>
          </div>
          <template v-if="activePoint.basePt">
            <div class="hr"></div>
            <div class="r"><span class="lb"><span class="swatch swatch-base"></span>未加仓资产</span><b>{{ formatYuan(activePoint.basePt.value) }}</b></div>
            <div class="r"><span class="lb">加仓多出</span><b style="color:#0d9488">+{{ formatYuan(activePoint.diffVsBase) }}</b></div>
          </template>
        </div>
      </div>

      <div class="legend">
        <span><span class="swatch" style="background:var(--series-1)"></span>累计投入本金</span>
        <span><span class="swatch" style="background:var(--series-2);opacity:.38"></span>投资收益</span>
        <span><span class="swatch" style="width:14px;height:2px;border-radius:1px;background:var(--series-2)"></span>预计总资产（本金＋收益）</span>
        <span v-if="geometry?.baseLine"><span class="swatch swatch-base"></span>未加仓原轨迹</span>
        <span><span class="swatch swatch-target"></span>目标本金线</span>
      </div>
    </div>

    <div v-show="view === 'table'" class="goal-table-wrap">
      <table class="goal-table">
        <caption class="visually-hidden">各年度预计资产构成与目标进度明细</caption>
        <thead>
          <tr>
            <th scope="col">日期</th>
            <th scope="col">累计本金</th>
            <th scope="col">投资收益</th>
            <th scope="col">预计总资产</th>
            <th scope="col">可持续月收益</th>
            <th scope="col">目标进度</th>
            <th v-if="hasExtraCapital" scope="col">未加仓资产</th>
            <th v-if="hasExtraCapital" scope="col">加仓多出</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="row in tableRows" :key="row.monthOffset">
            <td>{{ row.label }}<small class="sub"> (第{{ row.yearNum }}年)</small></td>
            <td>{{ formatYuan(row.principal) }}</td>
            <td>{{ row.gain >= 0 ? '+' : '' }}{{ formatYuan(row.gain) }}</td>
            <td><strong>{{ formatYuan(row.value) }}</strong></td>
            <td>{{ formatYuan(row.sustainMonthly) }}</td>
            <td :class="{ 'goal-reached': row.progressPct >= 100 }">{{ row.progressPct.toFixed(1) }}%</td>
            <td v-if="hasExtraCapital">{{ row.baseValue != null ? formatYuan(row.baseValue) : '—' }}</td>
            <td v-if="hasExtraCapital" style="color:#0d9488">{{ row.diffVsBase != null ? `+${formatYuan(row.diffVsBase)}` : '—' }}</td>
          </tr>
        </tbody>
      </table>
    </div>
  </section>
</template>

<style scoped>
.goal-panel { border: 1px solid var(--border); border-radius: 12px; background: var(--surface-1); padding: clamp(14px, 3vw, 22px); margin-bottom: 16px; }
.goal-proj-head { display: flex; justify-content: space-between; align-items: flex-start; flex-wrap: wrap; gap: 10px; }
.goal-proj-head h2 { margin: 0 0 4px; font-size: 18px; }
.goal-proj-sub { margin: 0; }
.goal-proj-tools { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
.num-txt { font-variant-numeric: tabular-nums; font-family: var(--font-mono); }
.tick-target { fill: #d97706; font: 600 11px var(--font-mono); paint-order: stroke fill; stroke: var(--surface-1); stroke-width: 4px; stroke-linejoin: round; }
.endpoint-txt { font-variant-numeric: tabular-nums; font-family: var(--font-mono); paint-order: stroke fill; stroke: var(--surface-1); stroke-width: 4px; stroke-linejoin: round; }
.swatch-base { width: 14px; height: 0; border-top: 2px dashed #0d9488; background: none; border-radius: 0; }
.swatch-target { width: 14px; height: 0; border-top: 2px dashed #d97706; background: none; border-radius: 0; }
.goal-table-wrap { margin-top: 14px; overflow-x: auto; }
.goal-table { width: 100%; border-collapse: collapse; font-size: 13px; }
.goal-table th, .goal-table td { text-align: right; padding: 8px 6px; border-bottom: 1px solid var(--border); font-variant-numeric: tabular-nums; white-space: nowrap; }
.goal-table th:first-child, .goal-table td:first-child { text-align: left; }
.goal-table th { color: var(--text-secondary); font-weight: 500; font-size: 12px; }
.goal-reached { color: #28754f; font-weight: 600; }
</style>
