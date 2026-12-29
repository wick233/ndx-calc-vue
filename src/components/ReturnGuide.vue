<script setup>
defineProps({ view: { type: String, required: true } });
</script>
<template>
  <details class="return-guide"><summary>这些收益数字怎么算？</summary>
    <p v-if="view === 'frequency'">账户资产 = 持仓市值 + 尚未买入的现金；盈亏 = 账户资产 − 累计投入。盈亏除以累计投入是整个区间的收益率，不是年化收益率。这里按美元收盘价模拟，不含税费、分红、汇兑及现金利息。</p>
    <p v-else-if="view === 'plans'">浮动盈亏是持仓市值与剩余持仓成本之差；已实现盈亏来自卖出记录。实盘年化（XIRR）按每笔投入、回收的日期和期末估值计算，资金进场早晚会影响结果。折人民币使用页面标明的参考汇率。</p>
    <p v-else>区间涨跌反映标的价格从起点到终点的变化，并不等于分批买入者的收益。最大回撤是区间内相对先前高点的最大跌幅；即使期末上涨，期间也可能出现明显回撤。</p>
    <p>时间加权收益率（TWR）把外部资金进出前后的子区间收益连乘，回答的是策略表现。它与资金加权的 XIRR 不能混用；缺少现金流时点的估值时，不应把简单收益率当成 TWR。</p>
  </details>
</template>
<style scoped>.return-guide{font-size:.87rem;margin:.65rem 0;color:inherit}.return-guide summary{cursor:pointer}.return-guide p{margin:.5rem 0;line-height:1.65}</style>
