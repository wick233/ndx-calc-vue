<script setup>
defineProps({ fund: { type: Object, required: true } });
</script>

<template>
  <details class="fund-disclosure">
    <summary>基金限额、费率与持仓</summary>
    <div class="fund-body">
      <h4>买入限额与交易规则</h4>
      <p>{{ fund.limit.text }}</p>
      <p v-if="fund.limit.date">
        公告生效日 <time :datetime="fund.limit.date">{{ fund.limit.date }}</time> ·
        <a :href="fund.limit.notice" target="_blank" rel="noopener noreferrer">限额公告</a>
      </p>
      <p>{{ fund.trading }}</p>
      <template v-if="fund.purchaseRules?.length">
        <h4>场外买入规则</h4>
        <ul class="fund-rules">
          <li v-for="rule in fund.purchaseRules" :key="rule">{{ rule }}</li>
        </ul>
      </template>
      <template v-if="fund.redemptionRules?.length">
        <h4>场外卖出（赎回）规则</h4>
        <ul class="fund-rules">
          <li v-for="rule in fund.redemptionRules" :key="rule">{{ rule }}</li>
        </ul>
      </template>
      <p v-if="!fund.listed" class="fund-note">额度可能调整，下单前以销售渠道当日显示为准。</p>
      <h4>交易费用</h4>
      <p>{{ fund.purchase }}</p>
      <p v-if="fund.standardPurchase">{{ fund.standardPurchase }}</p>
      <p v-if="fund.redemption">{{ fund.redemption }}</p>
      <table>
        <caption>基金年费率</caption>
        <thead><tr><th scope="col">管理费</th><th scope="col">托管费</th><th scope="col">销售服务费</th></tr></thead>
        <tbody><tr><td>{{ fund.fees.management }}</td><td>{{ fund.fees.custody }}</td><td>{{ fund.fees.sales }}</td></tr></tbody>
      </table>
      <p v-if="fund.feeNote">{{ fund.feeNote }}</p>
      <div class="fund-links">
        <a :href="fund.feeSource" target="_blank" rel="noopener noreferrer">基金产品资料概要</a>
        <a v-for="[label, url] in fund.extraSources" :key="url" :href="url" target="_blank" rel="noopener noreferrer">{{ label }}</a>
      </div>
      <h4>指数跟踪与持仓</h4>
      <p>{{ fund.tracking.description }}</p>
      <p>成份股调整、股价变化及基金跟踪操作都可能改变实际持仓或权重。<a :href="fund.tracking.methodology" target="_blank" rel="noopener noreferrer">指数编制方法</a></p>
      <p>本地快照 · 季报持仓截至 <time :datetime="fund.portfolio.date">{{ fund.portfolio.date }}</time> · <a :href="fund.portfolio.report" target="_blank" rel="noopener noreferrer">基金季报</a></p>
      <div v-for="group in fund.portfolio.groups" :key="group.title">
        <table>
          <caption>{{ group.title }}</caption>
          <thead><tr><th scope="col">证券</th><th scope="col">占比</th></tr></thead>
          <tbody>
            <tr v-for="[name, weight] in group.rows" :key="name">
              <th scope="row">{{ name }}</th><td>{{ weight.toFixed(2) }}%</td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>
  </details>
</template>

<style scoped>
.fund-disclosure { margin: 8px 0; padding: 8px 10px; border: 1px solid var(--border); border-radius: 8px; font-size: 13px; }
summary { cursor: pointer; font-weight: 600; }
.fund-body { display: grid; gap: 8px; padding-top: 10px; }
.fund-body p, .fund-body h4 { margin: 0; }
.fund-body h4:not(:first-child) { padding-top: 6px; }
.fund-note { color: var(--muted); }
.fund-rules { margin: 0; padding-inline-start: 1.3em; display: grid; gap: 4px; }
.fund-links { display: flex; flex-wrap: wrap; gap: 4px 12px; }

table { width: 100%; border-collapse: collapse; text-align: left; }
caption { text-align: left; font-weight: 600; padding-bottom: 4px; }
th, td { border-bottom: 1px solid var(--border); padding: 4px; overflow-wrap: anywhere; }
tbody th { font-weight: normal; }
td { font-variant-numeric: tabular-nums; white-space: nowrap; }
</style>
