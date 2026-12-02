<template>
  <!-- 结果 -->
  <div class="card" id="herocard">
    <div class="k" style="font-size:12px;color:var(--text-secondary)">期末账户市值</div>
    <div class="hero-val" id="hero">—</div>
    <p class="hero-sub" id="herosub"></p>
    <p class="hero-sub" id="herohist"></p>
  </div>

  <div class="tiles">
    <div class="tile">
      <div class="k"><span class="swatch" style="background:var(--series-1)"></span>累计投入本金</div>
      <div class="v" id="t_prin">—</div><div class="m" id="t_prin_m"></div>
    </div>
    <div class="tile">
      <div class="k"><span class="swatch" style="background:var(--series-2)"></span>投资收益</div>
      <div class="v" id="t_gain">—</div><div class="m" id="t_gain_m"></div>
    </div>
    <div class="tile">
      <div class="k">本金倍数</div>
      <div class="v" id="t_mult">—</div><div class="m">期末市值 ÷ 累计本金</div>
    </div>
    <div class="tile">
      <div class="k">同样的钱存银行</div>
      <div class="v" id="t_bank">—</div><div class="m" id="t_bank_m"></div>
    </div>
    <div class="tile">
      <div class="k">期末购买力（按通胀折现）</div>
      <div class="v" id="t_real">—</div><div class="m" id="t_real_m"></div>
    </div>
  </div>
</template>
