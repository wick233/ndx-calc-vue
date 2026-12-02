<template>
  <!-- 停投之后：只在设了停投年份时出现 -->
  <div class="card hidden" id="stopcard">
    <h2 id="stoptitle">停投之后，钱自己会长成什么样</h2>
    <p class="note" id="stopnote"></p>
    <div class="dd" id="stopgrid"></div>
  </div>

  <!-- 回撤情景 -->
  <div class="card">
    <h2>如果期末正好碰上下跌</h2>
    <p class="note" id="ddnote">纳指历史最大回撤：2000–2002 年 −83%，2008 年 −54%，2022 年 −33%。取钱的时点由不了你，所以这一行值得看。</p>
    <div class="dd" id="dd"></div>
  </div>
</template>
