<script setup>
import { computed, ref } from 'vue';
import { compareAssets, recordObservation } from '../core/goal-risk.js';
import { goalProgress } from '../core/goal-progress.js';
const props = defineProps({
  dashboard: { type: Object, required: true }, summary: { type: Object, required: true },
  fx: { type: Object, required: true }, ready: Boolean,
});
const key = 'qd_goal_observations_v1';
const log = ref(null);
const error = ref('');
const today = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Shanghai' });
const opened = today();
const money = n => `¥${Math.round(n).toLocaleString('zh-CN')}`;
const held = computed(() => props.dashboard.holdings.filter(h => h.shares > 0));
const complete = computed(() => props.ready && held.value.length && held.value.every(h => h.marketValue > 0));
const source = computed(() => {
  const dates = [...new Set(held.value.map(h => h.quoteDate || '日期未知'))].sort();
  const fx = held.value.some(h => h.currency === 'USD') ? ` · 美元折算 ${props.fx.rate}（${props.fx.label}）` : '';
  return `报价日：${dates.join('、')}${fx}`;
});
let stored;
try {
  stored = localStorage.getItem(key);
  if (stored !== null) {
    const parsed = JSON.parse(stored);
    compareAssets(parsed);
    log.value = parsed;
  }
} catch { error.value = '无法读取本机记录，请检查存储权限或清除损坏的记录。'; }
function save(clear = false) {
  if (clear && !window.confirm('清除本浏览器的全部持仓快照和计划基线？')) return;
  try {
    if (stored !== localStorage.getItem(key) || today() !== opened) {
      error.value = '记录或日期已变化，请刷新后重试。';
      return;
    }
    if (clear) {
      localStorage.removeItem(key);
      log.value = stored = null;
    } else {
      if (!complete.value || error.value) return;
      const { goal, monthlyContributionCny } = props.summary;
      const next = recordObservation(log.value, opened, props.dashboard.totalMarketValueCny,
        monthlyContributionCny, goal.expectedAnnualReturnPct - goal.feePct, source.value);
      const raw = JSON.stringify(next);
      localStorage.setItem(key, raw);
      stored = raw;
      log.value = next;
    }
    error.value = '';
  } catch { error.value = '未能更新记录，请检查本机日期和存储权限。'; }
}
const rows = computed(() => log.value ? compareAssets(log.value) : []);
const latest = computed(() => rows.value.at(-1));
const progress = computed(() => log.value && goalProgress(log.value, props.summary.goal.targetYears));
const timing = computed(() => {
  const { months, reason } = progress.value;
  if (reason === 'before') return '低于基线起点，不倒推起点前的月份';
  if (reason === 'nonGrowing') return '基线持平或下降，不换算提前或落后月数';
  if (reason === 'unreachable') return '实际估值超出基线可换算范围';
  if (Math.abs(months) < 0.05) return '与计划基本同步';
  return `${months > 0 ? '提前' : '落后'}约 ${Math.abs(months).toFixed(1)} 个月`;
});
const adjustment = computed(() => {
  const delta = progress.value.adjustment;
  if (Math.abs(delta) < 0.5) return '与原月投基本相同';
  return `比原月投${delta > 0 ? '增加' : '可减少'} ${money(Math.abs(delta))}`;
});
const chart = computed(() => {
  const values = rows.value.flatMap(r => r.actual == null ? [r.planned] : [r.planned, r.actual]);
  const low = Math.min(...values);
  const span = Math.max(1, Math.max(...values) - low);
  const y = v => 150 - (v - low) / span * 130;
  const points = rows.value.map((r, i) => ({ ...r, x: 10 + i * 580 / (rows.value.length - 1),
    planY: y(r.planned), actualY: r.actual == null ? null : y(r.actual) }));
  return { points, line: points.map(r => `${r.x},${r.planY}`).join(' '), low, high: low + span };
});
</script>
<template>
  <section id="goal-track" class="goal-panel" aria-labelledby="track-title">
    <h2 id="track-title">实际持仓 vs 计划资产</h2>
    <p class="sub">手动记录本月持仓估值，仅存本浏览器，不自动同步；换设备可从「我的定投 → 个人完整备份」导出、恢复。同月再次记录会替换当月实际值。仅含已确认份额，不含待确认款、卖出现金或模拟加仓。</p>
    <p v-if="complete" class="sub">{{ source }}。如需更新行情，请先刷新页面。</p>
    <p v-else class="sub">正在同步或缺少完整持仓报价，暂不能记录；缺价不计作零。</p>
    <button type="button" class="btn" :disabled="!complete || !!error" @click="save()">记录本月持仓</button>
    <button v-if="log || error" type="button" class="btn" @click="save(true)">清除本机快照</button>
    <p v-if="error" role="alert">{{ error }}</p>
    <p v-if="!log" class="sub">暂无快照。首次记录锁定起始市值、月投和扣费后名义年化；不以打卡成交价倒推历史市值。</p>
    <template v-else>
      <p class="sub">基线 {{ log.start }} · 起点 {{ money(log.initial) }} · 月投 {{ money(log.monthly) }} · 名义净年化 {{ log.annualPct.toFixed(2) }}%（不扣通胀，修改目标不回写基线）</p>
      <strong>{{ latest.day }} · 实际 {{ money(latest.actual) }} · 计划 {{ money(latest.planned) }} · 偏差 {{ money(latest.diff) }}</strong>
      <p class="sub">计划从次月起按月复利并在月末加上月投。月中记录与当月底计划比较，偏差含投入时点、买卖、行情与汇率影响，不是投资盈亏。</p>
      <div v-if="ready && progress" id="goal-progress" aria-live="polite">
        <strong>按最新快照折算：{{ timing }}</strong>
        <p>从基线起算 {{ summary.goal.targetYears }} 年，原计划期末资产 {{ money(progress.target) }}。</p>
        <p v-if="progress.required !== null">快照次月起还剩 {{ progress.remaining }} 个月，需月投 {{ money(progress.required) }}（{{ adjustment }}）。</p>
        <p v-else>截至快照月，计划已到期，不再反推月投。</p>
        <p class="sub">月数按实际估值在原计划曲线上对应的时间折算，不代表退休日期变化。仅借用当前目标年限，按基线净年化和月末投入测算追平原计划所需金额，最低为零。不是退休资金缺口，不自动调整定投。</p>
      </div>
      <p v-else-if="ready" class="sub">目标年限或金额超出测算范围。</p>
      <p v-if="rows.length < 2">仅有一个月的记录，跨月后显示对照曲线。</p>
      <template v-else>
        <div class="scale"><span>{{ money(chart.high) }}</span><span><b class="actual">● 实际</b>　<b class="plan">┄ 计划</b></span></div>
        <svg viewBox="0 0 600 170" role="img" aria-label="月度实际持仓与计划资产曲线">
          <polyline :points="chart.line" class="plan" stroke="currentColor" fill="none" stroke-dasharray="7 4" stroke-width="2" />
          <g v-for="(point, i) in chart.points" :key="point.month" class="actual">
            <template v-if="point.actual != null">
              <line v-if="chart.points[i-1]?.actual != null" :x1="chart.points[i-1].x" :y1="chart.points[i-1].actualY" :x2="point.x" :y2="point.actualY" stroke="currentColor" stroke-width="2" />
              <circle :cx="point.x" :cy="point.actualY" r="4" fill="currentColor"><title>{{ point.day }} · {{ money(point.actual) }}</title></circle>
            </template>
          </g>
        </svg>
        <div class="scale"><span>{{ money(chart.low) }}</span><span>{{ rows[0].month }} 至 {{ latest.month }}</span></div>
      </template>
      <details><summary>逐月记录（缺失月份不补值）</summary>
        <p v-for="row in rows" :key="row.month">{{ row.day || row.month }} · 计划 {{ money(row.planned) }} · {{ row.actual == null ? '未记录' : `估值 ${money(row.actual)} · ${row.source}` }}</p>
      </details>
    </template>
  </section>
</template>
<style scoped>
button { margin:0 8px 8px 0; }
.scale { display:flex; justify-content:space-between; font-size:13px; }
svg { display:block; width:100%; max-height:260px; border-block:1px solid var(--border); }
.actual { color:var(--series-2); }
.plan { color:var(--series-1); }
details { font-size:13px; margin-top:12px; }
summary { cursor:pointer; }
</style>
