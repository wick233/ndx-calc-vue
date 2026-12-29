<script setup>
import { computed } from 'vue';
import { stressScenarios } from '../core/goal-risk.js';
const props = defineProps({ summary: { type: Object, required: true } });
const scenarios = computed(() => stressScenarios(props.summary));
const money = n => `¥${Math.round(n).toLocaleString('zh-CN')}`;
</script>
<template>
  <section id="goal-risk" class="goal-panel" aria-labelledby="risk-title">
    <h2 id="risk-title">退休压力测试</h2>
    <p class="sub">以下金额均按今日购买力（扣除通胀）。按 {{ summary.goal.targetYears }} 年后退休、此后每月末提取 {{ money(summary.goal.targetMonthlyIncome) }} 测算。各情景单独改变一项假设，不改动计划。</p>
    <div class="cases">
      <article v-for="item in scenarios" :key="item.label">
        <b>{{ item.label }}</b>
        <div>退休前实际净年化 {{ item.ratePct.toFixed(2) }}% · {{ item.firstMonth == null ? '50 年内未达标' : item.firstMonth === 0 ? '已达标' : `第 ${item.firstMonth} 月首次达标` }}</div>
        <div>退休前资产 <strong>{{ money(item.assets) }}</strong></div>
        <div>按期达标需月投 {{ money(Math.ceil(item.required)) }}</div>
        <div>{{ item.shortfallMonth == null ? '可覆盖 30 年提取' : `退休后第 ${item.shortfallMonth} 月提取不足` }}</div>
      </article>
    </div>
    <p class="sub">首次达标假设继续月末定投；停投情景的所需月投从第 7 个月开始。提取测试按原月投，退休时停止投入，退休冲击发生在上列资产结算后。连续亏损情景按实际净年化 −10% 折算月回报，第 25 个月起恢复当前假设。其余情景除一次性冲击外按各自固定回报计算，不代表成功概率。</p>
    <details><summary>如何理解提取率和净年化？</summary>
      <p>提取率（SWR）是首年计划支出占退休资产的比例。目标本金 = 月支出 × 12 ÷ 提取率。提取可能需要卖出本金，并非固定分红。退休初期下跌时，为支付相同开支需要卖出更多份额。</p>
      <p>实际净年化 =（1 + 预期年化 − 年费率）÷（1 + 通胀率）− 1。按等效月利率复利，月投和开支维持固定购买力；未单独计税。负回报时首次达标不代表退休时仍达标。</p>
    </details>
  </section>
</template>
<style scoped>
.cases { display:grid; grid-template-columns:repeat(auto-fit,minmax(min(100%,290px),1fr)); gap:10px; }
article { border:1px solid var(--border); border-radius:10px; padding:12px; font-size:13px; line-height:1.8; font-variant-numeric:tabular-nums; overflow-wrap:anywhere; }
article:first-child { border-color:var(--series-2); }
b { font-size:15px; }
details { font-size:14px; line-height:1.7; }
summary { cursor:pointer; }
</style>