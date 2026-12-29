<template>
  <header>
    <h1 id="pagetitle">纳指定投收益计算器</h1>
    <div class="head-tools">
      <!-- 整页指数切换：标题、参考文案、回撤数字、历史回测一起换（逻辑见 syncIdx） -->
      <div class="seg" id="idxseg" role="group" aria-label="切换标的">
        <button class="btn" type="button" data-idx="ndx" aria-pressed="true">纳指100</button>
        <button class="btn" type="button" data-idx="spx" aria-pressed="false">标普500</button>
        <button class="btn" type="button" data-idx="qqq" aria-pressed="false">QQQ</button>
        <button class="btn" type="button" data-idx="mix" aria-pressed="false">组合</button>
      </div>
      <button class="btn" id="theme" type="button">切换深色</button>
      <a class="btn" href="/plans" style="text-decoration: none">定投提醒</a>
      <a class="btn" href="/goal" style="text-decoration: none">退休目标</a>
      <a class="btn" href="/market" style="text-decoration: none">行情</a>
      <a class="btn" href="/top100" style="text-decoration: none">Top100</a>
      <a class="btn" href="/qqq-frequency" style="text-decoration: none">频率对比</a>
    </div>
  </header>
  <p class="sub">按月复利计算。设定本金、定投金额和频率、预期年化与费率，查看投资结果。</p>
</template>
