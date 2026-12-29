<script setup>
import MetricHelp from './MetricHelp.vue';
import { quoteObservation } from '../data/market-service.js';
import QuoteChart from './QuoteChart.vue';

defineProps({ quotes: { type: Object, required: true }, portfolioDashboard: { type: Object, required: true } });
const amountFormat = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 2 });
</script>

<template>
  <div class="plans-overview">
    <div>
      <small>估算总市值（折人民币）<MetricHelp metric="estimated" /></small>
      <strong>¥{{ amountFormat.format(portfolioDashboard.totalMarketValueCny) }}</strong>
      <span class="sub">
        <template v-if="portfolioDashboard.byCurrency.CNY.value > 0">¥{{ amountFormat.format(portfolioDashboard.byCurrency.CNY.value) }}</template>
        <template v-if="portfolioDashboard.byCurrency.CNY.value > 0 && portfolioDashboard.byCurrency.USD.value > 0"> + </template>
        <template v-if="portfolioDashboard.byCurrency.USD.value > 0">${{ amountFormat.format(portfolioDashboard.byCurrency.USD.value) }}</template>
      </span>
    </div>
    <div>
      <small>累计总盈亏（含已落袋）<MetricHelp metric="pnl" /></small>
      <strong :class="portfolioDashboard.totalPnlCny >= 0 ? 'pnl-up' : 'pnl-down'">
        {{ portfolioDashboard.totalPnlCny >= 0 ? '+' : '' }}¥{{ amountFormat.format(portfolioDashboard.totalPnlCny) }}
        <template v-if="portfolioDashboard.totalReturnPct != null">
          (浮动收益率<MetricHelp metric="holding" /> {{ portfolioDashboard.totalReturnPct >= 0 ? '+' : '' }}{{ portfolioDashboard.totalReturnPct.toFixed(2) }}%)
        </template>
      </strong>
      <span v-if="portfolioDashboard.totalRealizedCny !== 0" class="sub">
        其中已落袋 {{ portfolioDashboard.totalRealizedCny >= 0 ? '+' : '' }}¥{{ amountFormat.format(portfolioDashboard.totalRealizedCny) }}
      </span>
    </div>
    <div v-if="portfolioDashboard.dailyPnlCny != null">
      <small>各标的最近单日盈亏（日期可能不同）<MetricHelp metric="day" /></small>
      <strong :class="portfolioDashboard.dailyPnlCny >= 0 ? 'pnl-up' : 'pnl-down'">
        {{ portfolioDashboard.dailyPnlCny >= 0 ? '+' : '' }}¥{{ amountFormat.format(portfolioDashboard.dailyPnlCny) }}
      </strong>
    </div>
    <div v-if="portfolioDashboard.xirrPct != null || portfolioDashboard.xirrStatus === 'too_short' || portfolioDashboard.xirrStatus === 'incomplete'">
      <small>实盘年化收益率（XIRR）<MetricHelp metric="xirr" /></small>
      <template v-if="portfolioDashboard.xirrPct != null">
        <strong :class="portfolioDashboard.xirrPct >= 0 ? 'pnl-up' : 'pnl-down'">
          {{ portfolioDashboard.xirrPct >= 0 ? '+' : '' }}{{ portfolioDashboard.xirrPct.toFixed(2) }}%
        </strong>
        <span v-if="portfolioDashboard.xirrShortSpan" class="sub">
          已持仓 {{ portfolioDashboard.xirrSpanDays }} 天<template v-if="portfolioDashboard.xirrWeightedDays != null">（资金均持约 {{ portfolioDashboard.xirrWeightedDays }} 天）</template>· 短期年化仅供参考
        </span>
        <span v-else-if="portfolioDashboard.xirrSpanDays != null" class="sub">
          已持仓 {{ portfolioDashboard.xirrSpanDays }} 天
        </span>
      </template>
      <template v-else-if="portfolioDashboard.xirrStatus === 'too_short'">
        <strong class="plans-muted">持仓满 30 天后展示</strong>
        <span class="sub">
          当前仅持仓 {{ portfolioDashboard.xirrSpanDays }} 天<template v-if="portfolioDashboard.xirrWeightedDays != null">（均持约 {{ portfolioDashboard.xirrWeightedDays }} 天）</template>，短期年化易放大失真
        </span>
      </template>
      <template v-else-if="portfolioDashboard.xirrStatus === 'incomplete'">
        <strong class="plans-muted">需加载全部记录</strong>
        <span class="sub">历史打卡未全部加载，暂不估算年化</span>
      </template>
    </div>
  </div>

  <div v-if="portfolioDashboard.holdings.length" class="plans-holdings">
    <div v-for="item in portfolioDashboard.holdings" :key="`${item.planId}:${item.symbol}`" class="plans-holding-row">
      <div class="plans-holding-head">
        <span><strong>{{ item.symbol }}</strong> <span class="sub">占比 {{ item.weightPct.toFixed(1) }}%</span></span>
        <span class="plans-ledger-line">
          <template v-if="item.marketValue != null">
            {{ amountFormat.format(item.marketValue) }} {{ item.currency }}
          </template>
          <strong v-if="item.unrealized != null" :class="item.unrealized >= 0 ? 'pnl-up' : 'pnl-down'">
            · {{ item.unrealized >= 0 ? '+' : '' }}{{ amountFormat.format(item.unrealized) }}
            <template v-if="item.returnPct != null">({{ item.returnPct >= 0 ? '+' : '' }}{{ item.returnPct.toFixed(2) }}%)<MetricHelp metric="holding" /></template>
          </strong>
          <span v-if="item.realized !== 0" class="sub">
            · 已落袋 {{ item.realized >= 0 ? '+' : '' }}{{ amountFormat.format(item.realized) }}
          </span>
        </span>
      </div>
      <div v-if="item.shares > 0" class="sub">{{ quoteObservation(quotes[item.symbol]) }}</div>
      <div class="plans-bar-track" aria-hidden="true">
        <div class="plans-bar-fill" :style="{ width: `${Math.min(100, Math.max(2, item.weightPct))}%` }"></div>
      </div>
    </div>
  </div>

  <div v-if="portfolioDashboard.equitySeries.length" class="plans-equity-chart">
    <QuoteChart :series="portfolioDashboard.equitySeries" label="实盘累计净投入与估算总市值走势" axis-title="账户金额" currency="CNY" />
  </div>
</template>

<style scoped src="./plan-performance.css"></style>
<style scoped>
.plans-holdings { display: grid; gap: 10px; margin-top: 14px; padding-top: 12px; border-top: 1px solid var(--border); }
.plans-holding-head { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: baseline; gap: 6px; font-size: 13px; margin-bottom: 4px; }
.plans-bar-track { height: 6px; border-radius: 999px; background: var(--gridline); overflow: hidden; }
.plans-bar-fill { height: 100%; border-radius: 999px; background: var(--series-1); }
.plans-equity-chart { margin-top: 14px; padding-top: 12px; border-top: 1px solid var(--border); }
</style>
