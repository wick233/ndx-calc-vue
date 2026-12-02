<script setup>
import { computed } from 'vue';
import QuoteChart from './QuoteChart.vue';

const props = defineProps({
  points: { type: Array, required: true },
  symbol: { type: String, required: true },
  axisTitle: { type: String, required: true },
  currency: { type: String, required: true },
  monthly: Boolean,
});
const series = computed(() => [{
  name: props.symbol,
  points: props.points.map(({ date, value }) => ({
    time: Date.parse(props.monthly ? `${date}-01` : date),
    value,
  })),
}]);
</script>

<template>
  <QuoteChart :series="series" :label="`${symbol} ${axisTitle}（${currency}）`" :axis-title="axisTitle"
    :currency="currency" :monthly="monthly" :value-digits="monthly ? 2 : 4" :show-points="!monthly" />
</template>
