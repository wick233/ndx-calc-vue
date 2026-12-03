<script setup>
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';

const props = defineProps({
  series: { type: Array, required: true },
  label: { type: String, required: true },
  percent: Boolean,
  currency: { type: String, default: 'USD' },
  axisTitle: { type: String, default: '收盘价' },
  valueDigits: { type: Number, default: 2 },
  monthly: Boolean,
  showPoints: Boolean,
});
const colors = ['#5d83ef', '#d47a36', '#22a184', '#a16bdf', '#c35383'];
const width = ref(320);
const frame = ref(null);
const activeIndex = ref(null);
const pointerY = ref(null);
const height = computed(() => width.value < 480 ? 245 : 320);
const dates = computed(() => [...new Set(props.series.flatMap(line => line.points.map(point => point.time)))].sort((a, b) => a - b));
const plot = computed(() => {
  const values = props.series.flatMap(line => line.points.map(point => point.value));
  if (props.percent) values.push(0);
  const min = Math.min(...values);
  const max = Math.max(...values);
  const padding = (max - min || Math.max(Math.abs(max) * 0.02, 0.01)) * 0.08;
  const rawStep = (max - min + 2 * padding) / 4;
  const magnitude = 10 ** Math.floor(Math.log10(rawStep));
  const step = ([1, 2, 2.5, 5, 10].find(factor => factor >= rawStep / magnitude) ?? 10) * magnitude;
  const bottom = Math.floor((min - padding) / step);
  const top = Math.ceil((max + padding) / step);
  const digits = Math.max(0, -Math.floor(Math.log10(step)) + (Math.abs(step / magnitude - 2.5) < 1e-8 ? 1 : 0));
  const ticks = Array.from({ length: top - bottom + 1 }, (_, i) => (bottom + i) * step);
  const tickText = value => `${value.toLocaleString('en-US', { maximumFractionDigits: Math.min(digits, 10) })}${props.percent ? '%' : ''}`;
  const left = Math.max(48, Math.max(...ticks.map(value => tickText(value).length)) * 7 + 12);
  const right = Math.max(left + 1, width.value - 12);
  const base = height.value - 29;
  const first = dates.value[0];
  const span = dates.value.at(-1) - first;
  const x = time => span ? left + (time - first) / span * (right - left) : (left + right) / 2;
  const y = value => base - (value / step - bottom) / (top - bottom) * (base - 24);
  const intervals = Math.min(dates.value.length - 1, Math.max(2, Math.floor((right - left) / 78)), 8);
  const dateTicks = intervals > 0 ? [...new Set(Array.from({ length: intervals + 1 }, (_, i) => {
    const target = first + span * i / intervals;
    return dates.value.reduce((best, time) => Math.abs(time - target) < Math.abs(best - target) ? time : best);
  }))] : [first];
  return { left, right, base, ticks, tickText, dateTicks, x, y, long: span >= 365 * 86400000 };
});
const snapshot = computed(() => {
  if (activeIndex.value == null) return null;
  const time = dates.value[activeIndex.value];
  if (time == null) return null;
  return { time, points: props.series.flatMap((line, i) => {
    const point = line.points.find(item => item.time === time);
    return point ? [{ ...point, name: line.name, color: colors[i] }] : [];
  }) };
});
const fullDate = time => new Date(time).toISOString().slice(0, props.monthly ? 7 : 10);
const shortDate = time => props.monthly || plot.value.long ? fullDate(time).slice(0, 7) : fullDate(time).slice(5);
const valueText = value => `${value.toFixed(props.valueDigits)}${props.percent ? '%' : ` ${props.currency}`}`;
const activeLabels = computed(() => {
  if (!snapshot.value) return null;
  const { x, y, left } = plot.value;
  const { time, points } = snapshot.value;
  const guideY = pointerY.value ?? y(points[0].value);
  const point = points.reduce((best, item) =>
    Math.abs(y(item.value) - guideY) < Math.abs(y(best.value) - guideY) ? item : best);
  const date = fullDate(time);
  const value = `${point.value.toFixed(props.valueDigits)}${props.percent ? '%' : ''}`;
  const dateWidth = date.length * 8 + 12;
  const valueWidth = value.length * 8 + 12;
  return {
    date, value, dateWidth, valueWidth,
    dateX: Math.max(0, Math.min(x(time) - dateWidth / 2, width.value - dateWidth)),
    valueX: Math.max(0, left - valueWidth),
    y: y(point.value),
  };
});

function track(event) {
  const bounds = event.currentTarget.getBoundingClientRect();
  const localX = (event.clientX - bounds.left) * width.value / bounds.width;
  pointerY.value = (event.clientY - bounds.top) * height.value / bounds.height;
  activeIndex.value = dates.value.reduce((best, time, index, list) =>
    Math.abs(plot.value.x(time) - localX) < Math.abs(plot.value.x(list[best]) - localX) ? index : best, 0);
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
  activeIndex.value = Math.min(dates.value.length - 1, Math.max(0, index));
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
watch(() => props.series, clearSelection);
</script>

<template>
  <figure ref="frame" class="price-chart">
    <div class="chart-readout">
      <span v-if="snapshot">{{ fullDate(snapshot.time) }}<template v-for="point in snapshot.points" :key="point.name"> · <i v-if="series.length > 1" class="chart-dot" :style="{ backgroundColor: point.color }" aria-hidden="true"></i>{{ point.name }} {{ valueText(point.value) }}</template></span>
      <span v-else>{{ fullDate(dates[0]) }}<template v-if="dates.length > 1"> 至 {{ fullDate(dates.at(-1)) }}</template></span>
    </div>
    <svg :viewBox="`0 0 ${width} ${height}`" role="img" :aria-label="label" tabindex="0"
      @pointermove="track" @pointerdown="track" @pointerleave="onPointerLeave"
      @focus="activeIndex ??= 0" @blur="clearSelection"
      @keydown.left.prevent="move(-1)" @keydown.right.prevent="move(1)"
      @keydown.home.prevent="selectByKey(0)" @keydown.end.prevent="selectByKey(dates.length - 1)">
      <text :x="plot.left" y="14">{{ percent ? '区间涨跌幅 (%)' : `${axisTitle} (${currency})` }}</text>
      <g v-for="value in plot.ticks" :key="value">
        <line :x1="plot.left" :x2="plot.right" :y1="plot.y(value)" :y2="plot.y(value)" :class="{ axis: percent && value === 0 }" />
        <text class="chart-y-tick" :x="plot.left - 8" :y="plot.y(value)" dy=".35em" text-anchor="end">{{ plot.tickText(value) }}</text>
      </g>
      <path class="axis" :d="`M ${plot.left} 24 V ${plot.base} H ${plot.right}`" />
      <g v-for="(time, i) in plot.dateTicks" :key="time">
        <line :x1="plot.x(time)" :x2="plot.x(time)" :y1="plot.base" :y2="plot.base + 5" />
        <text class="chart-x-tick" :x="plot.x(time)" :y="plot.base + 20" :text-anchor="plot.dateTicks.length === 1 ? 'middle' : i === 0 ? 'start' : i === plot.dateTicks.length - 1 ? 'end' : 'middle'">{{ shortDate(time) }}</text>
      </g>
      <g v-for="(line, i) in series" :key="line.name">
        <polyline :stroke="colors[i]" :points="line.points.map(point => `${plot.x(point.time)},${plot.y(point.value)}`).join(' ')" />
        <template v-if="showPoints || line.points.length === 1">
          <circle v-for="point in line.points" :key="point.time" class="chart-point" :cx="plot.x(point.time)" :cy="plot.y(point.value)" r="3" :fill="colors[i]" />
        </template>
      </g>
      <g v-if="snapshot && activeLabels" pointer-events="none" aria-hidden="true">
        <line class="crosshair" :x1="plot.x(snapshot.time)" :x2="plot.x(snapshot.time)" y1="24" :y2="plot.base" />
        <line class="crosshair" :x1="plot.left" :x2="plot.right" :y1="activeLabels.y" :y2="activeLabels.y" />
        <circle v-for="point in snapshot.points" :key="point.name" :cx="plot.x(point.time)" :cy="plot.y(point.value)" r="4" :fill="point.color" />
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
    <figcaption v-if="percent || series.length > 1" class="chart-legend">
      <span v-for="(line, i) in series" :key="line.name"><i class="chart-dot" :style="{ backgroundColor: colors[i] }" aria-hidden="true"></i>{{ line.name }} {{ valueText(line.points.at(-1).value) }}</span>
    </figcaption>
  </figure>
</template>

<style scoped>
.price-chart { min-width: 0; margin: 0; }
.chart-readout, .chart-legend { color: var(--text-secondary); font: 12px/1.5 var(--font-mono); }
.chart-readout { min-height: 1.5em; }
svg { display: block; width: 100%; height: auto; touch-action: pan-y; }
text { fill: var(--text-secondary); font: 11px var(--font-mono); }
line { stroke: var(--border); }
.axis, .crosshair { stroke: var(--text-secondary); fill: none; }
.crosshair { stroke-dasharray: 4 3; }
.chart-axis-badge rect { fill: var(--text-primary); }
.chart-axis-badge text { fill: var(--surface-1); font-weight: 600; }
polyline { fill: none; stroke-width: 2; stroke-linejoin: round; }
.chart-legend { display: flex; flex-wrap: wrap; gap: 4px 14px; margin-top: 6px; }
.chart-dot { display: inline-block; width: .65em; height: .65em; margin-inline-end: .4em; border-radius: 50%; vertical-align: -0.05em; }
</style>
