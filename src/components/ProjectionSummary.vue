<script setup>
import MetricHelp from './MetricHelp.vue';
</script>

<template>
  <!-- 结果 -->
  <div class="card" id="herocard">
    <div class="card-head" style="margin-bottom:4px">
      <div class="k" style="font-size:12px;color:var(--text-secondary)">期末账户市值<MetricHelp metric="balance" /></div>
      <div class="head-tools">
        <button class="btn" id="b_lock_a" type="button">锁定为对照方案 A</button>
        <button class="btn hidden" id="b_clear_a" type="button">清除对照 A</button>
      </div>
    </div>
    <div class="hero-val" id="hero">—</div>
    <p class="hero-sub" id="herosub"></p>
    <p class="hero-sub" id="herohist"></p>
  </div>

  <!-- A/B 方案锁定对比卡（锁定方案 A 后显示） -->
  <div class="card hidden" id="ab_compare">
    <h2>A/B 方案对比</h2>
    <p class="note" id="ab_meta"></p>
    <div class="dd" id="ab_grid"></div>
  </div>

  <div class="tiles">
    <div class="tile">
      <div class="k"><span class="swatch" style="background:var(--series-1)"></span>累计投入本金<MetricHelp metric="principal" /></div>
      <div class="v" id="t_prin">—</div><div class="m" id="t_prin_m"></div>
    </div>
    <div class="tile">
      <div class="k"><span class="swatch" style="background:var(--series-2)"></span>投资收益<MetricHelp metric="gain" /></div>
      <div class="v" id="t_gain">—</div><div class="m" id="t_gain_m"></div>
    </div>
    <div class="tile">
      <div class="k">本金倍数<MetricHelp metric="multiple" /></div>
      <div class="v" id="t_mult">—</div><div class="m">期末市值 ÷ 累计本金</div>
    </div>
    <div class="tile">
      <div class="k">同样的钱存银行</div>
      <div class="v" id="t_bank">—</div><div class="m" id="t_bank_m"></div>
    </div>
    <div class="tile">
      <div class="k">期末购买力（按通胀折现）<MetricHelp metric="real" /></div>
      <div class="v" id="t_real">—</div><div class="m" id="t_real_m"></div>
    </div>
  </div>
</template>
