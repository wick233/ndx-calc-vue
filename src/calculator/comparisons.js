import { IDX, idxLabel } from './market-data.js';
import { yuan } from './chart-utils.js';
import { pctTxt } from './format.js';

export function createComparisons({ backtest, mixWeights, rebalTxt }, idxKey) {
  /* ---- 三个标的并排对比 ---- */
  function drawCmp(d, cur, curBt) {
    var prin = d.pts[d.pts.length - 1].prin;
    var pc = function (v) { return (v >= 0 ? "＋" : "−") + Math.abs(v * 100).toFixed(0) + "%"; };
    var tk = d.spend > 0 && d.stop > 0 && d.stop < d.yrs;      // 有「停投后每月取钱」的阶段:多一列耗尽概率
    var h = '<table><caption class="visually-hidden">三个标的在相同方案下的历史回测对比</caption><thead><tr><th scope="col">标的</th><th scope="col">数据起点</th><th scope="col">起点数</th><th scope="col">中位数结局</th><th scope="col">最惨</th><th scope="col">最好</th><th scope="col">亏损概率</th><th scope="col">途中最大浮亏</th>' +
            (tk ? '<th scope="col">途中耗尽概率</th>' : "") + "</tr></thead><tbody>";
    ["ndx", "spx", "qqq"].forEach(function (k) {
      var r = k === cur ? curBt : backtest(d, k, null, false, false);
      h += "<tr" + (k === cur ? ' style="font-weight:600"' : "") + "><td>" + IDX[k].name + "</td>";
      if (r.err) { h += '<td colspan="' + (tk ? 8 : 7) + '" style="text-align:left;font-family:var(--font-ui)">' + r.brief + "</td></tr>"; return; }
      // 显示的是期末市值;括号里的盈亏按「期末市值 + 途中取出」相对本金算
      var rel = function (val, tot) { return yuan(val) + "（" + pc(prin > 0 ? tot / prin - 1 : 0) + "）"; };
      h += "<td>" + r.data.start + "</td><td>" + r.count + "</td><td>" + rel(r.med, r.medTot) + "</td><td>" + rel(r.worst.val, r.worst.tot) +
           "</td><td>" + rel(r.best.val, r.best.tot) + "</td><td>" + pctTxt(r.lossPct) + "</td><td>" +
           (r.dipWorst.v < 0 ? pc(r.dipWorst.v) : "未跌破") + "</td>" + (tk ? "<td>" + pctTxt(r.ruin.pct) + "</td>" : "") + "</tr>";
    });
    document.getElementById("btcmp").innerHTML = h + "</tbody></table>";
    document.getElementById("btcmpnote").textContent =
      "同一套方案、同样的回测窗口、分红和汇率选项。括号里是相对本金的盈亏" + (tk ? "（已算上途中取出的钱）" : "") +
      "。各标的行情覆盖不同，选「最近 N 年的起点」也不一定完全同期；严格同期的配置对比见下方。";
  }

  function drawAlloc(d, curBt) {
    var w = mixWeights(), out = document.getElementById("mixout"), table = document.getElementById("alloctbl");
    document.getElementById("b_mix").disabled = !w;
    out.textContent = w ? "现金 " + parseFloat((w[2] * 100).toFixed(2)) + "%（注意：页面上方的期末市值按手填的预期年化算，不随这里的比例变，比例只影响历史回测）" :"请输入两项比例，合计须在 0～100% 之间";
    var configs = [{ name: "自定义", w: w }, { name: "全纳指", w: [1, 0, 0] },
      { name: "纳指80 / 标普20", w: [0.8, 0.2, 0] },
      { name: "纳指60 / 标普30 / 现金10", w: [0.6, 0.3, 0.1] },
      { name: "纳指40 / 标普40 / 现金20", w: [0.4, 0.4, 0.2] }];
    var h = '<table><caption class="visually-hidden">不同资产配置比例的历史回测对比</caption><thead><tr><th scope="col">配置</th><th scope="col">起点数</th><th scope="col">中位期末余额</th><th scope="col">亏损概率</th><th scope="col">年化 IRR 中位数</th><th scope="col">净值最大回撤</th></tr></thead><tbody>', sample;
    var results = new Map();
    configs.forEach(function (c) {
      var id = c.w && c.w.join(","), r = { err: true, brief: "比例无效" };
      if (id) {
        if (!results.has(id)) results.set(id, c.name === "自定义" && idxKey() === "mix" ? curBt : backtest(d, "mix", c.w, false));
        r = results.get(id);
      }
      h += "<tr><td>" + c.name + "</td>";
      if (r.err) { h += '<td colspan="5">' + r.brief + "</td></tr>"; return; }
      sample = r;
      h += "<td>" + r.count + "</td><td>" + yuan(r.med) + "</td><td>" + pctTxt(r.lossPct) + "</td><td>" +
        (r.irr ? (r.irr.med * 100).toFixed(2) + "%" : "无法确定") + "</td><td>" + (r.ddWorst.v * 100).toFixed(1) + "%</td></tr>";
    });
    table.innerHTML = h + "</tbody></table>";
    document.getElementById("allocnote").textContent = "所有配置使用纳指和标普的共同月份、相同起点与投入取款计划。" + rebalTxt() + "，股票部分扣除所填年费率，现金按年化 1.5% 计算。现金以所选计价货币持有，不计交易费、税费或再平衡成本。" +
      (sample ? "共同数据 " + sample.data.start + "～" + sample.data.end + "，起投范围 " + idxLabel(sample.data.start, sample.minS) + "～" + idxLabel(sample.data.start, sample.maxS) + "。" : "当前数据不足以覆盖设定年限。") +
      "上方固定利率投影使用手填的整体预期年化。落地时降低再平衡频率会与此模拟产生差异。";
  }
  return { drawCmp, drawAlloc };
}
