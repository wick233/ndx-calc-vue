<script setup>
import FundDisclosure from './FundDisclosure.vue';
import { quoteObservation } from '../data/market-service.js';
import {
  amountFormat, priceFormat, sharesFormat, fundsByCode, legAllocatedAmount,
  planDisplayTitle, nextReminder, frequencyLabel,
} from './planDisplay.js';

defineProps({
  plan: Object, index: Number, stats: Object, valuation: Object, quote: Object, pending: Boolean,
});
defineEmits(['checkin', 'edit', 'toggle', 'delete', 'calculate']);
</script>

<template>
  <article :aria-label="planDisplayTitle(plan)">
    <div class="plans-card-head">
      <div class="plans-row">
        <h3 :id="`plan-title-${index}`">{{ plan.portfolio ? '组合定投' : plan.symbol }}</h3>
        <span v-if="plan.portfolio" class="sub plans-ratio-tag">
          {{ plan.portfolio.legs.map(l => `${l.weightPct}%`).join(' / ') }}<template v-if="plan.portfolio.cashPct > 0"> / 现金 {{ plan.portfolio.cashPct }}%</template>
        </span>
      </div>
      <div class="plans-row">
        <span v-if="plan.portfolio" class="plans-badge">组合</span>
        <span class="plans-badge">{{ plan.active ? '已启用' : '已暂停' }}</span>
        <span v-if="plan.dipThreshold" class="plans-badge">回撤≥{{ plan.dipThreshold }}% 提示×{{ plan.dipMultiplier || 2 }}</span>
      </div>
    </div>
    <p class="plans-card-meta">
      <strong>{{ amountFormat.format(plan.amount) }} {{ plan.currency }}</strong>
      <span> · {{ frequencyLabel(plan) }} {{ plan.time }}</span>
      <span class="sub"> · 下次提醒：<span>{{ nextReminder(plan.nextAt) }}</span></span>
    </p>
    <p v-if="!plan.portfolio && fundsByCode.has(plan.symbol)" class="sub">{{ fundsByCode.get(plan.symbol).name }}</p>
    <ul v-if="plan.portfolio?.legs?.length" class="plans-portfolio-legs">
      <li v-for="leg in plan.portfolio.legs" :key="leg.symbol" class="plans-portfolio-leg">
        <div class="plans-leg-name">
          <strong>{{ leg.symbol }}</strong>
          <span v-if="leg.label" class="sub">{{ leg.label }}</span>
        </div>
        <div class="plans-leg-right">
          <span class="plans-leg-pct">{{ leg.weightPct }}%</span>
          <strong class="plans-leg-amt">{{ plan.currency }} {{ amountFormat.format(legAllocatedAmount(plan.amount, leg.weightPct)) }}</strong>
          <span v-if="stats?.bySymbol?.[leg.symbol]?.totalShares > 0" class="sub plans-leg-pos">
            均价 {{ priceFormat.format(stats.bySymbol[leg.symbol].avgCost) }} · {{ sharesFormat.format(stats.bySymbol[leg.symbol].totalShares) }} 份
          </span>
        </div>
      </li>
      <li v-if="plan.portfolio.cashPct > 0" class="plans-portfolio-leg plans-leg-cash">
        <span class="sub">现金留存</span>
        <div class="plans-leg-right">
          <span class="plans-leg-pct">{{ plan.portfolio.cashPct }}%</span>
          <span class="plans-leg-amt sub">{{ plan.currency }} {{ amountFormat.format(legAllocatedAmount(plan.amount, plan.portfolio.cashPct)) }}</span>
        </div>
      </li>
    </ul>
    <p v-if="stats" class="sub">
      已打卡 {{ stats.count }} 次 · 累计实投 {{ amountFormat.format(stats.total) }} {{ plan.currency }}
      <template v-if="stats.totalSold > 0">
        · 累计卖出 {{ amountFormat.format(stats.totalSold) }} {{ plan.currency }}
      </template>
    </p>
    <p v-if="stats?.totalShares > 0 || stats?.realizedPnl" class="sub plans-ledger-line">
      <template v-if="!plan.portfolio && stats?.totalShares > 0">
        持仓均价 {{ priceFormat.format(stats.avgCost) }} {{ plan.currency }}
        · 累计 {{ sharesFormat.format(stats.totalShares) }} 份
        · {{ quoteObservation(quote) }}
        <template v-if="valuation">
          · 估算市值 {{ amountFormat.format(valuation.value) }} {{ plan.currency }}
          · 浮盈亏
          <strong :class="valuation.pnl >= 0 ? 'pnl-up' : 'pnl-down'">
            {{ valuation.pnl >= 0 ? '+' : '' }}{{ amountFormat.format(valuation.pnl) }}
            ({{ valuation.pct >= 0 ? '+' : '' }}{{ valuation.pct.toFixed(2) }}%)
          </strong>
        </template>
      </template>
      <template v-else-if="plan.portfolio && valuation">
        组合估算市值 {{ amountFormat.format(valuation.value) }} {{ plan.currency }}
        · 浮盈亏
        <strong :class="valuation.pnl >= 0 ? 'pnl-up' : 'pnl-down'">
          {{ valuation.pnl >= 0 ? '+' : '' }}{{ amountFormat.format(valuation.pnl) }}
          ({{ valuation.pct >= 0 ? '+' : '' }}{{ valuation.pct.toFixed(2) }}%)
        </strong>
      </template>
      <template v-if="stats?.realizedPnl">
        <template v-if="stats?.totalShares > 0"> · </template>
        已落袋盈亏
        <strong :class="stats.realizedPnl >= 0 ? 'pnl-up' : 'pnl-down'">
          {{ stats.realizedPnl >= 0 ? '+' : '' }}{{ amountFormat.format(stats.realizedPnl) }} {{ plan.currency }}
        </strong>
      </template>
    </p>
    <FundDisclosure v-if="!plan.portfolio && fundsByCode.has(plan.symbol)" :key="plan.symbol" :fund="fundsByCode.get(plan.symbol)" />
    <div class="plans-row plans-card-actions">
      <button type="button" class="btn" :disabled="pending" @click="$emit('checkin', plan)">已买入打卡</button>
      <button type="button" class="btn" :disabled="pending" @click="$emit('edit', plan)">编辑</button>
      <a class="btn" href="/" @click="$emit('calculate', plan)">测算收益</a>
      <button type="button" class="btn" :disabled="pending" @click="$emit('toggle', plan)">{{ plan.active ? '暂停' : '恢复' }}</button>
      <button type="button" class="btn" :disabled="pending" @click="$emit('delete', plan)">删除</button>
    </div>
    <slot />
  </article>
</template>

<style scoped src="./plan-performance.css"></style>
<style scoped>
.plans-card-head {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  align-items: center;
  gap: 8px;
  margin-bottom: 6px;
}
.plans-ratio-tag { font: 500 12px var(--font-mono); }
.plans-card-meta { margin: 4px 0 8px !important; font-size: 14px; }
.plans-card-meta strong { font-family: var(--font-mono); }
.plans-card-actions { margin-top: 10px; }
.plans-portfolio-legs {
  margin: 8px 0 10px;
  padding: 8px 12px;
  list-style: none;
  border: 1px solid var(--border);
  border-radius: 10px;
  background: var(--field);
  display: grid;
  gap: 6px;
  font-size: 13px;
}
.plans-portfolio-leg {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  justify-content: space-between;
  gap: 6px 12px;
  padding-bottom: 6px;
  border-bottom: 1px solid var(--border);
}
.plans-portfolio-leg:last-child { padding-bottom: 0; border-bottom: 0; }
.plans-leg-name { display: inline-flex; flex-wrap: wrap; align-items: baseline; gap: 6px; }
.plans-leg-right { display: inline-flex; flex-wrap: wrap; align-items: baseline; gap: 8px; margin-left: auto; }
.plans-leg-pct {
  font: 500 12px var(--font-mono);
  color: var(--text-secondary);
  min-width: 38px;
  text-align: right;
}
.plans-leg-amt { font: 600 13px var(--font-mono); white-space: nowrap; }
.plans-leg-pos { font-size: 12px; }
</style>
