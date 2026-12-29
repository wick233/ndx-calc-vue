<script setup>
import FundDisclosure from './FundDisclosure.vue';
import { fundPresets } from '../data/fund-disclosures.js';
import { amountFormat, formatCompactMoney, isCnFund, legAllocatedAmount, planDisplayTitle, weekdays } from './planDisplay.js';

const props = defineProps({ editor: Object, pending: Boolean });
const {
  editing, form, symbolField, monthlyBudgetInput, initialPrincipalInput, parsedInitialPrincipal,
  pendingInitialCheckin, initialCheckinTiming, initialCheckinPrice, previewRate, previewYears,
  previewHorizonYears, includeCurrentHolding, isPortfolioForm, portfolioWeightSum, portfolioCashPct,
  selectedFund, editingHoldingValue, fundLimitWarning, formProjection, onAmountInput,
  onMonthlyBudgetInput, changeFrequency, chooseFund, addPortfolioLeg, removePortfolioLeg,
  sendFormToCalculator, cancelEdit, submitPlan, dismissInitialPrincipalCheckin, recordInitialPrincipalCheckin,
} = props.editor;
</script>

<template>
  <section class="plans-panel" aria-labelledby="plans-form-title">
    <h2 id="plans-form-title">{{ editing ? `编辑 ${planDisplayTitle(editing)} 计划` : '新建计划' }}</h2>
    <form novalidate @submit.prevent="submitPlan">
      <fieldset :disabled="pending" aria-labelledby="plans-form-title">
        <div class="plans-row plans-mode-row" role="group" aria-label="计划类型">
          <button type="button" class="btn" :aria-pressed="!isPortfolioForm" @click="form.mode = 'single'">单只标的</button>
          <button type="button" class="btn" :aria-pressed="isPortfolioForm" @click="form.mode = 'portfolio'; form.currency = 'CNY'">组合计划（多标的按比例）</button>
        </div>
        <div class="plans-fields">
          <template v-if="!isPortfolioForm">
            <div class="plans-field fund-presets">
              <label for="plan-fund">常用基金</label>
              <select id="plan-fund" :value="selectedFund?.code ?? ''" @change="chooseFund">
                <option value="">手动输入</option>
                <option v-for="fund in fundPresets" :key="fund.code" :value="fund.code">{{ fund.code }} · {{ fund.name }}</option>
              </select>
              <p v-if="selectedFund?.listed" class="sub">场内 ETF，通过券商账户交易，佣金以券商为准。</p>
              <p v-else-if="selectedFund" class="sub">{{ selectedFund.purchase }}</p>
              <FundDisclosure v-if="selectedFund" :key="selectedFund.code" :fund="selectedFund" />
            </div>
            <label>标的代码 <input ref="symbolField" v-model="form.symbol" type="text" required autocapitalize="characters" spellcheck="false" placeholder="如 QQQ 或 021000"></label>
          </template>
          <div v-else class="plans-field fund-presets plans-mix-box" role="region" aria-label="组合标的与权重配置">
            <div class="plans-checkins-head">
              <strong>组合配置（统一管理、合并为 1 条推送）</strong>
              <button v-if="form.portfolioLegs.length < 6" type="button" class="btn plans-mini-btn" @click="addPortfolioLeg">+ 添加标的</button>
            </div>
            <div class="plans-portfolio-head" aria-hidden="true">
              <span>标的代码</span>
              <span>名称（可选）</span>
              <span>权重</span>
              <span>分配金额</span>
              <span></span>
            </div>
            <div v-for="(leg, idx) in form.portfolioLegs" :key="idx" class="plans-portfolio-row">
              <input v-model="leg.symbol" type="text" autocapitalize="characters" spellcheck="false" aria-label="组合标的代码" placeholder="代码如 021000">
              <input v-model="leg.label" type="text" maxlength="24" aria-label="组合标的名称" placeholder="备注名称">
              <label class="plans-weight-field">
                <input v-model="leg.weightPct" type="number" step="0.1" min="0.1" max="100" aria-label="组合权重百分比">
                <span>%</span>
              </label>
              <span class="sub plans-leg-amt">→ {{ form.currency }} {{ amountFormat.format(legAllocatedAmount(form.amount, leg.weightPct)) }}</span>
              <button v-if="form.portfolioLegs.length > 1" type="button" class="btn plans-mini-btn plans-leg-del" @click="removePortfolioLeg(idx)">移除</button>
              <span v-else></span>
            </div>
            <p class="sub" style="margin:2px 0 0">
              股票权重合计 {{ portfolioWeightSum }}% · 现金留存 {{ portfolioCashPct }}%（{{ form.currency }} {{ amountFormat.format(legAllocatedAmount(form.amount, portfolioCashPct)) }}，不建定投计划，留作现金储备）
            </p>
          </div>
          <label>{{ isPortfolioForm ? '组合每次总投入' : '每次金额' }} <input v-model="form.amount" type="text" required inputmode="decimal" placeholder="100.00" @input="onAmountInput"></label>
          <label v-if="!editing">初始本金（试算/建仓参考） <input v-model="initialPrincipalInput" type="number" step="0.01" min="0" max="10000000" inputmode="decimal" placeholder="可选，如 100000"></label>
          <label v-if="form.frequency !== 'monthly'">等效月定投预算 <input :value="monthlyBudgetInput" type="text" inputmode="decimal" placeholder="如 4000" @input="onMonthlyBudgetInput"></label>
          <div class="plans-field">
            <label for="plan-currency">币种</label>
            <select id="plan-currency" v-model="form.currency"><option value="USD">USD 美元</option><option value="CNY">CNY 人民币</option></select>
          </div>
          <div class="plans-field">
            <label for="plan-frequency">频率</label>
            <select id="plan-frequency" v-model="form.frequency" @change="changeFrequency">
              <option value="monthly">每月</option>
              <option value="weekly">每周</option>
              <option value="daily">每个交易日</option>
            </select>
          </div>
          <div v-if="form.frequency === 'weekly'" class="plans-field">
            <label for="plan-weekday">每周星期</label>
            <select id="plan-weekday" key="weekly" v-model.number="form.day">
              <option v-for="(name, index) in weekdays" :key="name" :value="index + 1">星期{{ name }}</option>
            </select>
          </div>
          <div v-else-if="form.frequency === 'monthly'" class="plans-field">
            <label for="plan-monthday">每月日期</label>
            <select id="plan-monthday" key="monthly" v-model.number="form.day" aria-describedby="month-end-note">
              <option v-for="day in 31" :key="day" :value="day">{{ day }} 日</option>
            </select>
          </div>
          <label>提醒时间 <input v-model="form.time" type="time" required></label>
        </div>
        <p v-if="form.frequency === 'monthly'" id="month-end-note" class="sub">当月没有所选日期时，将在月末提醒。</p>
        <p v-else-if="form.frequency === 'daily'" id="daily-note" class="sub">将在每个美股交易日按北京时间提醒，遇周末和美股休市日自动顺延。</p>
        <p v-if="fundLimitWarning" class="plans-limit-warn" role="status">{{ fundLimitWarning }}</p>

        <div v-if="formProjection" class="plans-projection-box" aria-label="该计划预计收益预估">
          <div class="plans-checkins-head">
            <strong>该计划预计收益（按月复利）</strong>
            <div class="plans-row">
              <label class="plans-check-inline" style="font-size:12px">
                <span>预期年化</span>
                <input v-model="previewRate" type="number" min="-10" max="30" step="0.5" aria-label="预估预期年化收益率" class="plans-mini-input">
                <span>%</span>
              </label>
              <div class="plans-row" role="group" aria-label="预估年限">
                <button v-for="y in previewHorizonYears" :key="y" type="button" class="btn plans-mini-btn" :aria-pressed="previewYears === y" @click="previewYears = y">{{ y }}年</button>
              </div>
            </div>
          </div>
          <p class="sub" style="margin:4px 0">
            等效月投 {{ amountFormat.format(formProjection.monthly) }} {{ form.currency }} · 基金参考年费率 {{ formProjection.feePct }}% · 净年化 {{ formProjection.main.netRatePct.toFixed(2) }}%
            <template v-if="!editing && parsedInitialPrincipal > 0">
              · 含初始本金 {{ amountFormat.format(parsedInitialPrincipal) }} {{ form.currency }}
              <template v-if="isPortfolioForm">
                （{{ form.portfolioLegs.filter(l => l.symbol.trim() && Number(l.weightPct) > 0).map(l => `${l.label || l.symbol.trim().toUpperCase()} ${amountFormat.format(legAllocatedAmount(parsedInitialPrincipal, l.weightPct))}`).join(' · ') }}<template v-if="portfolioCashPct > 0"> · 现金 {{ amountFormat.format(legAllocatedAmount(parsedInitialPrincipal, portfolioCashPct)) }}</template>）
              </template>
            </template>
            <label v-if="editing && editingHoldingValue > 0" class="plans-check-inline" style="margin-left:8px">
              <input v-model="includeCurrentHolding" type="checkbox">
              <span>计入当前持仓（{{ amountFormat.format(editingHoldingValue) }} {{ form.currency }}）</span>
            </label>
          </p>
          <div class="plans-projection-main">
            <div>
              <small>{{ formProjection.main.years }} 年后预计市值</small>
              <strong>{{ formatCompactMoney(formProjection.main.value, form.currency) }}</strong>
            </div>
            <div>
              <small>累计投入本金</small>
              <strong>{{ formatCompactMoney(formProjection.main.principal, form.currency) }}</strong>
            </div>
            <div>
              <small>预计投资收益</small>
              <strong :class="formProjection.main.gain >= 0 ? 'pnl-up' : 'pnl-down'">
                {{ formProjection.main.gain >= 0 ? '+' : '' }}{{ formatCompactMoney(formProjection.main.gain, form.currency) }}
              </strong>
            </div>
            <div>
              <small>本金倍数</small>
              <strong>{{ formProjection.main.multiple.toFixed(2) }}x</strong>
            </div>
          </div>
          <div class="plans-row plans-projection-foot">
            <span class="sub">
              <template v-for="(item, idx) in formProjection.horizons" :key="item.years">
                <template v-if="idx > 0"> · </template>{{ item.years }}年 {{ formatCompactMoney(item.value, form.currency) }}
              </template>
            </span>
            <a class="btn" href="/" @click="sendFormToCalculator">带入计算器看完整历史回测 →</a>
          </div>
        </div>
        <div class="plans-dip-row">
          <label class="plans-check-inline">
            <input v-model="form.notifyQuote" type="checkbox">
            <span>推送附带最新交易日涨跌（含日期）</span>
          </label>
        </div>
        <div class="plans-dip-row">
          <label class="plans-check-inline">
            <input v-model="form.dipEnabled" type="checkbox">
            <span>到点推送附带回撤加仓提示</span>
          </label>
          <template v-if="form.dipEnabled">
            <span>距近1年高点回撤达</span>
            <input v-model="form.dipThreshold" type="number" min="5" max="80" step="1" aria-label="回撤加仓触发阈值百分比" class="plans-mini-input">
            <span>% 时提示 ×</span>
            <input v-model="form.dipMultiplier" type="number" min="1.1" max="5" step="0.1" aria-label="回撤加仓倍数" class="plans-mini-input">
            <span>倍</span>
          </template>
        </div>
        <div class="plans-row">
          <button class="btn" type="submit">{{ editing ? '保存修改' : '创建计划' }}</button>
          <button v-if="editing" class="btn" type="button" @click="cancelEdit">取消</button>
        </div>
      </fieldset>
    </form>
    <div v-if="pendingInitialCheckin" class="plans-mix-box" role="region" aria-label="首笔建仓打卡提示">
      <div class="plans-checkins-head">
        <strong>是否将初始本金 {{ amountFormat.format(pendingInitialCheckin.amount) }} {{ pendingInitialCheckin.currency }} 记入首笔实盘建仓？</strong>
        <button type="button" class="btn plans-mini-btn" :disabled="pending" @click="dismissInitialPrincipalCheckin">仅作试算，跳过</button>
      </div>
      <p class="sub" style="margin:0">
        对应计划：{{ pendingInitialCheckin.label }}。
        <template v-if="pendingInitialCheckin.portfolio?.legs?.length">
          将按权重拆分为 {{ pendingInitialCheckin.portfolio.legs.map(l => `${l.symbol} ${amountFormat.format(legAllocatedAmount(pendingInitialCheckin.amount, l.weightPct))}`).join(' + ') }} {{ pendingInitialCheckin.currency }}
          <template v-if="pendingInitialCheckin.portfolio.cashPct > 0">（现金留存 {{ amountFormat.format(legAllocatedAmount(pendingInitialCheckin.amount, pendingInitialCheckin.portfolio.cashPct)) }} {{ pendingInitialCheckin.currency }} 不记入买入）</template>。
        </template>
      </p>
      <div v-if="pendingInitialCheckin.portfolio ? pendingInitialCheckin.portfolio.legs.some(l => isCnFund(l.symbol)) : isCnFund(pendingInitialCheckin.symbol)" class="plans-row">
        <button type="button" class="btn" :aria-pressed="initialCheckinTiming === 'before15'" @click="initialCheckinTiming = 'before15'">15:00 前买入（当日净值）</button>
        <button type="button" class="btn" :aria-pressed="initialCheckinTiming === 'after15'" @click="initialCheckinTiming = 'after15'">15:00 后买入（次交易日净值）</button>
      </div>
      <div v-if="!pendingInitialCheckin.portfolio" class="plans-row">
        <input v-model="initialCheckinPrice" type="number" step="any" min="0.0001" max="1000000" aria-label="首笔建仓单价" placeholder="成交单价/净值（可选，留空自动补录）" class="plans-mini-input" style="width:240px">
      </div>
      <div class="plans-row">
        <button type="button" class="btn" :disabled="pending" @click="recordInitialPrincipalCheckin">记入首笔实盘建仓</button>
      </div>
    </div>
    <slot />
  </section>
</template>

<style scoped>
.plans-dip-row { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; margin: 10px 0 12px; font-size: 13px; }
.plans-check-inline { display: inline-flex; align-items: center; gap: 6px; cursor: pointer; }
.plans-mini-input {
  width: 68px;
  font: inherit;
  background: var(--field);
  color: var(--text-primary);
  border: 1px solid var(--border);
  border-radius: 6px;
  padding: 4px 6px;
}
.plans-mini-btn { padding: 3px 8px; font-size: 12px; min-height: 28px; }
.plans-mini-btn[aria-pressed="true"] {
  background: var(--text-primary);
  color: var(--page);
  border-color: var(--text-primary);
}
.plans-limit-warn {
  margin: 8px 0;
  padding: 8px 10px;
  border-radius: 8px;
  border: 1px solid rgba(182, 76, 69, 0.4);
  background: rgba(182, 76, 69, 0.08);
  color: #b64c45;
  font-size: 13px;
}
.plans-projection-box {
  margin: 12px 0;
  padding: 12px;
  border: 1px solid var(--border);
  border-radius: 10px;
  background: var(--field);
}
.plans-projection-main {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(125px, 1fr));
  gap: 10px;
  margin: 10px 0;
}
.plans-projection-main small, .plans-projection-main strong { display: block; }
.plans-projection-main small { color: var(--text-secondary); font-size: 12px; }
.plans-projection-main strong { margin-top: 2px; font: 600 15px var(--font-mono); }
.plans-projection-foot { justify-content: space-between; margin-top: 6px; padding-top: 8px; border-top: 1px solid var(--border); }
.plans-mix-box {
  margin: 10px 0 14px;
  padding: 12px;
  border: 1px solid var(--border);
  border-radius: 10px;
  background: var(--field);
  display: grid;
  gap: 8px;
}
.plans-mode-row { margin-bottom: 12px; }
.plans-mode-row .btn[aria-pressed="true"] {
  background: var(--text-primary);
  color: var(--page);
  border-color: var(--text-primary);
}
.plans-portfolio-head,
.plans-portfolio-row {
  display: grid;
  grid-template-columns: minmax(82px, 1fr) minmax(90px, 1.1fr) 90px minmax(92px, auto) 56px;
  align-items: center;
  gap: 8px;
}
.plans-portfolio-head {
  font-size: 12px;
  color: var(--text-secondary);
  padding: 0 2px;
}
.plans-weight-field {
  display: inline-flex !important;
  align-items: center;
  gap: 4px;
}
.plans-weight-field input { width: 100%; min-width: 0; }
@media (max-width: 560px) {
  .plans-portfolio-head { display: none; }
  .plans-portfolio-row {
    grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
    padding: 8px;
    border: 1px solid var(--border);
    border-radius: 8px;
    background: var(--surface-1);
  }
  .plans-portfolio-row .plans-leg-amt { justify-self: end; }
  .plans-portfolio-row .plans-leg-del { grid-column: 1 / -1; justify-self: end; }
}
.plans-fields { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; margin-bottom: 12px; }
.fund-presets { grid-column: 1 / -1; }
.fund-presets p { margin: 0; }
.plans-field { display: grid; gap: 4px; min-width: 0; }
.plans-fields label { display: grid; gap: 4px; min-width: 0; font-size: 13px; }
.plans-fields :is(input, select) {
  font: inherit;
  font-size: 16px;
  background: var(--field);
  color: var(--text-primary);
  border: 1px solid var(--border);
  border-radius: 8px;
  padding: 6px 8px;
  width: 100%;
  min-width: 0;
  min-height: 36px;
}
fieldset { border: 0; padding: 0; margin: 0; min-width: 0; }
@media (max-width: 360px) { .plans-fields { grid-template-columns: minmax(0, 1fr); } }
</style>
