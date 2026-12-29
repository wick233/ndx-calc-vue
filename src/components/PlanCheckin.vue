<script setup>
import { quoteObservation } from '../data/market-service.js';
import { amountFormat, priceFormat, sharesFormat, isCnFund, isQuoteFetchable, legAllocatedAmount } from './planDisplay.js';
import { computeExpectedNavDate, todayBeijingYmd } from './planDates.js';

const props = defineProps({ plan: Object, checkin: Object, quotesBySymbol: Object, pending: Boolean });
const {
  checkinPlanId, checkinSide, checkinSymbol, checkinPortfolioAll, checkinAmount, checkinDate,
  checkinPrice, checkinTiming, checkinNote, checkinFetchedQuote, fetchingPrice, isHistoricalCheckin,
  previewShares, setCheckinPortfolioMode, switchCheckinLeg, fillLatestPrice, submitCheckin,
} = props.checkin;
</script>

<template>
  <form class="plans-checkin-form" @submit.prevent="submitCheckin(plan)">
    <div v-if="plan.portfolio?.legs?.length" class="plans-row" role="group" aria-label="组合打卡方式">
      <button type="button" class="btn" :aria-pressed="checkinPortfolioAll" @click="setCheckinPortfolioMode(plan, true)">按组合比例一键买入</button>
      <button type="button" class="btn" :aria-pressed="!checkinPortfolioAll" @click="setCheckinPortfolioMode(plan, false)">单只标的买卖</button>
    </div>
    <div v-if="!checkinPortfolioAll" class="plans-row" role="group" aria-label="交易方向">
      <button type="button" class="btn" :aria-pressed="checkinSide === 'buy'" @click="checkinSide = 'buy'">买入定投</button>
      <button type="button" class="btn" :aria-pressed="checkinSide === 'sell'" @click="checkinSide = 'sell'">卖出 / 止盈</button>
    </div>
    <div v-if="plan.portfolio?.legs?.length && !checkinPortfolioAll" class="plans-field">
      <label :for="`checkin-leg-${plan.id}`">选择组合标的</label>
      <select :id="`checkin-leg-${plan.id}`" :value="checkinSymbol" @change="switchCheckinLeg(plan, $event.target.value)">
        <option v-for="leg in plan.portfolio.legs" :key="leg.symbol" :value="leg.symbol">
          {{ leg.symbol }}<template v-if="leg.label"> · {{ leg.label }}</template>（{{ leg.weightPct }}%）
        </option>
      </select>
    </div>
    <label>{{ checkinSide === 'sell' ? `卖出金额 (${plan.currency})` : checkinPortfolioAll ? `组合本次总基数 (${plan.currency})` : `实投金额 (${plan.currency})` }} <input v-model="checkinAmount" type="number" step="0.01" min="0.01" max="1000000" required></label>
    <p v-if="plan.portfolio?.legs?.length && checkinPortfolioAll" class="sub">
      将按比例生成 {{ plan.portfolio.legs.map(leg => `${leg.symbol} ${amountFormat.format(legAllocatedAmount(checkinAmount, leg.weightPct))}`).join(' + ') }} {{ plan.currency }}
      <template v-if="plan.portfolio.cashPct > 0">（另有现金留存 {{ amountFormat.format(legAllocatedAmount(checkinAmount, plan.portfolio.cashPct)) }} {{ plan.currency }} 不记入买入）</template>
    </p>
    <label>{{ checkinSide === 'sell' ? '卖出日期' : '买入日期（默认今天，可选补记历史）' }} <input v-model="checkinDate" type="date" min="2000-01-01" :max="todayBeijingYmd()" required></label>
    <div v-if="(checkinPortfolioAll ? plan.portfolio?.legs?.some(leg => isCnFund(leg.symbol)) : isCnFund(plan.portfolio ? checkinSymbol : plan.symbol)) && checkinSide === 'buy'" class="plans-field">
      <span class="plans-field-label">买入时段（国内基金按 15:00 区分确认净值日）</span>
      <div class="plans-row" role="group" aria-label="买入时段">
        <button type="button" class="btn" :aria-pressed="checkinTiming === 'before15'" @click="checkinTiming = 'before15'">15:00 前买入（当日净值）</button>
        <button type="button" class="btn" :aria-pressed="checkinTiming === 'after15'" @click="checkinTiming = 'after15'">15:00 后买入（次交易日净值）</button>
      </div>
      <span class="sub">预计确认净值日：{{ computeExpectedNavDate(checkinTiming, checkinDate) }}。留空单价将由系统在净值公布后自动补录。</span>
    </div>
    <div v-if="!checkinPortfolioAll" class="plans-field">
      <label :for="`checkin-price-${plan.id}`">成交单价 / 净值（可选{{ isCnFund(plan.portfolio ? checkinSymbol : plan.symbol) && !isHistoricalCheckin ? '，当天买入建议留空等待自动补录' : '，用于计算均价与浮盈亏' }}）</label>
      <div class="plans-row">
        <input :id="`checkin-price-${plan.id}`" v-model="checkinPrice" type="number" step="any" min="0.0001" max="1000000" placeholder="如：512.30 或 2.3427" style="flex:1;min-width:140px">
        <button v-if="isQuoteFetchable(plan.portfolio ? checkinSymbol : plan.symbol)" type="button" class="btn" :disabled="fetchingPrice || pending" @click="fillLatestPrice(plan)">
          {{ fetchingPrice ? '获取中…' : isHistoricalCheckin ? (isCnFund(plan.portfolio ? checkinSymbol : plan.symbol) ? '取该日净值' : '取该日收盘价') : (isCnFund(plan.portfolio ? checkinSymbol : plan.symbol) ? '取最新净值' : '取最新收盘价') }}
        </button>
      </div>
      <span v-if="checkinFetchedQuote" class="sub">
        已匹配{{ isCnFund(plan.portfolio ? checkinSymbol : plan.symbol) ? '单位净值' : '收盘价' }} {{ priceFormat.format(checkinFetchedQuote.price) }}（{{ quoteObservation(checkinFetchedQuote) }}）
      </span>
      <span v-else-if="!isHistoricalCheckin && quotesBySymbol[plan.portfolio ? checkinSymbol : plan.symbol]" class="sub">
        参考{{ isCnFund(plan.portfolio ? checkinSymbol : plan.symbol) ? '单位净值' : '收盘价' }} {{ priceFormat.format(quotesBySymbol[plan.portfolio ? checkinSymbol : plan.symbol].price) }}（{{ quoteObservation(quotesBySymbol[plan.portfolio ? checkinSymbol : plan.symbol]) }}）
      </span>
      <span v-if="previewShares != null" class="sub">预计折算 {{ sharesFormat.format(previewShares) }} 份</span>
    </div>
    <label>备注（可选） <input v-model="checkinNote" type="text" maxlength="100" placeholder="如：回撤加仓 / 常规扣款"></label>
    <div class="plans-row">
      <button type="submit" class="btn" :disabled="pending">确认打卡</button>
      <button type="button" class="btn" :disabled="pending" @click="checkinPlanId = null">取消</button>
    </div>
  </form>
</template>

<style scoped>
.plans-field { display: grid; gap: 4px; min-width: 0; }
.plans-field-label { font-size: 13px; }
.plans-checkin-form .btn[aria-pressed="true"] {
  background: var(--text-primary);
  color: var(--page);
  border-color: var(--text-primary);
}

.plans-checkin-form {
  margin-top: 10px;
  padding: 10px;
  border: 1px solid var(--border);
  border-radius: 8px;
  display: grid;
  gap: 8px;
}
.plans-checkin-form label { display: grid; gap: 4px; font-size: 13px; }
.plans-checkin-form input {
  font: inherit;
  background: var(--field);
  color: var(--text-primary);
  border: 1px solid var(--border);
  border-radius: 8px;
  padding: 6px 8px;
  box-sizing: border-box;
  min-width: 0;
}
</style>
