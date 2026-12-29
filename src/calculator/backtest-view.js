import { IDX, idxLabel } from './market-data.js';
import { yuan } from './chart-utils.js';
import { drawBacktestChart } from './backtest-charts.js';
import { pctTxt, pc1, formatContribution } from './format.js';
import { createComparisons } from './comparisons.js';
import { createReplay } from './replay.js';

export function createBacktestView(form, simulation, idxData, listen, signal) {
  const { s, idxKey, readVal, compute, goal, history } = form;
  const { mixData, mixWeights, rebalTxt, backtest, solveHistMon } = simulation;
  const { drawCmp, drawAlloc } = createComparisons(simulation, idxKey);
  const drawReplay = createReplay(form, listen, () => lastBtCtx);
  ["bt_show_one", "bt_show_tp", "bt_show_dip"].forEach(function (id) {
    listen(document.getElementById(id), "change", function () { drawBacktestSafe(compute()); });
  });

  /* ---- 回测曲线:最好 / 中位 / 最惨三个窗口的账户走势 ---- */
  var btSvg = document.getElementById("btsvg"), btBox = document.getElementById("btbox"),
      btTip = document.getElementById("bttip");
  function drawBtChart(d, bt, data) {
    drawBacktestChart(d, bt, data, { btSvg, btBox, btTip });
  }

  // 避免重任务阻塞主线程（INP 优化）：优先 scheduler.yield()，不支持时降级 setTimeout(0)
  function yieldToMain() {
    if (window.scheduler && typeof window.scheduler.yield === "function") return window.scheduler.yield();
    return new Promise(resolve => { yieldTimer = setTimeout(resolve, 0); });
  }

  var btCmpDetails = document.getElementById("btcmp_details"),
      btCmpDirty = false,
      lastBtCtx = null,
      btRunId = 0;

  if (btCmpDetails) {
    listen(btCmpDetails, "toggle", function () {
      if (btCmpDetails.open && btCmpDirty && lastBtCtx) {
        btCmpDirty = false;
        drawCmp(lastBtCtx.d, lastBtCtx.key, lastBtCtx.bt);
      }
    });
  }

  function updateMixBar(key) {
    var bar = document.getElementById("bt_mixbar"), txt = document.getElementById("bt_mixbar_txt");
    if (!bar || !txt) return;
    if (key !== "mix") { bar.classList.add("hidden"); return; }
    var w = mixWeights();
    bar.classList.remove("hidden");
    txt.innerHTML = w
      ? "当前组合权重：<b>纳指 " + pc1(w[0]) + "</b> · <b>标普 " + pc1(w[1]) + "</b> · <b>现金 " + pc1(w[2]) + "</b>"
      : "当前组合比例无效（纳指 + 标普须在 0～100% 之间）";
  }

  function drawBacktest(d) {
    var runId = ++btRunId;
    var grid = document.getElementById("btgrid"),
        note = document.getElementById("btnote"),
        errEl = document.getElementById("bterr"),
        since = document.getElementById("btsince"),
        stickyHist = document.getElementById("sticky_hist");
    var key = idxKey(), meta = key === "mix" ? mixData() : idxData(key);
    updateMixBar(key);
    var bt = backtest(d);
    lastBtCtx = { d: d, key: key, bt: bt };

    var metaText = "";
    if (meta && !meta.err) {      // 组合比例无效时 mixData 返回的是 {err},没有行情可描述
      metaText = "数据 " + meta.start + "～" + meta.end +
        (bt && !bt.err ? " · 滚动 " + bt.count + " 个 " + d.yrs + " 年窗口" : "") +
        " · " + (s.btdiv === "1" ? "含分红" : "不含分红") +
        (s.btfx === "1" ? " · 折人民币" : "") +
        (key === "mix" ? " · 再平衡：" + ({ "1": "每月", "3": "每季", "new": "仅新增" }[(s.rebalance) || "1"]) : "") +
        (meta.updated ? " · 更新 " + meta.updated : "");
      var age = meta.updated ? (Date.now() - Date.parse(meta.updated + "T00:00:00")) / 86400000 : Infinity;
      if (age > 100) metaText += " · 警告：数据超过 100 天未更新";
      if (meta.closes.length < 120) metaText += " · 警告：历史少于 10 年";
      for (var qi = 1; qi < meta.closes.length; qi++) {
        var ratio = meta.closes[qi] / meta.closes[qi - 1];
        if (!(ratio > 0) || ratio > 2 || ratio < 0.5) { metaText += " · 警告：单月变化超 ±50%，请核对数据"; break; }
      }
    }
    document.getElementById("btmeta").textContent = metaText;
    document.getElementById("btchart").classList.toggle("hidden", !bt || !!bt.err);
    if (!bt || bt.err) {
      grid.innerHTML = "";
      document.getElementById("btgrid2").innerHTML = "";
      document.getElementById("herohist").textContent = "";
      history.note = "";
      if (stickyHist) stickyHist.textContent = "";
      if (errEl) { errEl.textContent = bt ? bt.err : "回测数据未加载"; errEl.classList.remove("hidden"); }
      note.textContent = bt ? bt.err : "回测数据未加载";
      since.textContent = "";
      if (btCmpDetails && btCmpDetails.open) drawCmp(d, key, bt); else btCmpDirty = true;
      drawAlloc(d, bt);
      return;
    }
    if (errEl) { errEl.textContent = ""; errEl.classList.add("hidden"); }
    var prof = IDX[key], data = bt.data;
    var last = d.pts[d.pts.length - 1], prin = last.prin;
    // 相对本金的盈亏比,如 "＋18%" / "−6%"。传的是「期末市值 + 途中取出」:取出去花掉的钱也算回报
    function pct(v) {
      var d0 = prin > 0 ? v / prin - 1 : 0;
      return (d0 >= 0 ? "＋" : "−") + Math.abs(d0 * 100).toFixed(0) + "%";
    }
    // 设了停投后支出时,在盈亏后面注明取出了多少(前面的盈亏已经把它算进去了)
    function took(val, tot) { return tot - val >= 1 ? "（已算上取出的 " + yuan(tot - val) + "）" : ""; }
    var tiles = [
      ["中位数结局", yuan(bt.med), (bt.count === 1 ? "仅 1 个完整窗口；" : "相对本金；") + pct(bt.medTot) + took(bt.med, bt.medTot), bt.medTot >= prin ? "up" : "down", "scenario-mid"],
      ["最惨窗口", yuan(bt.worst.val), "起于 " + idxLabel(data.start, bt.worst.s) + "，" + pct(bt.worst.tot) + took(bt.worst.val, bt.worst.tot), "down", "scenario-worst"],
      ["最好窗口", yuan(bt.best.val), "起于 " + idxLabel(data.start, bt.best.s) + "，" + pct(bt.best.tot) + took(bt.best.val, bt.best.tot), "up", "scenario-best"],
      ["亏损概率", pctTxt(bt.lossPct), "共 " + bt.count + " 个起点，本金 " + yuan(prin) +
        (bt.ruin ? "；期末市值加上取出的钱仍不到本金才算亏" : ""), bt.lossPct > 0 ? "down" : "up"],
      ["途中最大浮亏", bt.dipWorst.v < 0 ? "−" + (-bt.dipWorst.v * 100).toFixed(0) + "%" : "未跌破本金",
        bt.dipWorst.v < 0 ? "起于 " + idxLabel(data.start, bt.dipWorst.s) + "；半数窗口至少亏过 " +
          (-bt.dipMed * 100).toFixed(0) + "%" : "所有窗口市值始终高于已投本金", bt.dipWorst.v < 0 ? "down" : "up"],
      ["跑赢预期(" + (readVal("rate") - readVal("fee")).toFixed(1) + "%)", bt.beatPct.toFixed(0) + "%",
        "对照固定利率投影 " + yuan(last.val) + (bt.ruin ? "（两边都算上取出的钱）" : ""), ""],
    ];
    var irrText = function (v) { return v == null ? "无法确定" : (v * 100).toFixed(2) + "%"; };
    tiles.push(["现金流年化收益率", bt.irr ? irrText(bt.irr.med) : "无法确定",
      "最好窗口 " + irrText(bt.best.irr) + "，代表性中位窗口 " + irrText(bt.medWindowIRR) + "，最惨窗口 " + irrText(bt.worst.irr) +
      "；主值为 " + (bt.irr ? bt.irr.count : 0) + "/" + bt.count + " 个可计算窗口的 IRR 中位数", ""]);
    tiles.push(["净值最大回撤", (bt.ddWorst.v * 100).toFixed(1) + "%",
      "所有窗口里最深的一次（最早出现在起投于 " + idxLabel(data.start, bt.ddWorst.s) + " 的窗口，不是下跌开始的月份）；排除追加投入和取款影响，按月末净值计算", "down"]);
    // 设了停投后支出:最要紧的是钱会不会在期满前被取空,紧跟在「亏损概率」后面
    if (bt.ruin) tiles.splice(4, 0, ["途中耗尽概率", pctTxt(bt.ruin.pct),
      bt.ruin.n ? bt.ruin.n + " 个窗口没撑到期满；最早在第 " + Math.ceil(bt.ruin.first.m / 12) + " 年取空（起于 " +
                  idxLabel(data.start, bt.ruin.first.s) + "）"
                : "取用首月 " + yuan(d.spendAt(d.stop * 12)) + (d.spendInfl ? "，以后随通胀递增" : "，每月固定") + "，所有窗口都撑到了期满",
      bt.ruin.n ? "down" : "up"]);
    var h = "";
    if (bt.one) tiles.push(["若一次性投入", bt.one.winPct.toFixed(0) + "% 窗口更优",
      "假设第一天就有全部 " + yuan(prin) + " 并一次投入（靠每月收入定投的人做不到）；中位数 " + yuan(bt.one.med) + "，途中最大浮亏 −" + (-bt.one.dip * 100).toFixed(0) + "%", ""]);
    if (bt.tp) {
      var pn = function (v) { return parseFloat((v * 100).toFixed(1)) + "%"; };
      tiles.push(["若按规则止盈", bt.tp.winPct.toFixed(0) + "% 窗口更优",
        "浮盈达 " + pn(bt.tp.x) + " 卖 " + pn(bt.tp.y) + "，对比一直拿着；中位数 " + yuan(bt.tp.med) + "，途中最大浮亏 −" +
        (-bt.tp.dip * 100).toFixed(0) + "%，" + bt.tp.hitPct.toFixed(0) + "% 的窗口触发过", ""]);
    }
    if (bt.dipBuy) {
      var pd = function (v) { return parseFloat((v * 100).toFixed(1)) + "%"; };
      var irrTxt = bt.dipBuy.irrMed !== null
        ? "，年化 IRR 中位数 " + (bt.dipBuy.irrMed * 100).toFixed(2) + "%" +
          (bt.dipBuy.irrWinPct !== null ? "（" + bt.dipBuy.irrWinPct.toFixed(0) + "% 窗口 IRR 更高）" : "")
        : "";
      tiles.push(["若按回撤加仓", bt.dipBuy.winPct.toFixed(0) + "% 窗口市值更高",
        "回撤达 " + pd(bt.dipBuy.x) + " 时定投 ×" + parseFloat(bt.dipBuy.m.toFixed(2)) + "；中位市值 " + yuan(bt.dipBuy.med) +
        "（中位累计投入 " + yuan(bt.dipBuy.medCost) + "）" + irrTxt + "，途中最大浮亏 −" +
        (-bt.dipBuy.dip * 100).toFixed(0) + "%，" + bt.dipBuy.hitPct.toFixed(0) + "% 的窗口触发过", ""]);
    }
    // 主区只放最要紧的几格,其余收进「更多指标」
    var MAIN = ["中位数结局", "最惨窗口", "最好窗口", "亏损概率", "途中耗尽概率", "途中最大浮亏"], h2 = "";
    tiles.forEach(function (t) {
      var cell = '<div class="dd-item ' + (t[4] || "") + '"><div class="k">' + t[0] + '</div><div class="v ' + t[3] + '">' +
           t[1] + '</div><div class="m">' + t[2] + "</div></div>";
      if (MAIN.indexOf(t[0]) >= 0) h += cell; else h2 += cell;
    });
    grid.innerHTML = h;
    document.getElementById("btgrid2").innerHTML = h2;
    // 把回测结论带回页面上半部分及吸顶条:固定利率算出的大数字旁边,放上历史行情里的实际结局
    document.getElementById("herohist").textContent = "同一方案放进" + prof.name + "的历史行情：中位数 " + yuan(bt.med) +
      "，最惨 " + yuan(bt.worst.val) + "；" + bt.beatPct.toFixed(0) + "% 的历史窗口超过了上面这个数。详见下方历史回测。";
    if (stickyHist) stickyHist.textContent = "· 历史中位 " + yuan(bt.med) + "（最惨 " + yuan(bt.worst.val) + "）";
    drawBtChart(d, bt, data);
    drawReplay(d, key, data);
    note.textContent = "把上方整套方案（本金、分段/递增、停投、费率）原样放进 " + data.start + " 以来的" + prof.full +
      "（数据至 " + data.end +
      (key === "mix" ? "，使用共同月份、" + rebalTxt() : key === "qqq" ? "，数据更新于 " + data.updated :
        data.live ? "，本次打开页面时从东方财富实时获取" :
        data.ext ? "，每日自动更新" + (data.updated ? "，最近更新 " + data.updated : "") : "，内置快照") + "），" +
      // 写出实际的起投月份范围:「最近 N 年」指的是最晚的那 N 年起点,而最晚的起点本身要留够投资年限
      (bt.winYrs && bt.minS > 0 ? "起投月份只取最近的 " + bt.winYrs + " 年：" : "起投月份 ") +
      idxLabel(data.start, bt.minS) + " ~ " + idxLabel(data.start, bt.maxS) +
      "（再晚开始就凑不满 " + d.yrs + " 年），各投满 " + d.yrs + " 年，滚动共 " + bt.count + " 个起点。" + (key === "qqq"
        ? (bt.divOn ? "使用含分红再投资的复权收盘价。" : "使用拆股调整收盘价，不含分红。")
        : key === "mix" ? "股票部分按所选分红与费率计算，现金按年化 1.5% 计算，不含交易成本。"
        : "分红" + (bt.divOn ? "按 " + (prof.yld * 100).toFixed(1) + "%/年 加回" : "未计") +
          "（" + prof.name + "长期股息率约 " + (prof.yld * 100).toFixed(1) + "%）；价格为真值，误差主要来自分红估计与费率近似。" +
          (bt.divOn ? "股息率用的是近年水平，早年实际更高，所以越早起投的窗口越被低估。" : ""));
    if (bt.fxOn) note.textContent += "已计入汇率：每月点位先按当月美元兑人民币汇率折成人民币，再算涨跌；汇率只从 1994 年并轨算起（更早的官方汇率与市场价脱节），所以数据起点最早是 1994-01。";
    if (bt.ruin) note.textContent += "设了停投后每月支出：格子里的大数字是期末账户里还剩多少；盈亏、亏损概率和排名按「期末市值＋途中取出的钱」算——取出去花掉的也是这套方案挣到的。";
    note.textContent += "「途中最大浮亏」是持有期间账户市值相对已投入本金的最低点" +
      (bt.ruin ? "（只算开始取钱之前）" : "") + "——期末赚钱的窗口，中途也可能深度被套。";
    note.textContent += "现金流年化按月末投入、实际取款与期末余额计算，现金流多次变号时不报告 IRR。分位带按每年末全部窗口的账户余额计算。图上的一次性和止盈曲线沿用中位窗口的起点。";
    since.textContent = key === "mix" ? "组合整体预期年化用于上方固定利率投影，可自行调整。历史回测使用下方设置的实际权重。" : key === "spx"
      ? "提示：同一起点上标普500 的结局比纳指温和（波动小、回撤浅），代价是长期收益也低一截——来回切一下这两个选项，就是「波动换收益」的直观版本。"
      : "提示：「最惨窗口」基本都是 1999–2001、2007、2021 这类山顶起投——同一起点差异比想象的大得多，定投的意义正是摊平它。";
    since.textContent += " 另外要记住：这里只用了美股过去几十年的行情，它是同期全球表现最好的市场之一，未来不一定重现。";

    // 次级重计算分片让出主线程：先完成主回测与图表绘制，再依次算目标历史达标率、配比表、折叠对比表
    yieldToMain().then(function () {
      if (runId !== btRunId) return;
      const goalAmt = goal.value.amount;
      if (goalAmt > 0) {
        var histGoal = backtest(Object.assign({}, d, { goalTarget: goalAmt }), key, null, false, false);
        var probText = !histGoal.err
          ? "\n按等效每月投入 " + formatContribution(d.mon) + " 元，历史滚动窗口中期末账户余额达标 " +
            pctTxt(histGoal.goalPct).replace("&lt;", "<").replace("&gt;", ">") + "（" + histGoal.count + " 个窗口；非未来概率）。"
          : "\n" + histGoal.err;
        history.probability = probText;
        var hm = solveHistMon(goalAmt, key);
        history.note = hm == null ? "" : hm === 0
          ? "换成历史行情来算（" + prof.name + "）：不用再每月定投，也有一半以上的历史窗口期末达标。"
          : "换成历史行情来算（" + prof.name + "，选项同下方回测）：每月约需投 " + hm.toLocaleString("zh-CN") +
            " 元，才有一半的历史窗口期末达标。和上面按预期年化算出的金额差得多，就说明预期年化填得偏乐观或偏保守。";
      } else {
        history.note = "";
      }
      return yieldToMain();
    }).then(function () {
      if (runId !== btRunId) return;
      drawAlloc(d, bt);
      if (btCmpDetails && btCmpDetails.open) {
        btCmpDirty = false;
        drawCmp(d, key, bt);
      } else {
        btCmpDirty = true;
      }
    });
  }
  var btDrawn = false, btTimer = null;
  // 回测是最复杂的一块,还依赖每天自动生成的数据文件:它万一出错,只在回测卡片里报出来,
  // 不连累上面的汇总、图表和表格
  function drawBacktestSafe(d) {
    try { drawBacktest(d); }
    catch (e) {
      document.getElementById("btgrid").innerHTML = "";
      document.getElementById("btchart").classList.add("hidden");
      document.getElementById("btnote").textContent =
        "回测这一块出错了（" + (e && e.message ? e.message : e) + "），上面的测算结果不受影响。";
      if (window.console && console.error) console.error(e);
    }
  }

  let yieldTimer;
  function invalidate() {
    ++btRunId;
    clearTimeout(btTimer);
    clearTimeout(yieldTimer);
  }
  signal.addEventListener('abort', invalidate, { once: true });
  function schedule(d) {
    invalidate();
    history.note = history.probability = '';
    if (!btDrawn) { btDrawn = true; drawBacktestSafe(d); }
    else btTimer = setTimeout(() => drawBacktestSafe(d), 120);
  }
  function redraw() {
    if (lastBtCtx && lastBtCtx.bt && !lastBtCtx.bt.err) {
      drawBtChart(lastBtCtx.d, lastBtCtx.bt, lastBtCtx.bt.data);
      drawReplay(lastBtCtx.d, lastBtCtx.key, lastBtCtx.bt.data);
    }
  }
  return { schedule, redraw };
}
