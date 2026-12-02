<template>
  <!-- 滚过核心结果卡后浮现：实时显示市值、历史中位数与章节快捷导航 -->
  <div class="sticky-bar" id="stickybar" aria-hidden="true">
    <div class="sticky-inner">
      <div class="sticky-metrics">
        <span class="sticky-idx" id="sticky_idx">纳指100</span>
        <span class="sticky-val" id="sticky_val">—</span>
        <span class="sticky-hist" id="sticky_hist"></span>
      </div>
      <nav class="sticky-nav" aria-label="页面章节快捷跳转">
        <a href="#sec-params">参数</a>
        <a href="#sec-chart">曲线</a>
        <a href="#sec-backtest">回测</a>
        <a href="#sec-alloc">配比</a>
        <a href="#sec-guide">指南</a>
      </nav>
    </div>
  </div>
</template>
