<script setup>
import MetricHelp from './MetricHelp.vue';
import { computed } from 'vue';
import { IDX } from '../calculator/market-data.js';
import { yuan } from '../calculator/chart-utils.js';
import { formatContribution } from '../calculator/format.js';

const { calculator } = defineProps({ calculator: { type: Object, required: true } });
const { form, storage, history } = calculator;
const { f, s, goal, stages, years, limits, projection, contribution, readVal, idxKey, undoState } = form;
const { shareNote, copied } = storage;
const frequencyLabel = computed(() => {
  const basis = s.frequency === 'daily' ? '（按每年 252 个交易日）' :
    s.frequency === 'weekly' ? '（按每年 52 周）' : '';
  return `等效每月 ${formatContribution(projection.value.mon)} 元${basis}。`;
});
const netNote = computed(() =>
"扣费后净年化 " + ((readVal("rate") - readVal("fee"))).toFixed(1) +
"%（" + readVal("rate").toFixed(1) + "% 收益 − " + readVal("fee").toFixed(1) + "% 费率）。" +
"参考：" + IDX[idxKey()].rateNote);
const tags = computed(() => {
  const d = projection.value;
  var advTags = [];
  if (d.stop > 0 && d.stop < d.yrs) {
    advTags.push("第 " + d.stop + " 年停投" + (d.spend > 0 ? "·月取 " + yuan(d.spend) : ""));
  }
  if (d.growthOn && d.growth > 0) advTags.push("年增 +" + (d.growth * 100).toFixed(1) + "%");
  if (parseFloat(s.goalIncome) > 0) advTags.push("月收益目标 " + yuan(parseFloat(s.goalIncome)));
  else if (parseFloat(s.goal) > 0) advTags.push("目标 " + parseFloat(s.goal) + " 万");
  if (stages.length > 0) advTags.push(stages.length + " 段定投");
  return advTags;
});
function reset() {
  const resetDlg = document.getElementById('reset_dlg');
  if (resetDlg && typeof resetDlg.showModal === "function") resetDlg.showModal();
  else if (window.confirm("确认清空并恢复默认？这会清除本浏览器保存的所有参数与分段定投。")) storage.performReset();
}
function commitGoal(event) {
  if (event.isComposing) return;
  if (event.type === 'keydown') event.preventDefault();
  form.applyGoal();
}
</script>

<template>
  <!-- 参数：首屏聚焦 5 个核心项，其余进阶项收进折叠区 -->
  <div class="card" id="sec-params" data-section>
    <h2>参数设定</h2>
    <!-- 预设场景：一键填入一套典型参数，点完可以撤销（逻辑见 PRESETS） -->
    <div class="optrow" id="presets" style="margin-top:10px">
      <span>不知道从哪填起？试试：</span>
      <button class="btn" type="button" data-preset="salary" @click="form.preset('salary')">月投 3000，投 10 年</button>
      <button class="btn" type="button" data-preset="raise" @click="form.preset('raise')">每年多投 5%，投 20 年</button>
      <button class="btn" type="button" data-preset="goal" @click="form.preset('goal')">15 年攒到 200 万</button>
      <button class="btn" type="button" data-preset="fire" @click="form.preset('fire')">投 20 年，之后每月取 1 万</button>
      <button class="btn" :class="{ hidden: !undoState }" @click="form.undo" type="button" id="b_undo">撤销，回到刚才的输入</button>
    </div>
    <div class="controls" style="margin-top:14px">
      <div class="ctrl">
        <label for="n_lump">初始本金</label>
        <div class="row"><input type="number" id="n_lump" inputmode="numeric" min="0" max="2000000" step="1000" :value="f.lump" @input="f.lump = $event.target.value"><span class="unit">元</span></div>
        <input type="range" id="r_lump" aria-label="初始本金滑块" min="0" max="1000000" step="5000" :value="readVal('lump')" @input="f.lump = $event.target.value">
      </div>
      <div class="ctrl">
        <label for="n_mon">定投金额</label>
        <div class="row contribution-field">
          <input type="number" id="n_mon" inputmode="decimal" min="0" :max="limits.max" step="0.01" aria-describedby="frequency-note" :value="f.mon" @input="f.mon = $event.target.value">
          <select id="s_frequency" :value="s.frequency" @change="form.setFrequency($event.target.value)" aria-label="定投频率" aria-describedby="frequency-note">
            <option value="monthly">元/月</option>
            <option value="weekly">元/周</option>
            <option value="daily">元/交易日</option>
          </select>
        </div>
        <input type="range" id="r_mon"  :aria-label="contribution.label + '定投滑块'" min="0" :max="limits.sliderMax" :step="limits.step" :value="readVal('mon')" @input="f.mon = $event.target.value">
      </div>
      <div class="ctrl">
        <div style="position:relative">
          <label for="n_rate">预期年化收益率</label>
          <MetricHelp metric="rate" style="position:absolute; top:-4px; right:0" />
        </div>
        <div class="row"><input type="number" id="n_rate" inputmode="decimal" min="-10" max="30" step="0.5" :value="f.rate" @input="f.rate = $event.target.value"><span class="unit">%</span></div>
        <input type="range" id="r_rate" aria-label="预期年化收益率滑块" min="-10" max="30" step="0.5" :value="readVal('rate')" @input="f.rate = $event.target.value">
      </div>
      <div class="ctrl">
        <label for="n_fee">基金年费率</label>
        <div class="row"><input type="number" id="n_fee" inputmode="decimal" min="0" max="3" step="0.1" :value="f.fee" @input="f.fee = $event.target.value"><span class="unit">%/年</span></div>
        <input type="range" id="r_fee" aria-label="基金年费率滑块" min="0" max="3" step="0.1" :value="readVal('fee')" @input="f.fee = $event.target.value">
      </div>
      <div class="ctrl">
        <label for="n_yrs">投资年限</label>
        <div class="row"><input type="number" id="n_yrs" inputmode="numeric" min="1" max="40" step="1" :value="f.yrs" @input="f.yrs = $event.target.value"><span class="unit">年</span></div>
        <input type="range" id="r_yrs" aria-label="投资年限滑块" min="1" max="40" step="1" :value="readVal('yrs')" @input="f.yrs = $event.target.value">
      </div>
    </div>
    <p class="note" id="frequency-note" style="margin-top:10px">
      <span id="frequency-equivalent">{{ frequencyLabel }}</span>
      预测和历史回测按等效月投入在月末计算。
    </p>
    <p class="note" id="netnote" style="margin-top:10px">{{ netNote }}</p>
    <div class="optrow" style="margin-top:10px">
      <a class="btn" id="b_to_plan" @click="storage.toPlan" href="/plans" style="text-decoration:none;font-weight:600">按当前参数设为定投提醒 →</a>
      <a class="btn" href="/qqq-frequency" style="text-decoration:none">用 QQQ 日线比较频率</a>
    </div>

    <!-- 进阶设定折叠区：停投/取用、通胀、递增、目标反推、分段定投 -->
    <details class="adv-box" id="adv_details">
      <summary>
        <span class="adv-title">进阶设定（停投取用 · 递增 · 目标反推 · 分段定投）</span>
        <span class="adv-summary" id="adv_summary" :class="{ active: tags.length }">{{ tags.length ? '已启用：' + tags.join(' · ') : '默认未启用' }}</span>
      </summary>
      <div class="adv-body">
        <div class="controls">
          <div class="ctrl">
            <label for="n_stop">第几年停止定投</label>
            <div class="row"><input type="number" id="n_stop" inputmode="numeric" min="0" :max="years" step="1" :value="f.stop" @input="f.stop = $event.target.value"><span class="unit">年 · 0=不停</span></div>
            <input type="range" id="r_stop" aria-label="第几年停止定投滑块" min="0" :max="years" step="1" :value="readVal('stop')" @input="f.stop = $event.target.value">
          </div>
          <div class="ctrl">
            <label for="n_spend">停投后每月支出</label>
            <div class="row"><input type="number" id="n_spend" inputmode="numeric" min="0" max="200000" step="500" :value="f.spend" @input="f.spend = $event.target.value"><span class="unit">元/月</span></div>
            <input type="range" id="r_spend" aria-label="停投后每月支出滑块" min="0" max="50000" step="500" :value="readVal('spend')" @input="f.spend = $event.target.value">
          </div>
          <div class="ctrl">
            <label for="d_start">起始年月</label>
            <div class="row"><input type="month" id="d_start" :value="s.start" @input="s.start = $event.target.value"></div>
          </div>
          <div class="ctrl">
            <label for="n_infl">通胀率（购买力换算）</label>
            <div class="row"><input type="number" id="n_infl" inputmode="decimal" min="0" max="10" step="0.5" :value="s.infl" @input="s.infl = $event.target.value"><span class="unit">%/年</span></div>
          </div>
        </div>

        <div class="optrow">
          <input type="checkbox" id="k_growth" v-model="s.growthOn">
          <label for="k_growth">定投额逐年递增</label>
          <input type="number" id="n_growth" inputmode="decimal" min="0" max="30" step="0.5" aria-label="定投额逐年递增比例" :value="s.growth" @input="s.growth = $event.target.value">
          <span class="unit">%/年 —— 每年投 上年 ×（1＋增幅），分段调额那年重新起算</span>
        </div>
        <div class="optrow">
          <input type="checkbox" id="k_spendinfl" v-model="s.spendInfl">
          <label for="k_spendinfl">停投后支出随通胀逐年上调</label>
          <span class="unit">—— 勾上后，「停投后每月支出」按今天的购买力理解：第 N 年每月实际取 支出 ×（1＋通胀率）^(N−1)</span>
        </div>

        <!-- 目标反推：给定期末市值或月收益目标，算每月要投多少 -->
        <div class="optrow">
          <label for="n_goal">目标反推：期末市值</label>
          <input type="number" id="n_goal" inputmode="decimal" min="0" step="10" placeholder="如 200" enterkeyhint="done" :value="s.goal" @input="s.goal = $event.target.value" @change="commitGoal" @keydown.enter="commitGoal">
          <span class="unit">万元</span>
        </div>
        <div class="optrow">
          <label for="n_goalincome">或期末想要每月收益</label>
          <input type="number" id="n_goalincome" inputmode="numeric" min="0" step="100" placeholder="如 10000" enterkeyhint="done" :value="s.goalIncome" @input="s.goalIncome = $event.target.value" @change="commitGoal" @keydown.enter="commitGoal">
          <span class="unit">元/月（按投资期满时的市值 × 净月收益率估算，不代表固定可取金额）</span>
          <input type="checkbox" id="k_goalreal" v-model="s.goalReal" @change="commitGoal">
          <label for="k_goalreal">目标按今天的购买力</label>
        </div>
        <div class="optrow"><span id="goalout" aria-live="polite">{{ goal.text + history.probability }}</span>
          <button class="btn" :class="{ hidden: goal.target == null }" id="b_goal" @click="form.applyGoal()" type="button">填入定投金额</button></div>
        <p class="note" id="goalhist">{{ history.note }}</p>

        <!-- 分段定投：某年起改每月投入额（金额填 0 = 该年起停投） -->
        <div class="stages">
          <div class="stage-head">
            <h3>分段定投（可选）</h3>
            <button class="btn" id="stage_add" @click="form.addStage" type="button">＋ 加一个时间段</button>
          </div>
          <p class="stage-empty" id="stage_empty" :class="{ hidden: stages.length }">不设分段就全程按上方的定投额折算。分段金额统一按月填写。</p>
          <div id="stage_rows">
            <div v-for="(stage, index) in stages" :key="stage.id" class="stage-row">
              <span>从第</span>
              <input type="number" inputmode="numeric" min="1" max="60" step="1" :value="stage.from"
                :aria-label="`第${index + 1}段起始年份`" @input="stage.from = $event.target.value">
              <span>年起 · 每月</span>
              <input type="number" inputmode="numeric" min="0" max="200000" step="100" :value="stage.amt"
                :aria-label="`第${index + 1}段每月定投金额`" @input="stage.amt = $event.target.value">
              <span class="u">元</span>
              <button class="x" type="button" title="删除" :aria-label="`删除第${index + 1}个时间段`" @click="stages.splice(index, 1)">✕</button>
            </div>
          </div>
          <p class="stage-chain" id="stage_chain">{{ projection.stDesc }}</p>
        </div>
      </div>
    </details>

    <!-- 参数持久化 -->
    <div class="optrow" style="margin-top:14px; padding-top:12px; border-top:1px solid var(--gridline)">
      <input type="checkbox" id="k_save" v-model="s.save">
      <label for="k_save">记住这次输入（保存在本浏览器，下次打开自动恢复）</label>
      <button class="btn" id="b_share" @click="storage.share" type="button" style="margin-left:auto">{{ copied ? '已复制' : '复制分享链接' }}</button>
      <button class="btn" id="b_reset" @click="reset" type="button">清空恢复默认</button>
    </div>
    <p class="note" id="share-note" aria-live="polite">{{ shareNote }}</p>
  </div>
</template>
