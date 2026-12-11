import { absIndexOf, ymLabel, endAbs } from './core/calendar.js';
import { fxApply, buildMixData, runBacktest, btPath, btMixPath, backtestSpecificStart } from './core/backtest.js';
import { NDX_START, NDX_END, NDX_CLOSE, SPX_START, SPX_END, SPX_CLOSE } from './data/fallback.js';
import { buildMixPlanDraft, storePlanDraft, consumeCalcDraft } from './data/market-plan.js';

// 过渡层：Vue 管理页面结构；尚未迁移的交互与图表在组件挂载后初始化。
export function mountCalculator() {

  /* ---------------- 数值格式 ---------------- */
  function yuan(v) {
    var s = v < 0 ? "-" : "", a = Math.abs(v);
    if (a >= 1e8) return s + (a / 1e8).toFixed(2) + " 亿";
    if (a >= 1e4) return s + (a / 1e4).toFixed(a >= 1e6 ? 0 : 1) + " 万";
    return s + Math.round(a).toLocaleString("zh-CN") + " 元";
  }
  function axisFmt(v) {
    var a = Math.abs(v);
    if (a >= 1e8) return (v / 1e8).toFixed(1) + "亿";
    if (a >= 1e4) return Math.round(v / 1e4) + "万";
    return String(Math.round(v));
  }
  // 概率类的百分比(拼进 innerHTML 用,所以尖括号是转义过的):不到 1% 但不是 0 时写「<1%」,
  // 免得出现「0%」后面却跟着「有 3 个窗口」;接近但没到 100% 同理
  function pctTxt(p) { return p > 0 && p < 1 ? "&lt;1%" : p > 99 && p < 100 ? "&gt;99%" : p.toFixed(0) + "%"; }
  // 带正负号、一位小数的百分比,如「＋9.1%」「−3.4%」(年化收益率用)
  function pctS(v) { return (v >= 0 ? "＋" : "−") + Math.abs(v * 100).toFixed(1) + "%"; }
  // 比例:最多一位小数、不带多余的 0,如「60%」「33.3%」
  function pc1(v) { return parseFloat((v * 100).toFixed(1)) + "%"; }

  /* ---------------- 输入绑定（数字框 ↔ 滑块） ---------------- */
  var FIELDS = ["lump", "mon", "rate", "fee", "yrs", "stop", "spend"];
  var el = {};
  FIELDS.forEach(function (k) {
    el[k] = { n: document.getElementById("n_" + k), r: document.getElementById("r_" + k) };
  });
  // 无滑块的简单控件:统一走 text/value 存取
  var SIMPLE = {
    start: document.getElementById("d_start"),
    frequency: document.getElementById("s_frequency"),
    infl: document.getElementById("n_infl"),
    growth: document.getElementById("n_growth"),
    growthOn: document.getElementById("k_growth"),
    save: document.getElementById("k_save"),
    goal: document.getElementById("n_goal"),
    goalIncome: document.getElementById("n_goalincome"),
    goalReal: document.getElementById("k_goalreal"),
    btidx: document.getElementById("s_btidx"),
    btwin: document.getElementById("s_btwin"),
    btdiv: document.getElementById("s_btdiv"),
    btfx: document.getElementById("s_btfx"),
    rebalance: document.getElementById("s_rebalance"),
    tpOn: document.getElementById("k_tp"),
    tpx: document.getElementById("n_tpx"),
    tpy: document.getElementById("n_tpy"),
    dipOn: document.getElementById("k_dip"),
    dipx: document.getElementById("n_dipx"),
    dipm: document.getElementById("n_dipm"),
    spendInfl: document.getElementById("k_spendinfl"),
    mixn: document.getElementById("n_mixn"),
    mixs: document.getElementById("n_mixs"),
  };

  function readVal(k) {
    var raw = parseFloat(el[k].n.value);
    if (!isFinite(raw)) raw = 0;
    var lo = parseFloat(el[k].n.min), hi = parseFloat(el[k].n.max);
    return Math.min(hi, Math.max(lo, raw));
  }

  var frequencies = {
    monthly: { label: "每月", periods: 12 },
    weekly: { label: "每周", periods: 52 },
    daily: { label: "每交易日", periods: 252 },
  };
  var contribution = frequencies.monthly;
  var monthlyInputMax = Number(el.mon.n.max), monthlySliderMax = Number(el.mon.r.max);
  var monthlySliderStep = el.mon.r.step;
  function monthlyContribution() { return readVal("mon") * contribution.periods / 12; }
  function formatContribution(value) { return value.toLocaleString("zh-CN", { maximumFractionDigits: 2 }); }
  function syncContributionControls() {
    if (!Object.hasOwn(frequencies, SIMPLE.frequency.value)) SIMPLE.frequency.value = "monthly";
    contribution = frequencies[SIMPLE.frequency.value];
    el.mon.n.max = Math.floor(monthlyInputMax * 1200 / contribution.periods) / 100;
    el.mon.r.max = Math.floor(monthlySliderMax * 12 / contribution.periods);
    el.mon.r.step = contribution === frequencies.monthly ? monthlySliderStep : 1;
    el.mon.r.setAttribute("aria-label", contribution.label + "定投滑块");
  }
  SIMPLE.frequency.addEventListener("change", function () {
    var monthly = monthlyContribution();
    syncContributionControls();
    el.mon.n.value = Math.min(Number(el.mon.n.max), Math.round(monthly * 1200 / contribution.periods) / 100);
    el.mon.r.value = readVal("mon");
    render(); saveState();
  });

  FIELDS.forEach(function (k) {
    el[k].n.addEventListener("input", function () {
      // 滑块量程可能小于输入框量程；超出时滑块停在端点，不回写数字框
      el[k].r.value = Math.min(parseFloat(el[k].r.max), Math.max(parseFloat(el[k].r.min), readVal(k)));
      render(); saveState();
    });
    el[k].r.addEventListener("input", function () {
      el[k].n.value = el[k].r.value;
      render(); saveState();
    });
  });
  Object.keys(SIMPLE).forEach(function (k) {
    if (k === "frequency") return;
    var changed = function () { render(); saveState(); };
    var type = SIMPLE[k].type;
    SIMPLE[k].addEventListener(type === "select-one" || type === "checkbox" ? "change" : "input", changed);
    if (type !== "select-one" && type !== "checkbox") SIMPLE[k].addEventListener("change", changed);
  });

  /* ---------------- 参数持久化（localStorage） ---------------- */
  var MODEL_VERSION = 3;
  var SKEY = "qd_calc_state_v1",
      THEME_KEY = "qd_theme";      // 手动选的深/浅色;<head> 里那段早期脚本读的是同一个键
  function getState() {
    var s = { f: {}, s: {} };
    FIELDS.forEach(function (k) { s.f[k] = el[k].n.value; });
    Object.keys(SIMPLE).forEach(function (k) {
      s.s[k] = SIMPLE[k].type === "checkbox" ? SIMPLE[k].checked : SIMPLE[k].value;
    });
    s.stages = stages.map(function (x) { return { from: x.from, amt: x.amt }; });
    return s;
  }
  function saveState() {
    if (!SIMPLE.save.checked) return;
    try { localStorage.setItem(SKEY, JSON.stringify(getState())); } catch (e) { /* 无痕模式等,静默 */ }
  }
  // 分享链接:整套参数放在网址 # 后面(不经过服务器)。带参数打开时以链接为准,
  // 但不会覆盖对方浏览器里的存档——对方自己改了输入才会存。
  function shareRaw() {
    var m = /^#s=(.+)/.exec(location.hash);
    if (!m) return null;
    try { return decodeURIComponent(m[1]); } catch (e) { return null; }
  }
  function shareDataStamp() {
    var stamp = {};
    ["ndx", "spx", "qqq"].forEach(function (k) {
      var d = idxData(k);
      stamp[k] = d ? { start: d.start, end: d.end, updated: d.updated || null, source: d.source || (d.live ? "东方财富实时" : d.ext ? "静态数据文件(来源未记录)" : "内嵌快照") } : null;
    });
    var fx = window.FX_DATA;
    stamp.fx = fx ? { start: fx.start, end: fx.end, updated: fx.updated || null, source: fx.source || "来源未记录" } : null;
    return stamp;
  }
  document.getElementById("b_share").addEventListener("click", function () {
    var btn = this, snapshot = { v: MODEL_VERSION, state: getState(), data: shareDataStamp() };
    var url = location.origin + location.pathname + "#s=" + encodeURIComponent(JSON.stringify(snapshot));
    function done() {
      btn.textContent = "已复制";
      document.getElementById("share-note").textContent = "分享链接已复制到剪贴板，发送给他人打开即可复现当前参数。";
      setTimeout(function () { btn.textContent = "复制分享链接"; }, 1500);
    }
    if (navigator.clipboard && navigator.clipboard.writeText)
      navigator.clipboard.writeText(url).then(done, function () { window.prompt("复制这个链接：", url); });
    else window.prompt("复制这个链接：", url);
  });
  // 隐藏的 <select> 与可视化分段按钮双向同步，确保既有状态保存和回测逻辑无缝复用
  function syncSegControls() {
    Array.prototype.forEach.call(document.querySelectorAll("[data-sync-select]"), function (grp) {
      var sel = document.getElementById(grp.getAttribute("data-sync-select"));
      if (!sel) return;
      Array.prototype.forEach.call(grp.querySelectorAll("button[data-val]"), function (b) {
        b.setAttribute("aria-pressed", b.getAttribute("data-val") === sel.value ? "true" : "false");
      });
    });
  }
  Array.prototype.forEach.call(document.querySelectorAll("[data-sync-select]"), function (grp) {
    var sel = document.getElementById(grp.getAttribute("data-sync-select"));
    if (!sel) return;
    grp.addEventListener("click", function (e) {
      var b = e.target.closest("button[data-val]");
      if (!b || b.getAttribute("data-val") === sel.value) return;
      sel.value = b.getAttribute("data-val");
      syncSegControls();
      render(); saveState();
    });
  });

  // 把一份状态(getState 的格式,可以只有其中一部分字段)套到页面控件上。只改控件,不重算——调用方自己 render
  function applyState(s) {
    var f = s.f || {}, ss = s.s || {};
    SIMPLE.frequency.value = ss.frequency || "monthly";
    syncContributionControls();
    FIELDS.forEach(function (k) { if (k in f) el[k].n.value = f[k]; });
    syncStopRange();          // 「第几年停止定投」的上限跟着新的投资年限走,要赶在下面对齐滑块之前
    FIELDS.forEach(function (k) {
      el[k].r.value = Math.min(parseFloat(el[k].r.max), Math.max(parseFloat(el[k].r.min), readVal(k)));
    });
    Object.keys(SIMPLE).forEach(function (k) {
      if (k === "frequency" || !(k in ss)) return;
      if (SIMPLE[k].type === "checkbox") SIMPLE[k].checked = !!ss[k];
      else SIMPLE[k].value = ss[k];
    });
    syncSegControls();
    if (s.stages) {
      stages = s.stages.map(function (x) { return { id: ++stageSeq, from: x.from, amt: x.amt }; });
      renderStageRows();
    }
  }
  function loadState() {
    var raw = shareRaw();
    if (!raw) { try { raw = localStorage.getItem(SKEY); } catch (e) { return; } }
    if (!raw) return;
    try {
      var saved = JSON.parse(raw);
      if (saved && saved.v && saved.state) {
        applyState(saved.state);
        var changed = saved.v !== MODEL_VERSION;
        var oldData = saved.data || {};
        ["ndx", "spx", "qqq", "fx"].forEach(function (k) {
          var now = shareDataStamp()[k], was = oldData[k];
          // 只比数据截止月份:更新日期每天都变,比它等于每次都提示
          if (!was || !now || was.end !== now.end) changed = true;
        });
        if (changed) document.getElementById("share-note").textContent = "分享参数已恢复；模型版本或行情数据与生成链接时不同，历史回测结果可能变化。链接不包含行情文件。";
      } else applyState(saved); // 兼容旧版仅含参数的分享链接与本地存档
    } catch (e) { /* 存档坏了就用默认值 */ }
  }
  // 清空恢复默认：通过原生模态 <dialog> 二次确认，防误触丢失参数与分段
  function performReset() {
    try { localStorage.removeItem(SKEY); localStorage.removeItem(THEME_KEY); } catch (e) {}   // 深/浅色也回到跟随系统
    try { history.replaceState(null, "", location.pathname); } catch (e) {}   // 去掉分享参数,否则刷新又恢复回来
    location.reload();
  }
  var resetDlg = document.getElementById("reset_dlg");
  document.getElementById("b_reset").addEventListener("click", function () {
    if (resetDlg && typeof resetDlg.showModal === "function") resetDlg.showModal();
    else if (window.confirm("确认清空并恢复默认？这会清除本浏览器保存的所有参数与分段定投。")) performReset();
  });
  if (resetDlg) {
    resetDlg.addEventListener("close", function () {
      var val = resetDlg.returnValue;
      resetDlg.returnValue = "";
      if (val === "confirm") performReset();
    });
    // 为尚不支持 closedby="any" 的浏览器（如 Safari）补充轻点遮罩关闭兜底
    if (!("closedBy" in HTMLDialogElement.prototype)) {
      var outside = function (e) {
        var r = resetDlg.getBoundingClientRect();
        return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
      };
      var pressedOut = false;
      resetDlg.addEventListener("pointerdown", function (e) { pressedOut = outside(e); });
      resetDlg.addEventListener("pointerup", function (e) { if (pressedOut && outside(e)) resetDlg.close(); });
    }
  }

  /* ---- 预设场景 ----
     一键填入一套典型方案。只动「投多少、投多久、怎么取」这几项,标的、收益率、费率、回测选项保持原样;
     点之前先把当前输入存一份,「撤销」可以原样恢复。 */
  var PRESET_BASE = { f: { stop: 0, spend: 0 },
                      s: { growthOn: false, goal: "", goalIncome: "", goalReal: false, spendInfl: false } };
  var PRESETS = {
    salary: { f: { lump: 0, mon: 3000, yrs: 10 } },
    raise:  { f: { lump: 0, mon: 3000, yrs: 20 }, s: { growthOn: true, growth: 5 } },
    goal:   { f: { lump: 100000, yrs: 15 }, s: { goal: 200 }, solve: true },    // 每月投多少由目标反推
    fire:   { f: { lump: 100000, mon: 5000, yrs: 40, stop: 20, spend: 10000 } },
  };
  var undoState = null, undoBtn = document.getElementById("b_undo");
  document.getElementById("presets").addEventListener("click", function (e) {
    var b = e.target.closest("button[data-preset]"), p = b && PRESETS[b.getAttribute("data-preset")];
    if (!p) return;
    undoState = getState();
    var st = { f: { mon: Math.round(monthlyContribution() * 100) / 100 }, s: {}, stages: [] }, k;
    for (k in PRESET_BASE.f) st.f[k] = PRESET_BASE.f[k];
    for (k in PRESET_BASE.s) st.s[k] = PRESET_BASE.s[k];
    for (k in p.f) st.f[k] = p.f[k];
    for (k in p.s) st.s[k] = p.s[k];               // 预设没有 s 这一项时,这个循环一次也不走
    applyState(st);
    render();
    if (p.solve) applyGoal(true);                  // 目标已经填好:按它反推出每月定投并填进去（保留预设前的撤销点）
    saveState();
    undoBtn.classList.remove("hidden");
  });
  undoBtn.addEventListener("click", function () {
    if (!undoState) return;
    applyState(undoState);
    undoState = null;
    undoBtn.classList.add("hidden");
    render(); saveState();
  });

  /* ---------------- 计算 ---------------- */
  // 停投年份的上限要跟着投资年限走，不能停在年限之外
  function syncStopRange() {
    var yrs = Math.round(readVal("yrs"));
    el.stop.n.max = yrs; el.stop.r.max = yrs;
    if (parseFloat(el.stop.n.value) > yrs) { el.stop.n.value = yrs; el.stop.r.value = yrs; }
  }

  /* ---------------- 日历工具 ---------------- */
  // "2026-09" -> 绝对月序号;非法输入返回 null
  /* ---- 分段定投 ----
     stages: [{id, from: 第几个自然年(1起)生效, amt: 该年起每月投入(0=停投)}]
     同一年重复时后面的段覆盖前面；没被任何段覆盖的年份沿用「每月定投」。 */
  var stageSeq = 0, stages = [];
  function stageList() {
    return stages
      .map(function (s) { return { y: Math.round(parseFloat(s.from)) || 0, amt: Math.max(0, parseFloat(s.amt) || 0) }; })
      .filter(function (s) { return s.y >= 1; })
      .sort(function (a, b) { return a.y - b.y; });
  }
  // （第 year 年的实际投入额由 compute 里的 baseAmt 统一计算，含递增）
  function stageDesc(mon, yrs, st, gOn, g) {
    if (!st.length && !gOn) return "";
    var bounds = [1], parts = [], beyond = st.length && st[0].y > yrs;
    st.forEach(function (s) { if (s.y >= 2) bounds.push(s.y); });
    bounds.push(yrs + 1);
    var amtOf = function (year) {
      var amt = null, y0 = 1;
      for (var i = 0; i < st.length; i++) { if (st[i].y <= year) { amt = st[i].amt; y0 = st[i].y; } else break; }
      if (amt === null) { amt = mon; y0 = 1; }
      return gOn && amt > 0 ? amt * Math.pow(1 + g, year - y0) : amt;
    };
    for (var i = 0; i < bounds.length - 1; i++) {
      var a = bounds[i], b = bounds[i + 1] - 1;
      if (b > yrs) b = yrs;
      if (a > yrs) break;
      var amt = amtOf(a);
      parts.push("第 " + a + (b > a ? "–" + b + " 年" : " 年") + " " + (amt > 0 ? Math.round(amt).toLocaleString("zh-CN") + " 元/月" : "停投"));
    }
    return (gOn ? "每年 +" + (g * 100).toFixed(1) + "% ；" : "") +
           "每月投入：" + parts.join("　→　") + (beyond ? "（有分段的起始年超出投资年限，暂不生效）" : "");
  }

  /* ---- 分段行的 DOM ---- */
  var stageRows = document.getElementById("stage_rows"),
      stageEmpty = document.getElementById("stage_empty"),
      stageChain = document.getElementById("stage_chain");
  function renderStageRows() {
    stageRows.innerHTML = "";
    stageEmpty.style.display = stages.length ? "none" : "";
    stages.forEach(function (s, idx) {
      var row = document.createElement("div");
      row.className = "stage-row";

      var lb1 = document.createElement("span"); lb1.textContent = "从第";
      var y = document.createElement("input");
      y.type = "number"; y.inputMode = "numeric"; y.min = 1; y.max = 60; y.step = 1; y.value = s.from;
      y.setAttribute("aria-label", "第" + (idx + 1) + "段起始年份");
      y.addEventListener("input", function () { s.from = y.value; render(); saveState(); });
      var lb2 = document.createElement("span"); lb2.textContent = "年起 · 每月";
      var a = document.createElement("input");
      a.type = "number"; a.inputMode = "numeric"; a.min = 0; a.max = 200000; a.step = 100; a.value = s.amt;
      a.setAttribute("aria-label", "第" + (idx + 1) + "段每月定投金额");
      a.addEventListener("input", function () { s.amt = a.value; render(); saveState(); });
      var u = document.createElement("span"); u.className = "u"; u.textContent = "元";
      var x = document.createElement("button");
      x.className = "x"; x.type = "button"; x.title = "删除"; x.setAttribute("aria-label", "删除第" + (idx + 1) + "个时间段"); x.textContent = "✕";
      x.addEventListener("click", function () { stages.splice(idx, 1); renderStageRows(); render(); saveState(); });

      row.append(lb1, y, lb2, a, u, x);
      stageRows.appendChild(row);
    });
  }
  document.getElementById("stage_add").addEventListener("click", function () {
    var last = stages[stages.length - 1];
    stages.push({ id: ++stageSeq, from: last ? Math.min(60, (parseFloat(last.from) || 1) + 1) : 2,
                  amt: last ? (parseFloat(last.amt) || 0) : Math.round(monthlyContribution()) });
    renderStageRows(); render(); saveState();
  });

  function compute(monOv, trackMonths) {   // monOv:临时换一个「每月定投」来试算(目标反推用),不传就读输入框
    var lump = readVal("lump"), mon = monOv != null ? monOv : monthlyContribution(),
        yrs  = Math.round(readVal("yrs")),
        stop0 = Math.round(readVal("stop")),      // 0 = 一直投到最后
        spend = readVal("spend"),                 // 停投后每月支出
        net  = (readVal("rate") - readVal("fee")) / 100,
        // 「年化」按有效年利率理解：净 11% 就是一年整整长 11%，
        // 而非名义 11%/12 逐月计（那样实际会变成 11.57%）
        r    = Math.pow(1 + net, 1 / 12) - 1,
        bank = Math.pow(1.015, 1 / 12) - 1,       // 货币基金 1.5% 作为对照
        st   = stageList(),
        gOn  = SIMPLE.growthOn.checked,
        g    = Math.max(0, parseFloat(SIMPLE.growth.value) || 0) / 100,
        infl = Math.max(0, parseFloat(SIMPLE.infl.value) || 0) / 100,
        spendInfl = SIMPLE.spendInfl.checked && infl > 0 && spend > 0;
    // 第 mi 个月（0 起）取多少：勾了「支出随通胀上调」，填的金额就是今天的购买力，
    // 第 N 年每月实际取 支出 ×（1＋通胀率）^(N−1)
    function spendAt(mi) {
      return spendInfl ? spend * Math.pow(1 + infl, Math.floor(mi / 12)) : spend;
    }

    // 有效停投年份 = 「第几年停止定投」与「分段中最早投 0 的年份」里更早的那个。
    // 「从第 y 年起投 0」＝投满第 y-1 年，换算成停投年份是 y-1，与停投控件的语义对齐
    var stageStop = 0;
    st.forEach(function (s) {
      if (s.amt === 0) { var c = s.y - 1; if (!stageStop || c < stageStop) stageStop = c; }
    });
    var stop = stop0 > 0 && stageStop > 0 ? Math.min(stop0, stageStop) : (stop0 > 0 ? stop0 : stageStop);
    var stopM = stop > 0 ? stop * 12 : Infinity;

    // 第 y 年（1 起）的“基准”每月投入与起算年：分段覆盖的年份用段额（该段起始年起算），
    // 否则用全局定投（第 1 年起算）。勾选递增时再乘 (1+g)^(y − 起算年)。
    function baseAmt(year) {
      var amt = null, y0 = 1;
      for (var i = 0; i < st.length; i++) {
        if (st[i].y <= year) { amt = st[i].amt; y0 = st[i].y; } else break;
      }
      if (amt === null) { amt = mon; y0 = 1; }
      var v = gOn ? amt * Math.pow(1 + g, year - y0) : amt;
      return v;
    }
    // 第 mi 个月（0 起）的投入；过停投点后为 0
    function payAt(mi) {
      var year = Math.floor(mi / 12) + 1;
      if (mi >= stopM) return 0;
      return baseAmt(year);
    }
    // 对照组「若不停投」：按期间最高段额、同样递增，全程投，保证对照组投入 ≥ 实际
    var contBase = mon, contY0 = 1;
    st.forEach(function (s) { if (s.amt > contBase) { contBase = s.amt; contY0 = s.y; } });
    function contAt(mi) {
      var year = Math.floor(mi / 12) + 1;
      return gOn ? contBase * Math.pow(1 + g, year - contY0) : contBase;
    }

    var bal = lump, prin = lump, bbal = lump,
        cbal = lump, cprin = lump,               // 对照组：一直投不停、也不支取
        drawn = 0, depleteM = 0,
        mi = 0, pts = [];
    var startAbs = absIndexOf(SIMPLE.start.value);
    pts.push({ y: 0, prin: prin, val: bal, bank: bbal, cont: cbal,
               inYear: lump, drawn: 0, outYear: 0 });
    var monthlyValues = trackMonths ? [bal] : null;

    for (var y = 1; y <= yrs; y++) {
      var paid = 0, took = 0;
      for (var m = 0; m < 12; m++) {
        var pay = payAt(mi);
        bal  = bal  * (1 + r)    + pay;
        bbal = bbal * (1 + bank) + pay;
        prin += pay; paid += pay;

        if (stop > 0 && mi >= stopM && spend > 0) {
          var sp = spendAt(mi), take = Math.min(sp, bal);   // 余额不足时只能取出剩下的
          bal -= take; bbal = Math.max(0, bbal - sp);
          drawn += take; took += take;
          if (bal <= 0 && !depleteM) depleteM = mi + 1;   // 记录耗尽的月份
        }
        if (monthlyValues) monthlyValues.push(bal);
        var cpay = contAt(mi);
        cbal = cbal * (1 + r) + cpay; cprin += cpay;
        mi++;
      }
      pts.push({ y: y, prin: prin, val: bal, bank: bbal, cont: cbal,
                 inYear: paid, drawn: drawn, outYear: took });
    }

    // 停投时点的市值决定了「每月能取多少而本金不减」。
    // 注意要用真实月利率 r，不能用 net/12——后者高估月收益（11% 年化下每月差 500 元）
    var atStop = stop > 0 && stop <= yrs ? pts[stop].val : 0;
    return { pts: pts, monthlyValues: monthlyValues, yrs: yrs, net: net, mrate: r, lump: lump, mon: mon,
             stop: stop, spend: spend, contPrin: cprin, drawn: drawn,
             depleteM: depleteM, sustain: atStop * r,
             payAt: payAt, startAbs: startAbs, infl: infl,
             spendAt: spendAt, spendInfl: spendInfl,
             growthOn: gOn, growth: g,
             bankM: bank, tp: tpRule(), dipBuy: dipRule(),             // 历史回测的止盈与回撤加仓对照
             stDesc: stageDesc(mon, yrs, st, gOn, g) };
  }

  /* ---------------- 图表 ---------------- */
  var SVG = "http://www.w3.org/2000/svg";
  function mk(tag, attrs) {
    var n = document.createElementNS(SVG, tag);
    for (var k in attrs) n.setAttribute(k, attrs[k]);
    return n;
  }
  function niceTicks(max) {
    if (max <= 0) return [0, 1];
    var raw = max / 5, mag = Math.pow(10, Math.floor(Math.log10(raw))), n = raw / mag;
    var step = (n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10) * mag;
    // 顶端刻度必须 >= 最大值。此前循环停在 max 以下，ymax 比数据还小，
    // 曲线就会冲出画布顶部被裁掉（116 万配 100 万的刻度顶）
    var top = Math.ceil(max / step) * step, out = [];
    for (var v = 0; v <= top + step * 0.001; v += step) out.push(v);
    return out;
  }

  var svg = document.getElementById("svg"),
      cbox = document.getElementById("cbox"),
      tip = document.getElementById("tip"),
      hot = null, geom = null;

  function drawChart(d) {
    while (svg.firstChild) svg.removeChild(svg.firstChild);

    var W = Math.max(260, cbox.clientWidth || 700),
        PLOT_H = 300,                            // 固定像素高度，不随宽度缩水
        // 右边给端点标注留出宽度，底部同时容纳 x 轴文字带
        M = { t: 30, r: 20, b: 34, l: 60 },
        H = PLOT_H + M.t + M.b,
        iw = W - M.l - M.r, ih = PLOT_H;

    svg.setAttribute("viewBox", "0 0 " + W + " " + H);
    svg.setAttribute("width", W); svg.setAttribute("height", H);

    var pts = d.pts;
    var top = 0;
    pts.forEach(function (p) { top = Math.max(top, p.val, p.prin); });
    if (lockedPlanA && lockedPlanA.pts) {
      lockedPlanA.pts.forEach(function (p) { if (p.y <= d.yrs) top = Math.max(top, p.val); });
    }
    var ticks = niceTicks(top || 1), ymax = ticks[ticks.length - 1] || 1;

    var X = function (y) { return M.l + (d.yrs ? y / d.yrs * iw : 0); };
    var Y = function (v) { return M.t + ih - (v / ymax) * ih; };

    // 网格线（实线细线，比表面深一档）
    ticks.forEach(function (t) {
      svg.appendChild(mk("line", { x1: M.l, x2: M.l + iw, y1: Y(t), y2: Y(t),
        stroke: "var(--gridline)", "stroke-width": 1 }));
      var lb = mk("text", { x: M.l - 9, y: Y(t) + 4, "text-anchor": "end",
        fill: "var(--text-muted)", "font-size": 11, "font-variant-numeric": "tabular-nums" });
      lb.textContent = axisFmt(t);
      svg.appendChild(lb);
    });

    // x 轴刻度密度跟着可用宽度走，窄屏才不会把年份挤成一团
    // 有起始年月时显示真实年份(2026、2027…)，否则显示第 N 年
    var stepX = Math.max(1, Math.ceil(d.yrs / Math.max(3, Math.floor(iw / 46))));
    var y0 = d.startAbs != null ? Math.floor(d.startAbs / 12) : null;
    for (var y = 0; y <= d.yrs; y += stepX) {
      var xt = mk("text", { x: X(y), y: M.t + ih + 19, "text-anchor": "middle",
        fill: "var(--text-muted)", "font-size": 11, "font-variant-numeric": "tabular-nums" });
      xt.textContent = y0 != null ? String(y0 + y) : y + "年";
      svg.appendChild(xt);
    }
    svg.appendChild(mk("line", { x1: M.l, x2: M.l + iw, y1: Y(0), y2: Y(0),
      stroke: "var(--baseline)", "stroke-width": 1 }));

    // 停投标记：属于图表 chrome，用中性色，不占categorical色位
    if (d.stop > 0 && d.stop < d.yrs) {
      var xs = X(d.stop), txt = d.spend > 0 ? "停投取用" : "停投";
      svg.appendChild(mk("line", { x1: xs, x2: xs, y1: M.t, y2: M.t + ih,
        stroke: "var(--baseline)", "stroke-width": 1 }));
      var right = xs + 5 + txt.length * 11 <= M.l + iw;   // 靠近右缘就改成朝左标注
      var sl = mk("text", { x: xs + (right ? 5 : -5), y: M.t + 11,
        "text-anchor": right ? "start" : "end",
        fill: "var(--text-muted)", "font-size": 11 });
      sl.textContent = txt;
      svg.appendChild(sl);
    }

    function path(sel) {
      return pts.map(function (p, i) { return (i ? "L" : "M") + X(p.y) + " " + Y(sel(p)); }).join(" ");
    }
    var prinLine = path(function (p) { return p.prin; }),
        valLine  = path(function (p) { return p.val; });

    // 本金面积（底层填充）
    svg.appendChild(mk("path", {
      d: prinLine + " L" + X(d.yrs) + " " + Y(0) + " L" + X(0) + " " + Y(0) + " Z",
      fill: "var(--series-1)", "fill-opacity": 0.18
    }));
    // 收益区间 = 两条曲线之间；正负皆可正确成形
    var rev = pts.slice().reverse().map(function (p, i) {
      return (i ? "L" : "L") + X(p.y) + " " + Y(p.prin);
    }).join(" ");
    svg.appendChild(mk("path", {
      d: valLine + " " + rev + " Z", fill: "var(--series-2)", "fill-opacity": 0.16
    }));

    // 本金上沿：2px 表面色描边形成填充之间的间隙，再压 1.5px 本色线
    svg.appendChild(mk("path", { d: prinLine, fill: "none", stroke: "var(--surface-1)", "stroke-width": 4 }));
    svg.appendChild(mk("path", { d: prinLine, fill: "none", stroke: "var(--series-1)", "stroke-width": 1.5 }));
    // 市值线（主线，2px）
    svg.appendChild(mk("path", { d: valLine, fill: "none", stroke: "var(--series-2)",
      "stroke-width": 2, "stroke-linejoin": "round", "stroke-linecap": "round" }));

    // 对照方案 A 虚线（锁定后叠加显示）
    if (lockedPlanA && lockedPlanA.pts && lockedPlanA.pts.length) {
      var aPts = lockedPlanA.pts.filter(function (p) { return p.y <= d.yrs; });
      if (aPts.length >= 2) {
        var aLine = aPts.map(function (p, i) { return (i ? "L" : "M") + X(p.y) + " " + Y(p.val); }).join(" ");
        svg.appendChild(mk("path", { d: aLine, fill: "none", stroke: "var(--scenario-best)",
          "stroke-width": 2, "stroke-dasharray": "6 4", "stroke-linejoin": "round" }));
      }
    }

    // 端点直接标注（仅端点）。两条线可能重合，标签要先拉开间距，
    // 再把这一对作为整体平移进绘图区——先夹取会把刚拉开的间距又压回去
    var last = pts[pts.length - 1],
        yv = Y(last.val), yp = Y(last.prin),
        lo = M.t - 2, hi = M.t + ih - 5,
        valAbove = yv <= yp,
        up = (valAbove ? yv : yp) - 11,
        dn = (valAbove ? yp : yv) + 19;
    if (dn - up < 24) { var mid = (up + dn) / 2; up = mid - 12; dn = mid + 12; }
    if (up < lo) { dn += lo - up; up = lo; }        // 整体下移
    if (dn > hi) { up -= dn - hi; dn = hi; }        // 整体上移
    if (up < lo) up = lo;

    [[last.val, "var(--series-2)", yv, valAbove ? up : dn],
     [last.prin, "var(--series-1)", yp, valAbove ? dn : up]].forEach(function (a) {
      svg.appendChild(mk("circle", { cx: X(last.y), cy: a[2], r: 4.5,
        fill: a[1], stroke: "var(--surface-1)", "stroke-width": 2 }));
      var t = mk("text", { x: X(last.y) - 9, y: a[3], "text-anchor": "end",
        fill: a[1], "font-size": 12, "font-weight": 600 });
      t.textContent = yuan(a[0]);
      svg.appendChild(t);
    });

    // 悬停层：整条纵带都是命中区，远大于标记本身
    hot = mk("g", {});
    var cross = mk("line", { y1: M.t, y2: M.t + ih, stroke: "var(--baseline)",
      "stroke-width": 1, opacity: 0 });
    hot.appendChild(cross);
    var dot1 = mk("circle", { r: 5, fill: "var(--series-2)", stroke: "var(--surface-1)", "stroke-width": 2, opacity: 0 });
    var dot2 = mk("circle", { r: 5, fill: "var(--series-1)", stroke: "var(--surface-1)", "stroke-width": 2, opacity: 0 });
    hot.appendChild(dot1); hot.appendChild(dot2);
    var rect = mk("rect", { x: M.l, y: M.t, width: iw, height: ih, fill: "transparent" });
    hot.appendChild(rect);
    svg.appendChild(hot);

    geom = { X: X, Y: Y, pts: pts, M: M, iw: iw, ih: ih, W: W, net: d.net, mrate: d.mrate, mon: d.mon,
             stop: d.stop, spend: d.spend, spendAt: d.spendAt, startAbs: d.startAbs,
             cross: cross, dot1: dot1, dot2: dot2, rect: rect };
    bindHover();
  }

  function bindHover() {
    var g = geom;
    function show(evt) {
      var box = svg.getBoundingClientRect(),
          px = (evt.clientX - box.left) * (g.W / box.width),
          frac = (px - g.M.l) / g.iw,
          i = Math.round(frac * (g.pts.length - 1));
      i = Math.min(g.pts.length - 1, Math.max(0, i));
      var p = g.pts[i], x = g.X(p.y);

      g.cross.setAttribute("x1", x); g.cross.setAttribute("x2", x); g.cross.setAttribute("opacity", 1);
      g.dot1.setAttribute("cx", x); g.dot1.setAttribute("cy", g.Y(p.val)); g.dot1.setAttribute("opacity", 1);
      g.dot2.setAttribute("cx", x); g.dot2.setAttribute("cy", g.Y(p.prin)); g.dot2.setAttribute("opacity", 1);

      // 停止追加本金后，这笔钱靠自身收益率一年能挣多少。
      // 已经过了停投点的话，这就不是假设，而是实际的年收益了
      // （yearIn 用该年实际投入——分段定投下每年的投入可能不同）
      var annual = p.val * g.net, monthly = p.val * g.mrate, yearIn = p.inYear,
          stopped = g.stop > 0 && p.y >= g.stop,
          spending = stopped && g.spend > 0,
          flag = "", extra = "";

      if (spending) {
        // 收益覆不覆盖得住支出，决定账户是永续还是被吃空——按月对按月比
        // （支出随通胀上调时，比的是这个时点之后那个月要取的金额）
        var sp = g.spendAt(p.y * 12);
        extra = '<div class="r"><span class="lb">累计取出</span><b>' + yuan(p.drawn) + "</b></div>";
        flag = sp <= monthly
          ? '<div class="flag">每月取 ' + yuan(sp) + " 在收益之内，本金不减</div>"
          : '<div class="flag down">每月缺 ' + yuan(sp - monthly) + "，差额在吃本金</div>";
      } else if (!stopped && yearIn > 0 && annual > yearIn) {
        flag = '<div class="flag">已超过你一年投入的 ' + yuan(yearIn) + " —— 钱挣的比你投的多了</div>";
      }

      var yLbl = g.startAbs != null ? "（" + ymLabel(g.startAbs, p.y * 12 - 1) + "）" : "";
      tip.innerHTML =
        '<div class="t">第 ' + p.y + ' 年' + (p.y > 0 ? yLbl : "") +
        (spending ? "（取用中）" : stopped ? "（已停投）" : "") + '</div>' +
        '<div class="r"><span class="lb"><span class="swatch" style="background:var(--series-2)"></span>账户市值</span><b>' + yuan(p.val) + '</b></div>' +
        '<div class="r"><span class="lb"><span class="swatch" style="background:var(--series-1)"></span>累计本金</span><b>' + yuan(p.prin) + '</b></div>' +
        '<div class="r"><span class="lb">投资收益</span><b>' + yuan(p.val - p.prin + p.drawn) + '</b></div>' + extra +
        '<div class="hr"></div>' +
        '<div class="cap">' + (stopped ? "已停投，这就是实际收益" : "若此后不再投入本金") + '</div>' +
        '<div class="r"><span class="lb">年收益</span><b>' + yuan(annual) + '</b></div>' +
        '<div class="r"><span class="lb">每月可取</span><b>' + yuan(monthly) + "</b></div>" + flag;
      tip.classList.add("on");

      // 浮层变高了，纵向也要夹住，别掉出图表区
      var scale = box.width / g.W, lx = x * scale + 14;
      if (lx + tip.offsetWidth > box.width) lx = x * scale - tip.offsetWidth - 14;
      tip.style.left = Math.max(0, lx) + "px";
      tip.style.top = Math.max(0, Math.min(g.Y(p.val) * scale - 12,
                                           box.height - tip.offsetHeight)) + "px";
    }
    function hide() {
      tip.classList.remove("on");
      g.cross.setAttribute("opacity", 0);
      g.dot1.setAttribute("opacity", 0); g.dot2.setAttribute("opacity", 0);
    }
    // 统一使用 Pointer Events：触屏轻点/横向拖动看浮层，纵向滑屏交还给页面（配合 svg touch-action: pan-y）
    var activePointer = null;
    g.rect.addEventListener("pointerdown", function (e) {
      activePointer = e.pointerId;
      show(e);
    });
    g.rect.addEventListener("pointermove", function (e) {
      if (e.pointerType === "mouse" || activePointer === e.pointerId) show(e);
    });
    g.rect.addEventListener("pointerup", function () { activePointer = null; });
    g.rect.addEventListener("pointercancel", function () { activePointer = null; hide(); });
    g.rect.addEventListener("pointerleave", function (e) {
      if (e.pointerType === "mouse") hide();
    });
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
  document.getElementById("b_csv").addEventListener("click", function () {
    var d = compute(), rows = [["年份", "年月", "累计本金", "投资收益", "账户市值", "当年投入", "当年支取", "年收益（停投）"]];
    d.pts.forEach(function (p) {
      rows.push([p.y === 0 ? "起始" : "第" + p.y + "年",
        p.y > 0 && d.startAbs != null ? ymLabel(d.startAbs, p.y * 12 - 1) : "",
        p.prin, p.val - p.prin + p.drawn, p.val, p.inYear, p.outYear, p.val * d.net
      ].map(function (v) { return typeof v === "number" ? Math.round(v) : v; }));
    });
    var a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob(["﻿" + rows.map(function (r) { return r.join(","); }).join("\r\n")],
      { type: "text/csv;charset=utf-8" }));
    a.download = "定投测算-" + IDX[idxKey()].name + "-" + d.yrs + "年.csv";
    document.body.appendChild(a); a.click(); document.body.removeChild(a);
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 1000);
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

    // 更新「进阶设定」折叠头摘要，让折叠状态下也一目了然当前开启了哪些高级参数
    var advTags = [];
    if (d.stop > 0 && d.stop < d.yrs) {
      advTags.push("第 " + d.stop + " 年停投" + (d.spend > 0 ? "·月取 " + yuan(d.spend) : ""));
    }
    if (d.growthOn && d.growth > 0) advTags.push("年增 +" + (d.growth * 100).toFixed(1) + "%");
    if (parseFloat(SIMPLE.goalIncome.value) > 0) advTags.push("月收益目标 " + yuan(parseFloat(SIMPLE.goalIncome.value)));
    else if (parseFloat(SIMPLE.goal.value) > 0) advTags.push("目标 " + parseFloat(SIMPLE.goal.value) + " 万");
    if (stages.length > 0) advTags.push(stages.length + " 段定投");
    var advSumEl = document.getElementById("adv_summary");
    if (advSumEl) {
      advSumEl.textContent = advTags.length ? "已启用：" + advTags.join(" · ") : "默认未启用";
      advSumEl.classList.toggle("active", advTags.length > 0);
    }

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

    document.getElementById("netnote").textContent =
      "扣费后净年化 " + ((readVal("rate") - readVal("fee"))).toFixed(1) +
      "%（" + readVal("rate").toFixed(1) + "% 收益 − " + readVal("fee").toFixed(1) + "% 费率）。" +
      "参考：" + IDX[idxKey()].rateNote;
  }

  /* ---------------- 目标反推 ---------------- */
  function goalEndValue(mon) {
    var pts = compute(mon).pts;
    return pts[pts.length - 1].val;
  }
  // 期末市值随「每月定投」只增不减,但不是处处成正比:设了停投后支出、投得太少时账户会在途中被取空,
  // 期末一直是 0,过了某个金额才开始往上走。所以不按比例推,直接二分找「够到目标的最小金额」(整数元)。
  // 返回 0 = 不用再投也够;null = 加到再多也够不到(每月定投对结果不起作用)。
  function solveMon(goal) {
    if (goalEndValue(0) >= goal) return 0;
    var lo = 0, hi = 1000;                       // 始终保持 goalEndValue(lo) < goal <= goalEndValue(hi)
    while (goalEndValue(hi) < goal) { lo = hi; hi *= 2; if (hi > 1e9) return null; }
    while (hi - lo > 1) {
      var mid = Math.floor((lo + hi) / 2);
      if (goalEndValue(mid) >= goal) hi = mid; else lo = mid;
    }
    return hi;
  }
  var goalAmt = 0, goalMon = null, goalOut = document.getElementById("goalout"), goalBtn = document.getElementById("b_goal");
  var goalBaseText = "";
  function drawGoal(d) {
    var income = parseFloat(SIMPLE.goalIncome.value) || 0;
    var monthlyTarget = income;
    var goal = income > 0 ? 0 : parseFloat(SIMPLE.goal.value) * 1e4, realTxt = "", monthlyRate = d.mrate;
    if (income > 0) {
      if (SIMPLE.goalReal.checked && d.infl > 0) {
        income *= Math.pow(1 + d.infl, d.yrs);
        realTxt = "按今天购买力折算，届时月收益目标 " + yuan(income) + "；";
      }
      goal = monthlyRate > 0 ? income / monthlyRate : 0;
      realTxt += "月收益目标 " + yuan(income) + "，按净月化 " + (monthlyRate * 100).toFixed(3) + "% 需期末市值 " + yuan(goal) + "；";
    }
    goalMon = null;
    // 「按今天的购买力」:目标先按通胀放大到期末那年的等值金额,再反推
    if (income <= 0 && goal > 0 && SIMPLE.goalReal.checked && d.infl > 0) {
      goal *= Math.pow(1 + d.infl, d.yrs);
      realTxt = "按 " + (d.infl * 100).toFixed(1) + "% 通胀，届时需要 " + yuan(goal) + "；";
    }
    goalAmt = goal > 0 ? goal : 0;      // 回测那边按历史行情再反推一遍时用(见 solveHistMon)
    if (income > 0 && goal <= 0) {
      goalBaseText = "";
      goalOut.textContent = "→ 净月收益率需大于 0 才能反推";
    } else if (goal > 0) {
      var m = solveMon(goal);
      var monthlyValues = income > 0 && m != null && m * 12 / contribution.periods <= Number(el.mon.n.max) ? compute(m, true).monthlyValues : null;
      if (m === 0) {
        goalMon = 0;
        var endValue = monthlyValues ? monthlyValues[monthlyValues.length - 1] : goalEndValue(0);
        goalBaseText = "→ 每月定投可设为 0 元。预计 " + d.yrs + " 年后市值约 " + yuan(endValue) +
          (income > 0 ? "，届时按净月化 " + (monthlyRate * 100).toFixed(3) + "% 估算收益约 " + yuan(endValue * monthlyRate) +
            "/月（目标 " + yuan(income) + "/月）" : "（期末目标 " + yuan(goal) + "）");
      }
      else if (m == null) goalBaseText = "→ 分段定投已覆盖全部年份，请改分段金额";
      else {
        goalMon = m;
        var periodText = contribution === frequencies.monthly ? "" : "，折合" + contribution.label + " " + formatContribution(goalPeriodAmount(goalMon)) + " 元";
        goalBaseText = "→ 等效每月需投 " + formatContribution(goalMon) + " 元" + periodText + "（" + realTxt + "按净年化 " +
          (d.net * 100).toFixed(1) + "%、" + d.yrs + " 年" +
          (d.growthOn ? "，此为第 1 年金额，之后逐年 +" + (d.growth * 100).toFixed(1) + "%" : "") +
          (d.stop > 0 && d.stop < d.yrs ? "，第 " + d.stop + " 年停投" +
            (d.spend > 0 ? "、取用首月取 " + yuan(d.spendAt(d.stop * 12)) + (d.spendInfl ? "，以后随通胀上调" : "") : "") : "") + "）";
      }
      if (monthlyValues) {
        var inflation = SIMPLE.goalReal.checked ? d.infl : 0;
        var firstMonth = monthlyValues.findIndex(function (value, month) {
          return value >= monthlyTarget * Math.pow(1 + inflation, month / 12) / monthlyRate;
        });
        var timing = "";
        if (firstMonth === 0) timing = "按初始本金估算，月收益已达到目标";
        else if (firstMonth > 0) {
          var years = Math.floor(firstMonth / 12), months = firstMonth % 12;
          var elapsed = (years ? years + " 年" : "") + (years && months ? " " : "") + (months ? months + " 个月" : "");
          timing = "按此定投方案，预计投资满 " + elapsed + " 时，月收益首次达到目标";
        }
        if (timing) {
          if (inflation > 0) timing += "（已考虑通胀）";
          goalBaseText = "→ " + timing + "。" + goalBaseText.slice(2);
        }
      }
      goalOut.textContent = goalBaseText;
    } else {
      goalBaseText = "";
      goalOut.textContent = "—— 填个期末市值或每月收益目标，算出每月要投多少";
    }
    goalBtn.classList.toggle("hidden", goalMon == null);
  }
  function goalPeriodAmount(monthly) {
    return Math.ceil(monthly * 1200 / contribution.periods) / 100;
  }
  function applyGoal(keepUndo) {
    if (goalMon == null) return;
    var target = Math.min(goalPeriodAmount(goalMon), Number(el.mon.n.max));
    if (parseFloat(el.mon.n.value) === target) return;
    if (!keepUndo) {
      undoState = getState();
      undoBtn.classList.remove("hidden");
    }
    el.mon.n.value = target;
    el.mon.r.value = Math.min(parseFloat(el.mon.r.max), readVal("mon"));
    render(); saveState();
  }
  goalBtn.addEventListener("click", function () { applyGoal(false); });
  // 填完目标按回车、点到别处（失焦）或切换「按今天的购买力」时，自动把算出的金额填进「每月定投」（可一键撤销）
  [SIMPLE.goal, SIMPLE.goalIncome].forEach(function (input) {
    input.addEventListener("change", function () { render(); applyGoal(false); });
    input.addEventListener("keydown", function (e) {
      if (e.key === "Enter" && !e.isComposing) { e.preventDefault(); render(); applyGoal(false); }
    });
  });
  SIMPLE.goalReal.addEventListener("change", function () { render(); applyGoal(false); });

  /* ---------------- 历史回测 ---------------- */
  // 数据三层优先级:浏览器实时(JSONP,东财月K,访问者网络决定成败)
  //   > 同目录静态文件(cron 生成,window.NDX_DATA/SPX_DATA) > 页面内嵌快照。
  // 每个指数档案: yld = 长期股息率(年化),勾选「分红再投资」时按月加回——
  // 两者都是价指数,本身不含分红; emSec = 东财 secid 候选,按序试。
  // title / defRate / rateNote / ddNote 供整页切换用:页面标题、默认预期年化(%)、
  // 「参数设定」下的收益率参考、「回撤情景」里的历史回撤。
  var IDX = {
    ndx: { name: "纳指100", full: "纳斯达克100", yld: 0.008,
           extName: "NDX_DATA", extFile: "ndx-data.js",
           emSec: ["100.NDX", "100.NDX100"], emName: "100", ref: 29000, minM: 400,
           emb: { start: NDX_START, end: NDX_END, closes: NDX_CLOSE },
           title: "纳指定投收益计算器", defRate: 12,
           rateNote: "纳指 100 长期年化约 10%~13%，过去十年更高，但 2000–2010 那十年为负。",
           ddNote: "纳指历史最大回撤：2000–2002 年 −83%，2008 年 −54%，2022 年 −33%。" },
    spx: { name: "标普500", full: "标普500", yld: 0.018,
           extName: "SPX_DATA", extFile: "spx-data.js",
           emSec: ["100.SPX", "100.INX"], emName: "标普", ref: 7700, minM: 240,
           emb: { start: SPX_START, end: SPX_END, closes: SPX_CLOSE },
           title: "标普500定投收益计算器", defRate: 10,
           rateNote: "标普 500 长期年化约 10%（含分红；纯价格约 6%~7%），过去十年更高，但 2000–2009 那十年为负。",
           ddNote: "标普500 历史最大回撤：2000–2002 年 −49%，2007–2009 年 −57%，2022 年 −25%。" },
    qqq: { name: "QQQ", full: "QQQ", extName: "QQQ_DATA", extFile: "qqq-data.js",
           title: "QQQ 定投收益计算器", defRate: 12,
           rateNote: "QQQ 跟踪纳斯达克100；预期年化是模拟参数，不代表未来收益。",
           ddNote: "QQQ 历史上经历过互联网泡沫和金融危机，回撤可能持续多年。" },
    mix: { name: "组合", full: "纳指100、标普500与现金组合", title: "组合定投收益计算器", defRate: 10,
           rateNote: "固定利率投影使用你填的组合整体预期年化，不随权重自动调整；历史回测按实际权重计算。",
           ddNote: "组合回撤取决于权重和市场走势；历史最大回撤见下方回测。" },
  };
  function idxKey() {
    var k = SIMPLE.btidx.value;
    return Object.prototype.hasOwnProperty.call(IDX, k) ? k : "ndx";   // 不用 Object.hasOwn:老一点的手机浏览器没有
  }

  /* ---- 整页指数切换 ----
     当前指数只有一份状态:回测卡片里的 <select id="s_btidx">(随存档一起保存/恢复),
     页头的分段按钮是同一个开关的另一个入口。指数一变,标题、收益率参考、历史回撤、
     回测一起换。做法同 syncStopRange:挂在 render() 开头,没变就直接返回。 */
  var pageIdx = null, idxSeg = document.getElementById("idxseg");
  function syncIdx() {
    var key = idxKey();
    if (key === pageIdx) return;
    var prof = IDX[key], prev = pageIdx ? IDX[pageIdx] : null;
    // 预期年化还停在上一个指数的默认值(=没动过)才跟着换,自己填过的数不碰。
    // 首次进来 prev 为空:那是存档或 HTML 默认值,原样保留。
    if (prev && readVal("rate") === prev.defRate) {
      el.rate.n.value = prof.defRate; el.rate.r.value = prof.defRate;
    }
    pageIdx = key;
    document.title = prof.title;
    document.getElementById("pagetitle").textContent = prof.title;
    document.getElementById("ddnote").textContent = prof.ddNote + "取钱的时点由不了你，所以这一行值得看。";
    SIMPLE.btdiv.options[0].textContent = key === "qqq" ? "分红再投资（复权收盘价）" : "加回分红（按指数股息率近似）";
    SIMPLE.btdiv.options[1].textContent = key === "qqq" ? "不含分红（拆股调整收盘价）" : "不含分红（纯价格指数）";
    Array.prototype.forEach.call(idxSeg.querySelectorAll("button"), function (b) {
      b.setAttribute("aria-pressed", b.getAttribute("data-idx") === key ? "true" : "false");
    });
    // 「组合再平衡」仅在选择组合或查看配置表时有意义，单指数下视觉弱化但保持可调
    var rebalCtrl = document.getElementById("rebal_ctrl");
    if (rebalCtrl) rebalCtrl.style.opacity = key === "mix" ? "1" : "0.75";
  }
  idxSeg.addEventListener("click", function (e) {
    var b = e.target.closest("button[data-idx]");
    if (!b || b.getAttribute("data-idx") === idxKey()) return;
    SIMPLE.btidx.value = b.getAttribute("data-idx");
    render(); saveState();
  });

  /* ---- 三层数据按月拼成一条 ----
     各层起点不一样,"谁优先级高就整条用谁"会把别的层里更早的历史一起丢掉。
     所以:末月最新的那层管它自己覆盖的月份,起点更早的层只补前面那一段。 */


  // older 只贡献 newer 起点之前的月份。能不能拼看重叠段:同一条指数的月末收盘,
  // 换个数据源也该几乎一样;对不上(不是同一条指数,或一边是月均价)、重叠不足一年,
  // 就不拼,只用 newer。
  function splice(older, newer) {
    var off = absIndexOf(newer.start) - absIndexOf(older.start);   // newer 起点在 older 里的下标
    if (off <= 0) return newer;                                    // older 并不更早,没东西可补
    var n = Math.min(older.closes.length - off, newer.closes.length), bad = 0;
    for (var i = 0; i < n; i++)
      if (!(Math.abs(older.closes[off + i] / newer.closes[i] - 1) <= 0.01)) bad++;
    if (n < 12 || bad > n * 0.1) return newer;
    return { start: older.start, closes: older.closes.slice(0, off).concat(newer.closes),
             updated: newer.updated, source: newer.source, ext: newer.ext, live: newer.live };
  }
  function idxData(key) {
    var c = IDX[key], e = window[c.extName], emb = c.emb, out = null;
    if (key === "qqq") {
      if (!e || !Array.isArray(e.closes) || !Array.isArray(e.adjusted) ||
          e.closes.length < 2 || e.closes.length !== e.adjusted.length) return null;
      return { start: e.start, end: e.end, updated: e.updated, source: e.source, ext: true,
               closes: SIMPLE.btdiv.value === "1" ? e.adjusted : e.closes };
    }
    // 低优先级在前:内嵌快照 < 静态文件(cron 生成) < 浏览器实时;末月相同时后者说了算
    [      emb && emb.closes ? { start: emb.start, closes: emb.closes, updated: "", source: "页面内嵌快照", ext: false } : null,
      e && e.closes && e.closes.length > 100 ? { start: e.start, closes: e.closes, updated: e.updated, source: e.source || "静态数据文件(来源未记录)", ext: true } : null,
      LIVE[key] || null
    ].forEach(function (s) {
      if (!s || absIndexOf(s.start) == null) return;
      out = !out ? s : endAbs(s) >= endAbs(out) ? splice(out, s) : splice(s, out);
    });
    if (!out) return null;      // 三层都没有
    return { start: out.start, end: idxLabel(out.start, out.closes.length - 1), closes: out.closes,
             updated: out.updated, source: out.source, ext: out.ext, live: out.live };
  }

  // 当前选的再平衡方式,说明文字里用
  function rebalTxt() {
    return { "1": "每月恢复目标权重", "3": "每季度恢复目标权重", "new": "只用新增资金补偏少的部分、不卖出" }[(SIMPLE.rebalance && SIMPLE.rebalance.value) || "1"];
  }
  function mixWeights() {
    var n = Number(SIMPLE.mixn.value), s = Number(SIMPLE.mixs.value);
    if (!SIMPLE.mixn.validity.valid || !SIMPLE.mixs.validity.valid || n + s > 100) return null;
    return [n / 100, s / 100, (100 - (n + s)) / 100];
  }
  function mixData(weights, mode) {
    return buildMixData([idxData('ndx'), idxData('spx')], {
      weights: weights || mixWeights(), mode: mode || SIMPLE.rebalance.value || '1',
      fxOn: SIMPLE.btfx.value === '1', fxData: window.FX_DATA,
      divOn: SIMPLE.btdiv.value === '1', yields: [IDX.ndx.yld, IDX.spx.yld], fee: readVal('fee'),
    });
  }

  // 止盈规则:{x: 持仓浮盈到多少触发, y: 触发时卖出持仓的比例};没勾选或填得不对就是 null
  function tpRule() {
    if (!SIMPLE.tpOn.checked) return null;
    var x = parseFloat(SIMPLE.tpx.value) / 100, y = Math.min(1, parseFloat(SIMPLE.tpy.value) / 100);
    return x > 0 && y > 0 ? { x: x, y: y } : null;
  }

  // 回撤加仓规则:{x: 指数自高点回撤阈值, m: 加仓倍数};没勾选或填得不对就是 null
  function dipRule() {
    if (!SIMPLE.dipOn.checked) return null;
    var x = parseFloat(SIMPLE.dipx.value) / 100, m = parseFloat(SIMPLE.dipm.value);
    return x > 0 && x < 1 && m > 1 ? { x: x, m: m } : null;
  }

  /* ---- 浏览器实时层:JSONP 拉东财月K ----
     取数发生在访问者浏览器里(国内网络普遍可达东财;海外失败就走兜底),
     拉回来的数据过与 update_ndx.sh 同款防呆:名称 / 月份数 / 末月新鲜度 / 末值量级。 */
  var LIVE = {};                       // kind -> {start,end,updated,closes,live:true}
  function todayStr() { var d = new Date(); return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0"); }
  function liveCacheGet(kind) {
    try {
      var o = JSON.parse(localStorage.getItem("qd_live_" + kind) || "null");
      return o && o.day === todayStr() ? o : null;   // 只认当天缓存
    } catch (e) { return null; }
  }
  function liveCachePut(kind, o) {
    try { o.day = todayStr(); localStorage.setItem("qd_live_" + kind, JSON.stringify(o)); } catch (e) {}
  }
  // 量级校验的参考值:优先取已加载的数据文件 / 内嵌快照的末值 —— 档案里写死的 ref 过几年就过时了,
  // 只在两者都没有时兜底(与 update_ndx.sh 的 use_file_ref 同一个思路)
  function refOf(c) {
    var e = window[c.extName], a = e && e.closes && e.closes.length ? e.closes : c.emb && c.emb.closes,
        v = a && a.length ? +a[a.length - 1] : NaN;
    return v > 0 ? v : c.ref;
  }
  // 月K JSON -> {start,end,closes};校验与 update_ndx.sh 对齐
  function liveParse(kind, json) {
    var c = IDX[kind], d = json && json.data, ref = refOf(c);
    if (!d || !isArrayLike(d.klines) || String(d.name || "").indexOf(c.emName) < 0) return null;
    var cur = todayStr().slice(0, 7), byM = {};
    for (var i = 0; i < d.klines.length; i++) {
      var p = String(d.klines[i]).split(","), m = (p[0] || "").slice(0, 7), v = parseFloat(p[1]);
      if (!/^\d{4}-\d{2}$/.test(m) || m === cur || !(v > 0)) continue;   // 未走完的当月剔除
      byM[m] = v;                                                        // 同月后值覆盖前值=月末
    }
    var ms = Object.keys(byM).sort();
    if (ms.length < c.minM) return null;
    var lastM = ms[ms.length - 1], lastV = byM[lastM];
    var lm = new Date(); lm.setDate(1); lm.setMonth(lm.getMonth() - 1);
    var lmStr = lm.getFullYear() + "-" + String(lm.getMonth() + 1).padStart(2, "0");
    if (lastM !== cur && lastM !== lmStr) return null;                   // 末月必须够"新"
    if (!(lastV > ref * 0.55 && lastV < ref * 1.8)) return null;         // 量级校验
    return { start: ms[0], end: lastM, updated: todayStr(), closes: ms.map(function (m) { return byM[m]; }), live: true };
  }
  function isArrayLike(x) { return Object.prototype.toString.call(x) === "[object Array]"; }
  function liveJsonp(kind, secid, done) {
    var name = "qd_jsonp_" + kind + "_" + secid.replace(/\W/g, "_");
    var s = document.createElement("script");
    var t = setTimeout(finish, 8000);
    function finish(j) {
      clearTimeout(t);
      if (s.parentNode) s.parentNode.removeChild(s);
      try { delete window[name]; } catch (e) { window[name] = undefined; }
      done(j || null);
    }
    window[name] = finish;
    s.onerror = function () { finish(null); };
    s.src = "https://push2his.eastmoney.com/api/qt/stock/kline/get?secid=" + secid +
      "&fields1=f1,f2,f3&fields2=f51,f53&klt=103&fqt=0&beg=19800101&end=20500101&lmt=1000000&cb=" + name;
    (document.body || document.documentElement).appendChild(s);
  }
  function liveFetch(kind, cb) {   // 按候选 secid 依次试,第一个通过校验的胜出
    var secs = IDX[kind].emSec, i = 0;
    (function next() {
      if (i >= secs.length) return cb(null);
      liveJsonp(kind, secs[i++], function (j) {
        var ok = liveParse(kind, j);
        ok ? cb(ok) : next();
      });
    })();
  }
  function initLive() {
    if (!document.createElement) return;
    Object.keys(IDX).forEach(function (kind) {
      if (!IDX[kind].emSec) return;
      var cached = liveCacheGet(kind);
      if (cached) { LIVE[kind] = cached; render(); }        // 先用当天缓存渲染
      liveFetch(kind, function (d) {
        if (!d) return;                                     // 失败:保持静态/内嵌
        LIVE[kind] = d; liveCachePut(kind, d); render();    // 成功:覆盖并重绘
      });
    });
  }
  function idxLabel(startYM, idx) {   // 数据下标 -> "1986-01"
    var p = startYM.split("-"), abs = (+p[0]) * 12 + (+p[1] - 1) + idx;
    return Math.floor(abs / 12) + "-" + String(abs % 12 + 1).padStart(2, "0");
  }
  function backtest(d, key, weights, withDetail, withIRR) {
    key = key || idxKey();
    var prof = IDX[key], rebal = SIMPLE.rebalance.value || '1';
    var data = key === 'mix' ? mixData(weights, rebal) : idxData(key);
    if (data && data.err) return data;
    if (!data) return { brief: '数据未加载', err: prof.name + ' 数据未加载——请在同目录放 ' + prof.extFile +
      '（由 update_ndx.sh 生成），或改用纳斯达克100' };
    var fxOn = SIMPLE.btfx.value === '1';
    if (fxOn && key !== 'mix') {
      data = fxApply(data, window.FX_DATA);
      if (!data) return { brief: '汇率数据未加载', err: '汇率数据未加载——请在同目录放 fx-data.js（由 update_ndx.sh 生成），或把「汇率」改回「不计汇率」' };
    }
    return runBacktest(d, { key, name: prof.name, data, rebal, fxOn,
      divOn: SIMPLE.btdiv.value === '1', dividendYield: prof.yld, fee: readVal('fee'),
      winYrs: Math.round(parseFloat(SIMPLE.btwin.value) || 0), withDetail, withIRR });
  }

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
  document.getElementById("b_mix").addEventListener("click", function () {
    if (!mixWeights()) return;
    SIMPLE.btidx.value = "mix"; render(); saveState();
    document.getElementById("backtest-title").scrollIntoView({ behavior: "smooth", block: "start" });
  });
  ["bt_show_one", "bt_show_tp", "bt_show_dip"].forEach(function (id) {
    document.getElementById(id).addEventListener("change", function () { drawBacktestSafe(compute()); });
  });

  /* ---- 回测曲线:最好 / 中位 / 最惨三个窗口的账户走势 ---- */
  var btSvg = document.getElementById("btsvg"), btBox = document.getElementById("btbox"),
      btTip = document.getElementById("bttip");
  function drawBtChart(d, bt, data) {
    while (btSvg.firstChild) btSvg.removeChild(btSvg.firstChild);
    var need = bt.need, top = 0;
    // 三条线同一个颜色,靠线尾文字区分;中位线加粗
    var lines = [
      { nm: "最好", s: bt.best.s, color: "var(--scenario-best)" },
      { nm: "中位", s: bt.medS, color: "var(--scenario-mid)" },
      { nm: "最惨", s: bt.worst.s, color: "var(--scenario-worst)" }
    ];
    var showOne = document.getElementById("bt_show_one"), showTp = document.getElementById("bt_show_tp"),
        showDip = document.getElementById("bt_show_dip");
    showOne.disabled = !bt.one; showTp.disabled = !bt.tp; showDip.disabled = !bt.dipBuy;
    if (showOne.checked && bt.one) lines.push({ nm: "一次性", s: bt.medS, strategy: "one" });
    if (showTp.checked && bt.tp) lines.push({ nm: "止盈", s: bt.medS, strategy: "tp" });
    if (showDip.checked && bt.dipBuy) lines.push({ nm: "回撤加仓", s: bt.medS, strategy: "dip" });
    lines.forEach(function (l) {
      l.p = data.weights ? btMixPath(d, bt, l.s, l.strategy) : btPath(d, bt.rets, l.s, l.strategy); l.from = idxLabel(data.start, l.s);
      l.p.forEach(function (v) { if (v > top) top = v; });
    });
    var prin = [d.lump].concat(bt.inv), flat = d.pts.map(function (p) { return p.val; });
    top = Math.max(top, prin[need], ...flat, ...bt.band.hi);

    var W = Math.max(260, btBox.clientWidth || 700), M = { t: 16, r: 104, b: 34, l: 60 },
        ih = 260, iw = W - M.l - M.r, H = ih + M.t + M.b;
    btSvg.setAttribute("viewBox", "0 0 " + W + " " + H);
    btSvg.setAttribute("width", W); btSvg.setAttribute("height", H);
    var ticks = niceTicks(top || 1), ymax = ticks[ticks.length - 1] || 1;
    var X = function (m) { return M.l + m / need * iw; };
    var Y = function (v) { return M.t + ih - (v / ymax) * ih; };

    ticks.forEach(function (t) {
      btSvg.appendChild(mk("line", { x1: M.l, x2: M.l + iw, y1: Y(t), y2: Y(t), stroke: "var(--gridline)", "stroke-width": 1 }));
      var lb = mk("text", { x: M.l - 9, y: Y(t) + 4, "text-anchor": "end", fill: "var(--text-muted)", "font-size": 11 });
      lb.textContent = axisFmt(t); btSvg.appendChild(lb);
    });
    var stepX = Math.max(1, Math.ceil(d.yrs / Math.max(3, Math.floor(iw / 46))));
    for (var y = 0; y <= d.yrs; y += stepX) {
      var xt = mk("text", { x: X(y * 12), y: M.t + ih + 19, "text-anchor": "middle", fill: "var(--text-muted)", "font-size": 11 });
      xt.textContent = y + "年"; btSvg.appendChild(xt);
    }
    btSvg.appendChild(mk("line", { x1: M.l, x2: M.l + iw, y1: Y(0), y2: Y(0), stroke: "var(--baseline)", "stroke-width": 1 }));

    function P(arr, step) {
      return arr.map(function (v, i) { return (i ? "L" : "M") + X(i * step).toFixed(1) + " " + Y(v).toFixed(1); }).join(" ");
    }
    var bandPath = P(bt.band.hi, 12) + " " + bt.band.lo.map(function (v, i) {
      return "L" + X(i * 12).toFixed(1) + " " + Y(v).toFixed(1);
    }).reverse().join(" ") + " Z";
    btSvg.appendChild(mk("path", { d: bandPath, fill: "var(--series-2)", opacity: 0.15, "data-band": "p25-p75" }));
    btSvg.appendChild(mk("path", { d: P(flat, 12), fill: "none", stroke: "var(--text-muted)", "stroke-width": 1.5, "stroke-dasharray": "4 4" }));
    btSvg.appendChild(mk("path", { d: P(prin, 1), fill: "none", stroke: "var(--series-1)", "stroke-width": 1.5 }));
    lines.forEach(function (l) {
      btSvg.appendChild(mk("path", { d: P(l.p, 1), fill: "none", stroke: l.color || "var(--series-2)",
        "stroke-width": l.nm === "中位" ? 2.5 : 1.5, "stroke-linejoin": "round",
        opacity: l.nm === "中位" || l.strategy ? 1 : 0.55,
        "stroke-dasharray": l.strategy === "one" ? "8 3" : l.strategy === "tp" ? "2 3" : l.strategy === "dip" ? "5 2 2 2" : "none" }));
    });

    // 线尾标注:按位置排好,挤在一起就往下推开
    var labs = lines.map(function (l) { return { y: Y(l.p[need]), ly: Y(l.p[need]) + 4, txt: l.nm + " " + yuan(l.p[need]) }; })
      .sort(function (a, b) { return a.y - b.y; });
    labs.forEach(function (a, i) {
      if (i && a.ly - labs[i - 1].ly < 14) a.ly = labs[i - 1].ly + 14;
    });
    for (var i = labs.length - 1; i >= 0; i--) {
      labs[i].ly = Math.min(labs[i].ly, i === labs.length - 1 ? Y(0) + 4 : labs[i + 1].ly - 14);
    }
    labs.forEach(function (a) {
      var line = lines.find(function (l) { return l.nm === a.txt.split(" ")[0]; });
      btSvg.appendChild(mk("circle", { cx: X(need), cy: a.y, r: 4, fill: line && line.color || "var(--series-2)", stroke: "var(--surface-1)", "stroke-width": 2 }));
      var t = mk("text", { x: X(need) + 9, y: a.ly, fill: line && line.color || "var(--text-secondary)", "font-size": 11 });
      t.textContent = a.txt; btSvg.appendChild(t);
    });

    // 悬停:整块绘图区都是命中区,竖线 + 浮层给出该月各条线的数值
    var cross = mk("line", { y1: M.t, y2: M.t + ih, stroke: "var(--baseline)", "stroke-width": 1, opacity: 0 });
    var rect = mk("rect", { x: M.l, y: M.t, width: iw, height: ih, fill: "transparent" });
    btSvg.appendChild(cross); btSvg.appendChild(rect);
    function show(cx) {
      var m = Math.max(0, Math.min(need, Math.round((cx - btSvg.getBoundingClientRect().left - M.l) / iw * need)));
      cross.setAttribute("x1", X(m)); cross.setAttribute("x2", X(m)); cross.setAttribute("opacity", 1);
      var row = function (color, name, v) {
        return '<div class="r"><span class="lb"><span class="swatch" style="background:' + color + '"></span>' + name +
               "</span><b>" + yuan(v) + "</b></div>";
      };
      var h = '<div class="t">第 ' + Math.floor(m / 12) + " 年 " + (m % 12) + " 个月</div>";
      lines.forEach(function (l) { h += row(l.color || "var(--series-2)", l.nm + "（起于 " + l.from + "）", l.p[m]); });
      btTip.innerHTML = h + '<div class="hr"></div>' + row("var(--series-1)", "累计投入本金", prin[m]);
      btTip.classList.add("on");
      var left = X(m) + 12;
      if (left + btTip.offsetWidth > W) left = Math.max(0, X(m) - 12 - btTip.offsetWidth);
      btTip.style.left = left + "px"; btTip.style.top = M.t + "px";
    }
    function hide() { cross.setAttribute("opacity", 0); btTip.classList.remove("on"); }
    var btActivePtr = null;
    rect.addEventListener("pointerdown", function (e) {
      btActivePtr = e.pointerId;
      show(e.clientX);
    });
    rect.addEventListener("pointermove", function (e) {
      if (e.pointerType === "mouse" || btActivePtr === e.pointerId) show(e.clientX);
    });
    rect.addEventListener("pointerup", function () { btActivePtr = null; });
    rect.addEventListener("pointercancel", function () { btActivePtr = null; hide(); });
    rect.addEventListener("pointerleave", function (e) {
      if (e.pointerType === "mouse") hide();
    });
  }

  // 按历史行情反推:每月投多少,才有一半的历史窗口期末够到目标(精确到 50 元)。
  // 0 = 不用再投;null = 算不出(数据不够,或加到再多也不够)
  function solveHistMon(goal, key) {
    var med = function (m) { var r = backtest(compute(m), key, null, false, false); return r.err ? null : r.med; };
    var v = med(0);
    if (v == null) return null;
    if (v >= goal) return 0;
    var lo = 0, hi = 1000;
    while (med(hi) < goal) { lo = hi; hi *= 2; if (hi > 1e7) return null; }
    while (hi - lo > 50) {
      var mid = Math.round((lo + hi) / 100) * 50;
      if (mid <= lo || mid >= hi) break;
      if (med(mid) >= goal) hi = mid; else lo = mid;
    }
    return hi;
  }

  // 避免重任务阻塞主线程（INP 优化）：优先 scheduler.yield()，不支持时降级 setTimeout(0)
  function yieldToMain() {
    if (window.scheduler && typeof window.scheduler.yield === "function") return window.scheduler.yield();
    return new Promise(function (resolve) { setTimeout(resolve, 0); });
  }

  var btCmpDetails = document.getElementById("btcmp_details"),
      btCmpDirty = false,
      lastBtCtx = null,
      btRunId = 0;

  if (btCmpDetails) {
    btCmpDetails.addEventListener("toggle", function () {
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
        " · " + (SIMPLE.btdiv.value === "1" ? "含分红" : "不含分红") +
        (SIMPLE.btfx.value === "1" ? " · 折人民币" : "") +
        (key === "mix" ? " · 再平衡：" + ({ "1": "每月", "3": "每季", "new": "仅新增" }[(SIMPLE.rebalance && SIMPLE.rebalance.value) || "1"]) : "") +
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
      document.getElementById("goalhist").textContent = "";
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
      if (goalAmt > 0) {
        var histGoal = backtest(Object.assign({}, d, { goalTarget: goalAmt }), key, null, false, false);
        var probText = !histGoal.err
          ? "\n按等效每月投入 " + formatContribution(d.mon) + " 元，历史滚动窗口中期末账户余额达标 " +
            pctTxt(histGoal.goalPct).replace("&lt;", "<").replace("&gt;", ">") + "（" + histGoal.count + " 个窗口；非未来概率）。"
          : "\n" + histGoal.err;
        if (goalBaseText) goalOut.textContent = goalBaseText + probText;
        var hm = solveHistMon(goalAmt, key);
        document.getElementById("goalhist").textContent = hm == null ? "" : hm === 0
          ? "换成历史行情来算（" + prof.name + "）：不用再每月定投，也有一半以上的历史窗口期末达标。"
          : "换成历史行情来算（" + prof.name + "，选项同下方回测）：每月约需投 " + hm.toLocaleString("zh-CN") +
            " 元，才有一半的历史窗口期末达标。和上面按预期年化算出的金额差得多，就说明预期年化填得偏乐观或偏保守。";
      } else {
        document.getElementById("goalhist").textContent = "";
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

  // 默认不打 data-theme 标记，让「跟随系统」正常生效；
  // 只有用户点了按钮才落一个显式标记（两个方向都要能压过系统设置），并记进 localStorage，
  // 下次打开由 <head> 里的早期脚本先套上。「清空恢复默认」会把它一起清掉，回到跟随系统。
  var tb = document.getElementById("theme"), mq = window.matchMedia("(prefers-color-scheme: dark)");
  function resolved() {
    return document.documentElement.getAttribute("data-theme") || (mq.matches ? "dark" : "light");
  }
  function syncLabel() { tb.textContent = resolved() === "dark" ? "切换浅色" : "切换深色"; }
  tb.addEventListener("click", function () {
    var next = resolved() === "dark" ? "light" : "dark";
    document.documentElement.setAttribute("data-theme", next);
    try { localStorage.setItem(THEME_KEY, next); } catch (e) { /* 无痕模式等:这次照样生效,只是记不住 */ }
    syncLabel(); render();
  });
  mq.addEventListener("change", function () { syncLabel(); render(); });
  syncLabel();

  /* ---------------- 主循环 ---------------- */
  var toPlanLink = document.getElementById("b_to_plan");
  if (toPlanLink) {
    toPlanLink.addEventListener("click", function () {
      var key = idxKey();
      var rawAmt = parseFloat(el.mon.n.value);
      var rawLump = parseFloat(el.lump.n.value);
      var rawRate = parseFloat(el.rate.n.value);
      var rawYrs = parseInt(el.yrs.n.value, 10);
      var freq = SIMPLE.frequency.value === "daily" ? "daily" : SIMPLE.frequency.value === "weekly" ? "weekly" : "monthly";
      var amount = isFinite(rawAmt) && rawAmt > 0 ? Math.round(rawAmt * 100) / 100 : 1000;
      var extras = {
        lump: isFinite(rawLump) && rawLump > 0 ? Math.round(rawLump * 100) / 100 : 0,
        rate: isFinite(rawRate) && rawRate >= -10 && rawRate <= 30 ? rawRate : undefined,
        yrs: isFinite(rawYrs) && rawYrs >= 1 && rawYrs <= 40 ? rawYrs : undefined,
      };
      if (key === "mix") {
        storePlanDraft(buildMixPlanDraft(amount, freq, mixWeights(), extras));
        return;
      }
      var symbol = key === "qqq" ? "QQQ" : key === "spx" ? "513650" : "021000";
      var draft = {
        symbol: symbol,
        amount: amount,
        currency: symbol === "QQQ" ? "USD" : "CNY",
        frequency: freq,
      };
      if (extras.lump > 0) draft.lump = extras.lump;
      if (extras.rate !== undefined) draft.rate = extras.rate;
      if (extras.yrs !== undefined) draft.yrs = extras.yrs;
      storePlanDraft(draft);
    });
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
    lockABtn.addEventListener("click", function () {
      lockedPlanA = snapshotPlan(compute());
      render();
    });
  }
  if (clearABtn) {
    clearABtn.addEventListener("click", function () {
      lockedPlanA = null;
      render();
    });
  }

  /* ---------------- 经典历史危机起点回放 & 水下回本耗时 ---------------- */
  var replayInput = document.getElementById("d_replay"),
      replayPresets = document.getElementById("btreplay_presets"),
      replayMeta = document.getElementById("btreplay_meta"),
      replayGrid = document.getElementById("btreplay_grid"),
      replaySvg = document.getElementById("btreplay_svg"),
      replayBox = document.getElementById("btreplay_box");

  function drawReplay(d, key, data) {
    if (!replayInput || !replayGrid || !replaySvg) return;
    var startYm = replayInput.value || "2021-11";
    if (replayPresets) {
      replayPresets.querySelectorAll("[data-replay]").forEach(function (btn) {
        btn.setAttribute("aria-pressed", btn.getAttribute("data-replay") === startYm ? "true" : "false");
      });
    }
    var prof = IDX[key] || IDX.ndx;
    var res = backtestSpecificStart(d, data, startYm, {
      divOn: SIMPLE.btdiv.value === "1",
      annualYield: key === "qqq" ? 0 : (prof.yld || 0),
      fee: readVal("fee"),
    });
    if (!res || res.err) {
      if (replayMeta) replayMeta.textContent = (res && res.err) || "无法回放所选历史起点。";
      replayGrid.innerHTML = "";
      while (replaySvg.firstChild) replaySvg.removeChild(replaySvg.firstChild);
      return;
    }
    var yElapsed = Math.floor(res.elapsedMonths / 12), mElapsed = res.elapsedMonths % 12;
    var spanText = (yElapsed ? yElapsed + " 年" : "") + (mElapsed ? " " + mElapsed + " 个月" : "");
    var fullNote = res.elapsedMonths < res.targetMonths ? "（截至最新数据 " + res.endYm + "，尚未满 " + d.yrs + " 年）" : "";
    if (replayMeta) {
      replayMeta.textContent = "起投 " + res.startYm + " → " + res.endYm + "（共 " + spanText.trim() + "）" + fullNote;
    }
    var underVal = res.longestUnderwaterMonths > 0
      ? res.longestUnderwaterMonths + " 个月"
      : "未曾浮亏";
    var underSub = res.longestUnderwaterMonths > 0
      ? (res.stillUnderwater
        ? "自 " + res.longestUnderwaterStartYm + " 起至期末尚未回本"
        : "自 " + res.longestUnderwaterStartYm + " 起套牢，至 " + res.longestUnderwaterRecoveryYm + " 回本")
      : "持有期间市值始终不低于累计投入本金";
    var dipVal = res.maxLossPct < -0.05 ? "−" + Math.abs(res.maxLossPct).toFixed(1) + "%" : "未跌破本金";
    var dipSub = res.maxLossYm ? "最深浮亏出现在 " + res.maxLossYm : "全程未出现账面浮亏";
    var retSign = res.gain >= 0 ? "＋" : "−";
    var irrStr = res.irr == null ? "无法确定" : (res.irr * 100).toFixed(2) + "%";
    replayGrid.innerHTML = [
      ["期末账户市值", yuan(res.value), "累计投入 " + yuan(res.contributed), res.gain >= 0 ? "up" : "down"],
      ["总盈亏 / 年化 IRR", retSign + yuan(Math.abs(res.gain)) + "（" + retSign + Math.abs(res.returnPct).toFixed(1) + "%）", "现金流年化 IRR：" + irrStr, res.gain >= 0 ? "up" : "down"],
      ["途中最大浮亏", dipVal, dipSub, res.maxLossPct < -0.05 ? "down" : "up"],
      ["最长水下回本耗时", underVal, underSub, res.stillUnderwater ? "down" : res.longestUnderwaterMonths >= 24 ? "down" : "up"],
    ].map(function (t) {
      return '<div class="dd-item"><div class="k">' + t[0] + '</div><div class="v ' + t[3] + '">' +
        t[1] + '</div><div class="m">' + t[2] + "</div></div>";
    }).join("");

    // Render compact replay SVG chart
    while (replaySvg.firstChild) replaySvg.removeChild(replaySvg.firstChild);
    var W = Math.max(260, (replayBox && replayBox.clientWidth) || 700),
        M = { t: 22, r: 18, b: 30, l: 58 },
        H = 220 + M.t + M.b,
        iw = W - M.l - M.r, ih = 220;
    replaySvg.setAttribute("viewBox", "0 0 " + W + " " + H);
    replaySvg.setAttribute("width", W);
    replaySvg.setAttribute("height", H);
    var pts = res.series, n = pts.length - 1 || 1;
    var maxV = 1;
    pts.forEach(function (p) { maxV = Math.max(maxV, p.value, p.contributed); });
    var ticks = niceTicks(maxV), ymax = ticks[ticks.length - 1] || 1;
    var X = function (i) { return M.l + (i / n) * iw; };
    var Y = function (v) { return M.t + ih - (v / ymax) * ih; };

    ticks.forEach(function (t) {
      replaySvg.appendChild(mk("line", { x1: M.l, x2: M.l + iw, y1: Y(t), y2: Y(t), stroke: "var(--gridline)", "stroke-width": 1 }));
      var lb = mk("text", { x: M.l - 8, y: Y(t) + 4, "text-anchor": "end", fill: "var(--text-muted)", "font-size": 11 });
      lb.textContent = axisFmt(t);
      replaySvg.appendChild(lb);
    });
    // Shade underwater spans (value < contributed)
    for (var ui = 1; ui < pts.length; ui++) {
      if (pts[ui].value < pts[ui].contributed || pts[ui - 1].value < pts[ui - 1].contributed) {
        var poly = [
          X(ui - 1) + "," + Y(pts[ui - 1].contributed),
          X(ui) + "," + Y(pts[ui].contributed),
          X(ui) + "," + Y(Math.min(pts[ui].value, pts[ui].contributed)),
          X(ui - 1) + "," + Y(Math.min(pts[ui - 1].value, pts[ui - 1].contributed)),
        ].join(" ");
        replaySvg.appendChild(mk("polygon", { points: poly, fill: "var(--critical)", "fill-opacity": 0.16 }));
      }
    }
    var prinD = pts.map(function (p, i) { return (i ? "L" : "M") + X(i) + " " + Y(p.contributed); }).join(" ");
    var valD = pts.map(function (p, i) { return (i ? "L" : "M") + X(i) + " " + Y(p.value); }).join(" ");
    replaySvg.appendChild(mk("path", { d: prinD, fill: "none", stroke: "var(--series-1)", "stroke-width": 1.6, "stroke-dasharray": "5 4" }));
    replaySvg.appendChild(mk("path", { d: valD, fill: "none", stroke: "var(--series-2)", "stroke-width": 2, "stroke-linejoin": "round" }));

    var tickCount = Math.min(6, Math.max(2, Math.floor(iw / 90)));
    for (var ti = 0; ti <= tickCount; ti++) {
      var idx = Math.round(ti * n / tickCount);
      var xt = mk("text", {
        x: X(idx), y: M.t + ih + 18,
        "text-anchor": ti === 0 ? "start" : ti === tickCount ? "end" : "middle",
        fill: "var(--text-muted)", "font-size": 11,
      });
      xt.textContent = pts[idx].ym;
      replaySvg.appendChild(xt);
    }
  }

  if (replayPresets) {
    replayPresets.addEventListener("click", function (e) {
      var btn = e.target.closest("[data-replay]");
      if (!btn || !replayInput) return;
      replayInput.value = btn.getAttribute("data-replay");
      if (lastBtCtx && lastBtCtx.bt && !lastBtCtx.bt.err) {
        drawReplay(lastBtCtx.d, lastBtCtx.key, lastBtCtx.bt.data);
      }
    });
  }
  if (replayInput) {
    replayInput.addEventListener("change", function () {
      if (lastBtCtx && lastBtCtx.bt && !lastBtCtx.bt.err) {
        drawReplay(lastBtCtx.d, lastBtCtx.key, lastBtCtx.bt.data);
      }
    });
  }

  function render() {
    syncIdx();
    syncStopRange();
    var d = compute();
    var frequencyBasis = contribution === frequencies.daily ? "（按每年 252 个交易日）" :
      contribution === frequencies.weekly ? "（按每年 52 周）" : "";
    document.getElementById("frequency-equivalent").textContent = "等效每月 " + formatContribution(d.mon) + " 元" + frequencyBasis + "。";
    stageChain.textContent = d.stDesc;
    drawSummary(d);
    drawPlanACompare(d);
    drawGoal(d);
    drawStop(d);
    drawDrawdown(d);
    drawTable(d);
    drawGuide(d);
    // 回测最重(一次要跑好几遍):首屏立即算,之后等输入停下 120ms 再算,拖滑块时不卡
    if (!btDrawn) { btDrawn = true; drawBacktestSafe(d); }
    else {
      clearTimeout(btTimer);
      btTimer = setTimeout(function () { drawBacktestSafe(compute()); }, 120);
    }
    if (!document.getElementById("chartview").classList.contains("hidden")) drawChart(d);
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

  // 只监听 window.resize 会漏掉几种情况：首次布局尚未定稿、滚动条出现导致卡片变窄、
  // 字体加载完成后回流、卡片自身宽度变化——画布会停在过时的宽度上，多出的部分被裁掉。
  // 直接盯住图表容器本身，宽度一变只重绘 SVG，不重跑整套历史回测，避免卡顿。
  function redrawIfVisible() {
    var d = compute();
    if (!document.getElementById("chartview").classList.contains("hidden")) drawChart(d);
    if (lastBtCtx && lastBtCtx.bt && !lastBtCtx.bt.err) {
      drawBtChart(lastBtCtx.d, lastBtCtx.bt, lastBtCtx.bt.data);
      drawReplay(lastBtCtx.d, lastBtCtx.key, lastBtCtx.bt.data);
    }
  }
  if (window.ResizeObserver) {
    var lastW = 0;
    new ResizeObserver(function (es) {
      var w = Math.round(es[0].contentRect.width);
      if (w && w !== lastW) { lastW = w; redrawIfVisible(); }   // 只认宽度变化，避免自触发
    }).observe(cbox);
  } else {
    window.addEventListener("resize", redrawIfVisible);
  }
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(redrawIfVisible);

  // 滚过「期末账户市值」卡片后显示吸顶条，回到顶部自动隐藏
  (function () {
    var heroCard = document.getElementById("herocard"),
        stickyBar = document.getElementById("stickybar");
    if (!heroCard || !stickyBar || !window.IntersectionObserver) return;
    new IntersectionObserver(function (entries) {
      var show = !entries[0].isIntersecting && entries[0].boundingClientRect.top < 0;
      stickyBar.classList.toggle("on", show);
      stickyBar.setAttribute("aria-hidden", show ? "false" : "true");
    }, { threshold: 0 }).observe(heroCard);
  })();

  // 起始年月默认本月;再从 localStorage 恢复上次输入(存档里有就以存档为准)
  (function () {
    var now = new Date();
    SIMPLE.start.value = now.getFullYear() + "-" + String(now.getMonth() + 1).padStart(2, "0");
    loadState();
    var calcDraft = consumeCalcDraft();
    if (calcDraft) {
      if (calcDraft.frequency && Object.hasOwn(frequencies, calcDraft.frequency)) {
        SIMPLE.frequency.value = calcDraft.frequency;
        syncContributionControls();
      }
      if (Number.isFinite(calcDraft.lump) && calcDraft.lump >= 0) el.lump.n.value = String(Math.round(calcDraft.lump));
      if (Number.isFinite(calcDraft.amount) && calcDraft.amount > 0) el.mon.n.value = String(Math.round(calcDraft.amount * 100) / 100);
      if (Number.isFinite(calcDraft.rate)) el.rate.n.value = String(calcDraft.rate);
      if (Number.isFinite(calcDraft.fee)) el.fee.n.value = String(calcDraft.fee);
      if (Number.isFinite(calcDraft.yrs)) el.yrs.n.value = String(Math.round(calcDraft.yrs));
      if (calcDraft.idx && IDX[calcDraft.idx]) SIMPLE.btidx.value = calcDraft.idx;
      stages = [];
      renderStageRows();
    }
    syncSegControls();
    // 滑块与数字框对齐(存档值可能超滑块量程)
    FIELDS.forEach(function (k) {
      var v = readVal(k);
      el[k].r.value = Math.min(parseFloat(el[k].r.max), Math.max(parseFloat(el[k].r.min), v));
    });
    render();
  })();

  // 实时数据层最后启动:首屏先按静态/内嵌渲染,拉到了再覆盖重绘,绝不挡首屏
  try { initLive(); } catch (e) { /* 实时层挂了不影响其余 */ }

  return { redrawProjection: function () { drawChart(compute()); } };
}
