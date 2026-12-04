<script setup>
import { nextTick, ref } from 'vue';

const emit = defineEmits(['show-chart']);
const view = ref('chart');

async function showChart() {
  view.value = 'chart';
  await nextTick();
  emit('show-chart');
}
</script>

<template>
  <!-- 图表 -->
  <div class="card" id="sec-chart" data-section>
    <div class="card-head">
      <h2>资产构成随时间变化</h2>
      <div class="head-tools">
        <div class="seg">
          <button class="btn" id="v_chart" type="button" :aria-pressed="view === 'chart'" @click="showChart">图表</button>
          <button class="btn" id="v_table" type="button" :aria-pressed="view === 'table'" @click="view = 'table'">表格</button>
        </div>
        <button class="btn" id="b_csv" type="button">导出 CSV</button>
      </div>
    </div>
    <div id="chartview" :class="{ hidden: view !== 'chart' }">
      <div class="chart-box" id="cbox">
        <div class="chart-scroll"><svg id="svg" role="img" aria-label="账户市值与累计本金随年份变化"></svg></div>
        <div class="tip" id="tip"></div>
      </div>
      <div class="legend">
        <span><span class="swatch" style="background:var(--series-1)"></span>累计投入本金</span>
        <span><span class="swatch" style="background:var(--series-2)"></span>投资收益</span>
        <span><span class="swatch" style="width:14px;height:2px;border-radius:1px;background:var(--series-2)"></span>账户市值（本金＋收益）</span>
        <span id="leg_plan_a" class="hidden"><span class="swatch" style="width:14px;height:0;border-top:2px dashed var(--scenario-best);background:none"></span>对照方案 A 市值</span>
      </div>
    </div>
    <div id="tableview" :class="{ hidden: view !== 'table' }" style="overflow-x:auto">
      <table>
        <caption class="visually-hidden">各年度资产构成与现金流明细</caption>
        <thead><tr><th scope="col">年份</th><th scope="col">累计本金</th><th scope="col">投资收益</th><th scope="col">账户市值</th><th scope="col">当年投入</th><th scope="col">当年支取</th><th scope="col">年收益（停投）</th></tr></thead>
        <tbody id="tbody"></tbody>
      </table>
    </div>
  </div>
</template>
