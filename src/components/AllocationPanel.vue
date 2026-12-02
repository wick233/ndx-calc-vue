<template>
  <!-- 配置比例：自定「组合」的成分比例，并把几种常见配比放进同一套方案并排回测（逻辑见 drawAlloc） -->
  <div class="card" id="sec-alloc" data-section>
    <h2>配置比例 · 钱在纳指、标普和现金之间怎么分</h2>
    <p class="note">填好比例就得到一个「组合」，可以像单个指数一样回测。下面的表把几种常见配比放进同一套方案里比。</p>
    <div class="optrow">
      <label for="n_mixn">纳指100</label>
      <input type="number" id="n_mixn" inputmode="decimal" min="0" max="100" step="any" value="60" required>
      <span class="unit">%</span>
      <label for="n_mixs">标普500</label>
      <input type="number" id="n_mixs" inputmode="decimal" min="0" max="100" step="any" value="30" required>
      <span class="unit">%</span>
      <span id="mixout" aria-live="polite"></span>
      <button class="btn" id="b_mix" type="button">用这个组合回测</button>
    </div>
    <div id="alloctbl" style="overflow-x:auto"></div>
    <p class="bt-note" id="allocnote"></p>
  </div>
</template>
