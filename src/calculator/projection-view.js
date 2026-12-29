import { downloadCsv } from '../core/csv-export.js';
import { drawProjectionChart } from './projection-chart.js';
import { yuan } from './chart-utils.js';
import { IDX } from './market-data.js';
import { ymLabel } from '../core/calendar.js';
import { formatContribution } from './format.js';

export function createProjectionView({ compute, readVal, idxKey }, mixWeights, listen) {
  /* ---------------- 图表 ---------------- */
  const cbox = document.getElementById('cbox');
  const chartElements = { cbox, svg: document.getElementById('svg'), tip: document.getElementById('tip') };
  function drawChart(d) {
    drawProjectionChart(d, lockedPlanA, chartElements);
  }

  /* ---------------- 表格 / 回撤 / 概要 ---------------- */
  function drawTable(d) {
    var b = document.getElementById("tbody"), h = "";
    d.pts.forEach(function (p) {
      // 有支出时看月收益盖不盖得住月支出，没支出时看年收益超没超过当年投入
      var annual = p.val * d.net,
          yearIn = p.inYear,
          spending = d.stop > 0 && p.y >= d.stop && d.spend > 0,
          good = spending ? d.spendAt(p.y * 12) <= p.val * d.mrate : (yearIn > 0 && annual > yearIn);
      var yLbl = p.y === 0 ? "起始" : "第 " + p.y + " 年" +
        (d.startAbs != null ? "（" + ymLabel(d.startAbs, p.y * 12 - 1) + "）" : "");
      h += "<tr><td>" + yLbl + "</td><td>" +
        yuan(p.prin) + "</td><td>" + yuan(p.val - p.prin + p.drawn) + "</td><td>" +
        yuan(p.val) + "</td><td>" + yuan(p.inYear) + "</td><td>" +
        (p.outYear ? "−" + yuan(p.outYear) : "—") + '</td><td' +
        (good ? ' class="up"' : spending ? ' class="down"' : "") + ">" +
        yuan(annual) + "</td></tr>";
    });
    b.innerHTML = h;
  }

  // 导出 CSV:年度表格原样导出,数字是元(不带「万」)。开头的 BOM 是给 Excel 认 UTF-8 中文用的
  listen(document.getElementById("b_csv"), "click", function () {
    var d = compute(), rows = [["年份", "年月", "累计本金", "投资收益", "账户市值", "当年投入", "当年支取", "年收益（停投）"]];
    d.pts.forEach(function (p) {
      rows.push([p.y === 0 ? "起始" : "第" + p.y + "年",
        p.y > 0 && d.startAbs != null ? ymLabel(d.startAbs, p.y * 12 - 1) : "",
        p.prin, p.val - p.prin + p.drawn, p.val, p.inYear, p.outYear, p.val * d.net
      ].map(function (v) { return typeof v === "number" ? Math.round(v) : v; }));
    });
    downloadCsv("定投测算-" + IDX[idxKey()].name + "-" + d.yrs + "年.csv", rows);
  });

  function drawDrawdown(d) {
    var last = d.pts[d.pts.length - 1], box = document.getElementById("dd"), h = "";
    [0.20, 0.35, 0.50].forEach(function (dd) {
      var after = last.val * (1 - dd), diff = after - last.prin, ok = diff >= 0;
      h += '<div class="dd-item"><div class="k">回撤 ' + (dd * 100) + "%</div>" +
        '<div class="v">' + yuan(after) + "</div>" +
        '<div class="m ' + (ok ? "up" : "down") + '">' +
        (ok ? "仍高于本金 " : "低于本金 ") + yuan(Math.abs(diff)) + "</div></div>";
    });
    box.innerHTML = h;
  }

  function drawStop(d) {
    var card = document.getElementById("stopcard");
    if (!d.stop || d.stop >= d.yrs) { card.classList.add("hidden"); return; }
    card.classList.remove("hidden");

    var at = d.pts[d.stop], last = d.pts[d.pts.length - 1],
        left = d.yrs - d.stop, rows;

    if (d.spend > 0) {
      // 支出能否被收益覆盖，决定账户是永续还是被吃空
      var firstSpend = d.spendAt(d.stop * 12), sus = d.sustain, gap = firstSpend - sus, over = gap > 0,
          endTxt, endSub;
      if (d.depleteM) {
        var dy = Math.ceil(d.depleteM / 12), dm = ((d.depleteM - 1) % 12) + 1;
        endTxt = "第 " + dy + " 年耗尽";
        endSub = "撑了 " + (dy - d.stop) + " 年零 " + (dm - 1) + " 个月";
      } else {
        endTxt = yuan(last.val);
        endSub = last.val >= at.val ? "比停投时还多 " + yuan(last.val - at.val)
                                    : "比停投时少 " + yuan(at.val - last.val);
      }
      document.getElementById("stoptitle").textContent = "停投之后：一边取钱花，一边靠复利";
      document.getElementById("stopnote").textContent =
        "第 " + d.stop + " 年末停止定投，取用首月取 " + yuan(firstSpend) +
        (d.spendInfl ? "，之后每年按通胀上调" : "，每月固定") + "，共模拟 " + left + " 年取用期。";
      rows = [
        ["停投时市值", yuan(at.val), "第 " + d.stop + " 年末", ""],
        ["每月可持续支取", yuan(sus), "取这个数，本金原地不动", ""],
        ["取用首月支出", yuan(firstSpend),
          over ? "首月超出收益 " + yuan(gap) : "首月支出不超过预期收益",
          over ? "down" : "up"],
        [d.depleteM ? "本金耗尽" : "期末市值", endTxt, endSub, d.depleteM ? "down" : ""],
        ["累计取出", yuan(d.drawn), "这 " + left + " 年一共花掉", ""]
      ];
    } else {
      document.getElementById("stoptitle").textContent = "停投之后，钱自己会长成什么样";
      document.getElementById("stopnote").textContent =
        "第 " + d.stop + " 年停止定投，此后一分钱不再投入，账户靠自身收益再走 " + left + " 年。";
      var grown = last.val - at.val;
      rows = [
        ["停投时市值", yuan(at.val), "第 " + d.stop + " 年末", ""],
        ["期末市值", yuan(last.val), "第 " + d.yrs + " 年末", ""],
        ["这 " + left + " 年纯复利增长", yuan(grown),
          at.val > 0 ? "未追加本金，长到 " + (last.val / at.val).toFixed(2) + " 倍" : "",
          grown >= 0 ? "up" : "down"],
        ["每月可持续支取", yuan(d.sustain), "从停投时起取这个数，本金不减", ""],
        ["若不停投", yuan(last.cont),
          "要多投 " + yuan(d.contPrin - last.prin) + "，期末多 " + yuan(last.cont - last.val), ""]
      ];
    }

    var h = "";
    rows.forEach(function (t) {
      h += '<div class="dd-item"><div class="k">' + t[0] + '</div><div class="v ' + t[3] +
           '">' + t[1] + '</div><div class="m">' + t[2] + "</div></div>";
    });
    document.getElementById("stopgrid").innerHTML = h;
  }

  function drawSummary(d) {
    var last = d.pts[d.pts.length - 1],
        gain = last.val - last.prin + d.drawn,   // 取出去的钱也是赚到的，要算进收益
        mult = last.prin > 0 ? last.val / last.prin : 0;

    document.getElementById("hero").textContent = yuan(last.val);
    document.getElementById("sticky_val").textContent = yuan(last.val);
    document.getElementById("sticky_idx").textContent = IDX[idxKey()].name;
    document.getElementById("herosub").textContent =
      "投入本金 " + yuan(last.prin) + "，" + (gain >= 0 ? "赚 " : "亏 ") + yuan(Math.abs(gain)) +
      (d.drawn > 0 ? "，已取出 " + yuan(d.drawn) : "") + "，历时 " + d.yrs + " 年";

    document.getElementById("t_prin").textContent = yuan(last.prin);
    document.getElementById("t_prin_m").textContent = d.stDesc
      ? "初始 " + yuan(d.lump) + " ＋ 分段定投" + (d.stop && d.stop < d.yrs ? "，投至第 " + d.stop + " 年" : "")
      : "初始 " + yuan(d.lump) + " ＋ 等效每月 " + formatContribution(d.mon) + " 元" +
        (d.stop && d.stop < d.yrs ? "，投至第 " + d.stop + " 年" : "");

    document.getElementById("t_gain").textContent = yuan(gain);
    document.getElementById("t_gain_m").textContent =
      "占期末市值 " + (last.val ? (gain / last.val * 100).toFixed(0) : 0) + "%";

    document.getElementById("t_mult").textContent = mult.toFixed(2) + "x";

    document.getElementById("t_bank").textContent = yuan(last.bank);
    document.getElementById("t_bank_m").textContent =
      "货基 1.5%，相差 " + yuan(last.val - last.bank);

    // 期末市值按通胀折回今天的购买力
    var real = last.val / Math.pow(1 + d.infl, d.yrs);
    document.getElementById("t_real").textContent = yuan(real);
    document.getElementById("t_real_m").textContent =
      d.infl > 0 ? "按 " + (d.infl * 100).toFixed(1) + "%/年 通胀，" + d.yrs + " 年后市值 " +
        yuan(last.val) + " ≈ 今天的 " + yuan(real) : "未设通胀率";
    if (d.drawn > 0) document.getElementById("t_real_m").textContent += "；另已取出 " + yuan(d.drawn);

  }
  function drawGuide(d) {
    var key = idxKey(), w = mixWeights(), pay = d.payAt(0);
    function split(amount) {
      return "纳指100 " + yuan(amount * w[0]) + "、标普500 " + yuan(amount * w[1]) + "、现金 " + yuan(amount * w[2]);
    }
    var text = key === "mix" ? w ? "首月投入 " + split(pay) + "。初始本金分为 " + split(d.lump) + "。" : "请先修正配置比例。"
      : "首月向 " + IDX[key].name + " 投入 " + yuan(pay) + "，初始本金 " + yuan(d.lump) + "。";
    if (d.stDesc) text += d.stDesc + "。";
    if (d.stop > 0 && d.stop < d.yrs) text += "第 " + d.stop + " 年末停投" + (d.spend > 0 ? "，取用首月 " + yuan(d.spendAt(d.stop * 12)) + (d.spendInfl ? "，以后每年随通胀上调" : "，每月固定") : "") + "。";
    document.getElementById("g_split").textContent = text;
  }
  /* ---------------- A/B 方案锁定对比 ---------------- */
  var lockedPlanA = null;
  var lockABtn = document.getElementById("b_lock_a"),
      clearABtn = document.getElementById("b_clear_a"),
      abCompareCard = document.getElementById("ab_compare"),
      abMeta = document.getElementById("ab_meta"),
      abGrid = document.getElementById("ab_grid"),
      legPlanA = document.getElementById("leg_plan_a");

  function describePlan(d) {
    return "本金 " + yuan(d.lump) + " · 月投 " + formatContribution(d.mon) + " 元 · " + d.yrs + " 年 · 预期 " +
      readVal("rate").toFixed(1) + "% · 费率 " + readVal("fee").toFixed(2) + "%";
  }
  function snapshotPlan(d) {
    var last = d.pts[d.pts.length - 1];
    return {
      label: describePlan(d),
      yrs: d.yrs,
      finalVal: last.val,
      prin: last.prin,
      gain: last.val - last.prin,
      realVal: last.val / Math.pow(1 + d.infl / 100, d.yrs),
      pts: d.pts.map(function (p) { return { y: p.y, val: p.val }; }),
    };
  }
  function drawPlanACompare(d) {
    if (!abCompareCard || !abGrid) return;
    if (!lockedPlanA) {
      abCompareCard.classList.add("hidden");
      if (clearABtn) clearABtn.classList.add("hidden");
      if (legPlanA) legPlanA.classList.add("hidden");
      if (lockABtn) lockABtn.textContent = "锁定为对照方案 A";
      return;
    }
    abCompareCard.classList.remove("hidden");
    if (clearABtn) clearABtn.classList.remove("hidden");
    if (legPlanA) legPlanA.classList.remove("hidden");
    if (lockABtn) lockABtn.textContent = "更新对照方案 A";
    var cur = snapshotPlan(d);
    if (abMeta) abMeta.textContent = "方案 A（已锁定）：" + lockedPlanA.label + " ｜ 当前方案 B：" + cur.label;
    function diffCell(title, bVal, aVal, showPct) {
      var diff = bVal - aVal;
      var cls = diff > 0.5 ? "up" : diff < -0.5 ? "down" : "";
      var sign = diff >= 0 ? "＋" : "−";
      var pctText = showPct && aVal > 0 ? "（" + sign + (Math.abs(diff) / aVal * 100).toFixed(1) + "%）" : "";
      return '<div class="dd-item"><div class="k">' + title + '</div><div class="v ' + cls + '">' +
        (Math.abs(diff) < 1 ? "持平" : sign + yuan(Math.abs(diff))) + pctText +
        '</div><div class="m">方案 A ' + yuan(aVal) + ' → 当前 B ' + yuan(bVal) + '</div></div>';
    }
    abGrid.innerHTML =
      diffCell("期末市值差（B − A）", cur.finalVal, lockedPlanA.finalVal, true) +
      diffCell("累计投入差（B − A）", cur.prin, lockedPlanA.prin, false) +
      diffCell("投资收益差（B − A）", cur.gain, lockedPlanA.gain, false) +
      diffCell("期末购买力差（B − A）", cur.realVal, lockedPlanA.realVal, true);
  }
  if (lockABtn) {
    listen(lockABtn, "click", function () {
      lockedPlanA = snapshotPlan(compute());
      render(compute());
    });
  }
  if (clearABtn) {
    listen(clearABtn, "click", function () {
      lockedPlanA = null;
      render(compute());
    });
  }
  function render(d) {
    drawSummary(d);
    drawPlanACompare(d);
    drawStop(d);
    drawDrawdown(d);
    drawTable(d);
    drawGuide(d);
    if (!document.getElementById('chartview').classList.contains('hidden')) drawChart(d);
  }
  return { render, drawChart, cbox };
}
