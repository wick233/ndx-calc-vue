<script setup>
import { computed } from 'vue';

const props = defineProps({ points: { type: Array, required: true }, label: { type: String, required: true }, digits: { type: Number, required: true } });
const valueText = value => value.toFixed(props.digits);
const plot = computed(() => {
  const values = props.points.map(point => point.value);
  const low = Math.min(...values);
  const high = Math.max(...values);
  const pad = (high - low || high * 0.1) * 0.08;
  const bottom = Math.max(0, low - pad);
  const top = high + pad;
  const coords = values.map((value, i) => [80 + 654 * (values.length === 1 ? 0.5 : i / (values.length - 1)), 20 + 195 * (top - value) / (top - bottom)]);
  return { coords, ticks: Array.from({ length: 4 }, (_, i) => ({ y: 20 + 65 * i, value: top - (top - bottom) * i / 3 })) };
});
</script>

<template>
  <svg viewBox="0 0 750 240" role="img" :aria-label="label">
    <g v-for="tick in plot.ticks" :key="tick.y">
      <line x1="80" x2="734" :y1="tick.y" :y2="tick.y" />
      <text x="70" :y="tick.y + 5" text-anchor="end">{{ valueText(tick.value) }}</text>
    </g>
    <polyline :points="plot.coords.map(point => point.join(',')).join(' ')" fill="none" stroke-width="2" vector-effect="non-scaling-stroke" />
    <circle v-for="([x, y], index) in plot.coords.length <= 12 ? plot.coords : []" :key="index" :cx="x" :cy="y" r="4">
      <title>{{ points[index].date }} · {{ valueText(points[index].value) }}</title>
    </circle>
  </svg>
</template>

<style scoped>
svg { display: block; width: 100%; height: auto; }
line { stroke: var(--border); }
text { fill: var(--text-secondary); font: 18px var(--font-mono); }
polyline { stroke: var(--chart-line, #5979db); }
circle { fill: var(--chart-line, #5979db); }
</style>
