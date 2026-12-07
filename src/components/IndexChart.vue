<script setup>
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { computeMovingAverage } from '../core/index-chart.js';

const props = defineProps({
  bars: { type: Array, required: true },
  label: { type: String, required: true },
  chartStyle: { type: String, default: 'candle' }, // 'candle' | 'line'
  maPeriods: { type: Array, default: () => [] },
  monthly: Boolean,
});

const MA_COLORS = {
  20: '#d47a36',
  50: '#a16bdf',
  200: '#22a184',
};

const width = ref(320);
const frame = ref(null);
const activeIndex = ref(null);
const pointerY = ref(null);
const height = computed(() => width.value < 480 ? 270 : 360);

const maSeries = computed(() => props.maPeriods
  .map(period => ({
    period,
    color: MA_COLORS[period] || '#898781',
    points: computeMovingAverage(props.bars, period),
  }))
  .filter(series => series.points.length > 0));

const maLookup = computed(() => maSeries.value.map(series => ({
  period: series.period,
  color: series.color,
  byTime: new Map(series.points.map(point => [point.time, point.value])),
})));

const plot = computed(() => {
  const values = props.bars.flatMap(bar => props.chartStyle === 'candle' ? [bar.low, bar.high] : [bar.close]);
  for (const series of maSeries.value) {
    for (const point of series.points) values.push(point.value);
  }
  const min = Math.min(...values);
  const max = Math.max(...values);
  const padding = (max - min || Math.max(Math.abs(max) * 0.02, 1)) * 0.08;
  const rawStep = (max - min + 2 * padding) / 4;
  const magnitude = 10 ** Math.floor(Math.log10(rawStep));
  const step = ([1, 2, 2.5, 5, 10].find(factor => factor >= rawStep / magnitude) ?? 10) * magnitude;
  const bottom = Math.floor((min - padding) / step);
  const top = Math.ceil((max + padding) / step);
  const digits = Math.max(0, -Math.floor(Math.log10(step)) + (Math.abs(step / magnitude - 2.5) < 1e-8 ? 1 : 0));
  const ticks = Array.from({ length: top - bottom + 1 }, (_, i) => (bottom + i) * step);
  const tickText = value => value.toLocaleString('en-US', { maximumFractionDigits: Math.min(digits, 6) });
  const left = Math.max(54, Math.max(...ticks.map(value => tickText(value).length)) * 7 + 14);
  const right = Math.max(left + 1, width.value - 12);
  const base = height.value - 29;
  const times = props.bars.map(bar => bar.time);
  const first = times[0];
  const span = times.at(-1) - first;
  const xPad = props.bars.length > 1 ? Math.min(12, Math.max(2, (right - left) / (props.bars.length * 2))) : 0;
  const xStart = left + xPad;
  const xEnd = Math.max(xStart + 1, right - xPad);
  const x = time => span ? xStart + (time - first) / span * (xEnd - xStart) : (left + right) / 2;
  const y = value => base - (value / step - bottom) / (top - bottom) * (base - 24);
  const candleWidth = Math.max(1.5, Math.min(10, (xEnd - xStart) / Math.max(props.bars.length, 1) * 0.64));
  const intervals = Math.min(times.length - 1, Math.max(2, Math.floor((right - left) / 78)), 8);
  const dateTicks = intervals > 0 ? [...new Set(Array.from({ length: intervals + 1 }, (_, i) => {
    const target = first + span * i / intervals;
    return times.reduce((best, time) => Math.abs(time - target) < Math.abs(best - target) ? time : best);
  }))] : [first];
  return { left, right, base, ticks, tickText, dateTicks, x, y, candleWidth, long: span >= 365 * 86400000 };
});

const fullDate = bar => props.monthly || bar.monthly ? bar.date.slice(0, 7) : bar.date;
const shortDate = time => {
  const iso = new Date(time).toISOString().slice(0, 10);
  return props.monthly || plot.value.long ? iso.slice(0, 7) : iso.slice(5);
};

const snapshot = computed(() => {
  if (activeIndex.value == null) return null;
  const bar = props.bars[activeIndex.value];
  if (!bar) return null;
  const prev = activeIndex.value > 0 ? props.bars[activeIndex.value - 1] : null;
  const chgPct = prev && prev.close > 0 ? (bar.close / prev.close - 1) * 100 : null;
  const maValues = maLookup.value
    .map(item => ({ period: item.period, color: item.color, value: item.byTime.get(bar.time) }))
    .filter(item => Number.isFinite(item.value));
  return { bar, chgPct, maValues };
});

const activeLabels = computed(() => {
  if (!snapshot.value) return null;
  const { x, y, left } = plot.value;
  const { bar } = snapshot.value;
  const date = fullDate(bar);
  const value = bar.close.toFixed(2);
  const dateWidth = date.length * 8 + 12;
  const valueWidth = value.length * 8 + 12;
  return {
    date,
    value,
    dateWidth,
    valueWidth,
    dateX: Math.max(0, Math.min(x(bar.time) - dateWidth / 2, width.value - dateWidth)),
    valueX: Math.max(0, left - valueWidth),
    y: y(bar.close),
  };
});

const linePoints = computed(() => props.bars.map(bar => `${plot.value.x(bar.time)},${plot.value.y(bar.close)}`).join(' '));
const areaPath = computed(() => {
  if (!props.bars.length) return '';
  const { x, y, base } = plot.value;
  const firstX = x(props.bars[0].time);
  const lastX = x(props.bars.at(-1).time);
  const segments = props.bars.map(bar => `${x(bar.time)},${y(bar.close)}`).join(' L ');
  return `M ${firstX},${base} L ${segments} L ${lastX},${base} Z`;
});

function track(event) {
  const bounds = event.currentTarget.getBoundingClientRect();
  const localX = (event.clientX - bounds.left) * width.value / bounds.width;
  pointerY.value = (event.clientY - bounds.top) * height.value / bounds.height;
  activeIndex.value = props.bars.reduce((best, bar, index, list) =>
    Math.abs(plot.value.x(bar.time) - localX) < Math.abs(plot.value.x(list[best].time) - localX) ? index : best, 0);
}
function onPointerLeave(event) {
  if (event.pointerType !== 'touch') clearSelection();
}
function clearSelection() {
  activeIndex.value = null;
  pointerY.value = null;
}
function selectByKey(index) {
  pointerY.value = null;
  activeIndex.value = Math.min(props.bars.length - 1, Math.max(0, index));
}
function move(step) {
  selectByKey((activeIndex.value ?? 0) + step);
}

let observer;
onMounted(() => {
  width.value = frame.value.clientWidth || 320;
  observer = new ResizeObserver(([entry]) => { width.value = Math.max(1, entry.contentRect.width); });
  observer.observe(frame.value);
});
onBeforeUnmount(() => observer?.disconnect());
watch(() => props.bars, clearSelection);
</script>

<template>
  <figure ref="frame" class="index-chart">
    <div class="chart-readout">
      <template v-if="snapshot">
        <span>{{ fullDate(snapshot.bar) }}</span>
        <template v-if="chartStyle === 'candle' && !snapshot.bar.monthly">
          <span> · 开 {{ snapshot.bar.open.toFixed(2) }}</span>
          <span> 高 {{ snapshot.bar.high.toFixed(2) }}</span>
          <span> 低 {{ snapshot.bar.low.toFixed(2) }}</span>
          <span> 收 {{ snapshot.bar.close.toFixed(2) }}</span>
        </template>
        <span v-else> · 收 {{ snapshot.bar.close.toFixed(2) }}</span>
        <span v-if="snapshot.chgPct != null" :class="snapshot.chgPct >= 0 ? 'up' : 'down'">
          ({{ snapshot.chgPct >= 0 ? '+' : '' }}{{ snapshot.chgPct.toFixed(2) }}%)
        </span>
        <span v-for="ma in snapshot.maValues" :key="ma.period" class="ma-readout">
          · <i class="chart-dot" :style="{ backgroundColor: ma.color }" aria-hidden="true"></i>MA{{ ma.period }} {{ ma.value.toFixed(2) }}
        </span>
      </template>
      <span v-else-if="bars.length">
        {{ fullDate(bars[0]) }}<template v-if="bars.length > 1"> 至 {{ fullDate(bars.at(-1)) }}</template>
      </span>
    </div>

    <svg :viewBox="`0 0 ${width} ${height}`" role="img" :aria-label="label" tabindex="0"
      @pointermove="track" @pointerdown="track" @pointerleave="onPointerLeave"
      @focus="activeIndex ??= Math.max(0, bars.length - 1)" @blur="clearSelection"
      @keydown.left.prevent="move(-1)" @keydown.right.prevent="move(1)"
      @keydown.home.prevent="selectByKey(0)" @keydown.end.prevent="selectByKey(bars.length - 1)">
      <text :x="plot.left" y="14">指数点位 (USD)</text>
      <g v-for="value in plot.ticks" :key="value">
        <line :x1="plot.left" :x2="plot.right" :y1="plot.y(value)" :y2="plot.y(value)" />
        <text class="chart-y-tick" :x="plot.left - 8" :y="plot.y(value)" dy=".35em" text-anchor="end">{{ plot.tickText(value) }}</text>
      </g>
      <path class="axis" :d="`M ${plot.left} 24 V ${plot.base} H ${plot.right}`" />
      <g v-for="(time, i) in plot.dateTicks" :key="time">
        <line :x1="plot.x(time)" :x2="plot.x(time)" :y1="plot.base" :y2="plot.base + 5" />
        <text class="chart-x-tick" :x="plot.x(time)" :y="plot.base + 20"
          :text-anchor="plot.dateTicks.length === 1 ? 'middle' : i === 0 ? 'start' : i === plot.dateTicks.length - 1 ? 'end' : 'middle'">
          {{ shortDate(time) }}
        </text>
      </g>

      <template v-if="chartStyle === 'candle'">
        <g v-for="bar in bars" :key="bar.time" :class="bar.close >= bar.open ? 'candle-up' : 'candle-down'">
          <line class="candle-wick" :x1="plot.x(bar.time)" :x2="plot.x(bar.time)" :y1="plot.y(bar.high)" :y2="plot.y(bar.low)" />
          <rect class="candle-body"
            :x="plot.x(bar.time) - plot.candleWidth / 2"
            :y="plot.y(Math.max(bar.open, bar.close))"
            :width="plot.candleWidth"
            :height="Math.max(1.5, Math.abs(plot.y(bar.open) - plot.y(bar.close)))" />
        </g>
      </template>
      <template v-else>
        <path class="area-fill" :d="areaPath" />
        <polyline class="price-line" :points="linePoints" />
      </template>

      <polyline v-for="ma in maSeries" :key="ma.period" class="ma-line" :stroke="ma.color"
        :points="ma.points.map(point => `${plot.x(point.time)},${plot.y(point.value)}`).join(' ')" />

      <g v-if="snapshot && activeLabels" pointer-events="none" aria-hidden="true">
        <line class="crosshair" :x1="plot.x(snapshot.bar.time)" :x2="plot.x(snapshot.bar.time)" y1="24" :y2="plot.base" />
        <line class="crosshair" :x1="plot.left" :x2="plot.right" :y1="activeLabels.y" :y2="activeLabels.y" />
        <circle :cx="plot.x(snapshot.bar.time)" :cy="activeLabels.y" r="3.5" class="focus-dot" />
        <g class="chart-x-active chart-axis-badge" :transform="`translate(${activeLabels.dateX} ${plot.base + 6})`">
          <rect :width="activeLabels.dateWidth" height="21" rx="4" />
          <text :x="activeLabels.dateWidth / 2" y="14" text-anchor="middle">{{ activeLabels.date }}</text>
        </g>
        <g class="chart-y-active chart-axis-badge" :transform="`translate(${activeLabels.valueX} ${activeLabels.y - 10})`">
          <rect :width="activeLabels.valueWidth" height="20" rx="4" />
          <text :x="activeLabels.valueWidth / 2" y="14" text-anchor="middle">{{ activeLabels.value }}</text>
        </g>
      </g>
    </svg>

    <figcaption v-if="maSeries.length" class="chart-legend">
      <span v-for="ma in maSeries" :key="ma.period">
        <i class="chart-dot" :style="{ backgroundColor: ma.color }" aria-hidden="true"></i>MA{{ ma.period }} {{ ma.points.at(-1).value.toFixed(2) }}
      </span>
    </figcaption>
  </figure>
</template>

<style scoped>
.index-chart { min-width: 0; margin: 0; }
.chart-readout, .chart-legend { color: var(--text-secondary); font: 12px/1.5 var(--font-mono); }
.chart-readout { min-height: 1.5em; display: flex; flex-wrap: wrap; gap: 0 4px; margin-bottom: 4px; }
.up { color: #28754f; font-weight: 600; }
.down { color: #b64c45; font-weight: 600; }
svg { display: block; width: 100%; height: auto; touch-action: pan-y; }
text { fill: var(--text-secondary); font: 11px var(--font-mono); }
line { stroke: var(--border); }
.axis, .crosshair { stroke: var(--text-secondary); fill: none; }
.crosshair { stroke-dasharray: 4 3; }
.candle-up .candle-wick { stroke: #28754f; stroke-width: 1.2; }
.candle-up .candle-body { fill: #28754f; }
.candle-down .candle-wick { stroke: #b64c45; stroke-width: 1.2; }
.candle-down .candle-body { fill: #b64c45; }
.price-line { fill: none; stroke: #5d83ef; stroke-width: 2; stroke-linejoin: round; }
.area-fill { fill: color-mix(in srgb, #5d83ef 14%, transparent); }
.ma-line { fill: none; stroke-width: 1.5; stroke-linejoin: round; opacity: 0.9; }
.focus-dot { fill: var(--text-primary); }
.chart-axis-badge rect { fill: var(--text-primary); }
.chart-axis-badge text { fill: var(--surface-1); font-weight: 600; }
.chart-legend { display: flex; flex-wrap: wrap; gap: 4px 14px; margin-top: 6px; }
.chart-dot { display: inline-block; width: .65em; height: .65em; margin-inline-end: .4em; border-radius: 50%; vertical-align: -0.05em; }
</style>
