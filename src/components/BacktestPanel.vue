<script setup>
import MetricHelp from './MetricHelp.vue';
</script>

<template>
  <!-- 历史回测：把方案放到真实行情里 -->
  <div class="card" id="sec-backtest" data-section>
    <h2 id="backtest-title">历史回测 · 同样的方案放在真实行情里</h2>
    <div class="bt-opt">
      <div class="ctrl">
        <label for="s_btidx">标的（与页头同步）</label>
        <div class="row">
          <select id="s_btidx">
            <option value="ndx" selected>纳斯达克100</option>
            <option value="spx">标普500</option>
            <option value="qqq">QQQ</option>
            <option value="mix">组合（配置比例见下方）</option>
          </select>
        </div>
      </div>
      <div class="ctrl">
        <label for="s_btwin">回测窗口</label>
        <div class="row">
          <select id="s_btwin">
            <option value="0">全部历史（自数据起点）</option>
            <option value="30">最近 30 年的起点</option>
            <option value="20" selected>最近 20 年的起点</option>
            <option value="10">最近 10 年的起点</option>
          </select>
        </div>
      </div>
      <div class="ctrl">
        <label for="s_btdiv">分红再投资</label>
        <div class="seg seg-full" data-sync-select="s_btdiv" role="group" aria-label="分红再投资">
          <button class="btn" type="button" data-val="1" aria-pressed="true">含分红</button>
          <button class="btn" type="button" data-val="0" aria-pressed="false">不含分红</button>
        </div>
        <select id="s_btdiv" class="visually-hidden" tabindex="-1" aria-hidden="true">
          <option value="1" selected>加回分红（按指数股息率近似）</option>
          <option value="0">不含分红（纯价格指数）</option>
        </select>
      </div>
      <div class="ctrl">
        <label for="s_btfx">汇率</label>
        <div class="seg seg-full" data-sync-select="s_btfx" role="group" aria-label="汇率">
          <button class="btn" type="button" data-val="0" aria-pressed="true">不计汇率</button>
          <button class="btn" type="button" data-val="1" aria-pressed="false">折人民币</button>
        </div>
        <select id="s_btfx" class="visually-hidden" tabindex="-1" aria-hidden="true">
          <option value="0" selected>不计汇率（按美元算涨跌）</option>
          <option value="1">计入汇率（折成人民币）</option>
        </select>
      </div>
      <div class="ctrl" id="rebal_ctrl">
        <label for="s_rebalance">组合再平衡</label>
        <div class="seg seg-full" data-sync-select="s_rebalance" role="group" aria-label="组合再平衡">
          <button class="btn" type="button" data-val="1" aria-pressed="true">按月</button>
          <button class="btn" type="button" data-val="3" aria-pressed="false">按季</button>
          <button class="btn" type="button" data-val="new" aria-pressed="false">仅新增</button>
        </div>
        <select id="s_rebalance" class="visually-hidden" tabindex="-1" aria-hidden="true">
          <option value="1" selected>每月恢复目标比例</option>
          <option value="3">每季度恢复目标比例</option>
          <option value="new">仅用新增资金调整比例</option>
        </select>
      </div>
    </div>
    <!-- 选中组合时就近显示当前权重摘要与直达按钮 -->
    <div class="bt-mixbar hidden" id="bt_mixbar">
      <span id="bt_mixbar_txt"></span>
      <a class="btn" href="#sec-alloc" style="text-decoration:none">调整配置比例</a>
    </div>
    <!-- 止盈对照：按规则卖出的方案，和「一直拿着」逐个窗口比（规则见 tpRule，计算在 backtest 里） -->
    <div class="optrow">
      <input type="checkbox" id="k_tp">
      <label for="k_tp">止盈对照：持仓浮盈达到</label>
      <input type="number" id="n_tpx" inputmode="decimal" min="5" max="500" step="5" value="50" aria-label="止盈触发浮盈百分比">
      <span class="unit">% 就卖出</span>
      <input type="number" id="n_tpy" inputmode="decimal" min="5" max="100" step="5" value="50" aria-label="止盈卖出持仓比例">
      <span class="unit">% 持仓 —— 每月看一次；卖出的钱转货基（1.5%/年）不再买回，剩余持仓成本重算，定投照常</span>
    </div>
    <!-- 回撤加仓对照：指数较窗口内高点回撤达到阈值时，当月定投金额按倍数加码 -->
    <div class="optrow">
      <input type="checkbox" id="k_dip">
      <label for="k_dip">回撤加仓对照：指数自高点回撤达</label>
      <input type="number" id="n_dipx" inputmode="decimal" min="5" max="80" step="5" value="15" aria-label="回撤触发百分比">
      <span class="unit">% 时，当月定投 ×</span>
      <input type="number" id="n_dipm" inputmode="decimal" min="1.1" max="5" step="0.1" value="2" aria-label="回撤加仓倍数">
      <span class="unit">倍 —— 每月收盘对比窗口内历史高点，停投后不触发</span>
    </div>
    <p class="bt-note" id="btmeta"></p>
    <p class="bt-err hidden" id="bterr" role="alert"></p>
    <div class="dd" id="btgrid"></div>
    <details class="method-box" id="bt_method">
      <summary>计算口径与数据说明</summary>
      <p class="bt-note" id="btnote" style="margin-top:6px"></p>
    </details>
    <details style="margin-top:10px">
      <summary style="cursor:pointer;font-size:12px;color:var(--text-secondary)">更多指标（年化收益率、净值回撤、跑赢预期、一次性投入与止盈对照）</summary>
      <p class="note">现金流年化收益率<MetricHelp metric="irr" /> · 净值最大回撤<MetricHelp metric="nav" /></p>
      <div class="dd" id="btgrid2"></div>
    </details>

    <!-- 三个代表性窗口的账户曲线（逻辑见 drawBtChart） -->
    <div id="btchart">
      <div class="optrow">
        <label><input type="checkbox" id="bt_show_one"> 显示一次性投入对照</label>
        <label><input type="checkbox" id="bt_show_tp"> 显示止盈对照</label>
        <label><input type="checkbox" id="bt_show_dip"> 显示回撤加仓对照</label>
      </div>
      <div class="chart-box" id="btbox">
        <div class="chart-scroll"><svg id="btsvg" role="img" aria-label="最好、中位、最惨三个历史窗口的账户市值曲线"></svg></div>
        <div class="tip" id="bttip"></div>
      </div>
      <div class="legend">
        <span><span class="swatch" style="width:14px;height:2px;border-radius:1px;background:var(--scenario-best)"></span>最好窗口</span>
        <span><span class="swatch" style="width:14px;height:2px;border-radius:1px;background:var(--scenario-mid)"></span>中位窗口</span>
        <span><span class="swatch" style="width:14px;height:2px;border-radius:1px;background:var(--scenario-worst)"></span>最惨窗口</span>
        <span><span class="swatch" style="width:14px;height:0;border-top:2px dashed var(--series-2);background:none"></span>一次性投入 / 止盈 / 回撤加仓对照（勾选后显示，同中位窗口起点）</span>
        <span><span class="swatch" style="width:14px;background:var(--series-2);opacity:.3"></span>中间一半窗口的范围（每年末的 25%～75% 分位）</span>
        <span><span class="swatch" style="width:14px;height:2px;border-radius:1px;background:var(--series-1)"></span>累计投入本金</span>
        <span><span class="swatch" style="width:14px;height:0;border-top:2px dashed var(--text-muted);background:none"></span>固定利率投影</span>
      </div>
    </div>

    <!-- 经典历史危机起点回放 & 水下回本耗时 -->
    <details id="btreplay_details" style="margin-top:18px" open>
      <summary style="cursor:pointer;font-size:13px;font-weight:600">经典历史危机起点回放 · 看看买在高点要熬多久回本</summary>
      <div class="optrow" style="margin-top:10px" id="btreplay_presets">
        <button class="btn" type="button" data-replay="2000-03">2000-03 互联网泡沫顶</button>
        <button class="btn" type="button" data-replay="2007-10">2007-10 次贷危机前</button>
        <button class="btn" type="button" data-replay="2020-02">2020-02 疫情熔断前</button>
        <button class="btn" type="button" data-replay="2021-11">2021-11 加息周期顶</button>
        <label style="display:inline-flex;align-items:center;gap:6px;margin-left:auto">
          <span>自选起点</span>
          <input type="month" id="d_replay" value="2021-11" aria-label="自选历史回放起点">
        </label>
      </div>
      <p class="bt-note" id="btreplay_meta"></p>
      <div class="dd" id="btreplay_grid"></div>
      <div class="chart-box" id="btreplay_box" style="margin-top:10px">
        <div class="chart-scroll"><svg id="btreplay_svg" role="img" aria-label="指定历史起点账户市值与累计本金回放曲线"></svg></div>
      </div>
      <div class="legend">
        <span><span class="swatch" style="width:14px;height:2px;border-radius:1px;background:var(--series-2)"></span>账户市值</span>
        <span><span class="swatch" style="width:14px;height:0;border-top:2px dashed var(--series-1);background:none"></span>累计投入本金</span>
        <span><span class="swatch" style="background:var(--critical);opacity:.2"></span>水下浮亏区间（市值低于累计本金）</span>
      </div>
    </details>

    <!-- 同一套方案放进三个标的（展开时懒计算，逻辑见 drawCmp） -->
    <details id="btcmp_details" style="margin-top:18px">
      <summary style="cursor:pointer;font-size:13px;font-weight:600">三个标的并排对比</summary>
      <div id="btcmp" style="overflow-x:auto"></div>
      <p class="bt-note" id="btcmpnote"></p>
    </details>
    <p class="bt-note" id="btsince"></p>
  </div>
</template>
