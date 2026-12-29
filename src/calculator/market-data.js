import { absIndexOf, endAbs } from '../core/calendar.js';
import { NDX_START, NDX_END, NDX_CLOSE, SPX_START, SPX_END, SPX_CLOSE } from '../data/fallback.js';
/* ---------------- 历史回测 ---------------- */
// 数据三层优先级:浏览器实时(JSONP,东财月K,访问者网络决定成败)
//   > 同目录静态文件(cron 生成,window.NDX_DATA/SPX_DATA) > 页面内嵌快照。
// 每个指数档案: yld = 长期股息率(年化),勾选「分红再投资」时按月加回——
// 两者都是价指数,本身不含分红; emSec = 东财 secid 候选,按序试。
// title / defRate / rateNote / ddNote 供整页切换用:页面标题、默认预期年化(%)、
// 「参数设定」下的收益率参考、「回撤情景」里的历史回撤。
export const IDX = {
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
export function idxLabel(startYM, idx) {   // 数据下标 -> "1986-01"
  var p = startYM.split("-"), abs = (+p[0]) * 12 + (+p[1] - 1) + idx;
  return Math.floor(abs / 12) + "-" + String(abs % 12 + 1).padStart(2, "0");
}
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

let requestId = 0;
export function createMarketData(s, signal, refresh) {
  function idxData(key) {
    var c = IDX[key], e = window[c.extName], emb = c.emb, out = null;
    if (key === "qqq") {
      if (!e || !Array.isArray(e.closes) || !Array.isArray(e.adjusted) ||
          e.closes.length < 2 || e.closes.length !== e.adjusted.length) return null;
      return { start: e.start, end: e.end, updated: e.updated, source: e.source, ext: true,
               closes: s.btdiv === "1" ? e.adjusted : e.closes };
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
  /* ---- 浏览器实时层:JSONP 拉东财月K ----
     取数发生在访问者浏览器里(国内网络普遍可达东财;海外失败就走兜底),
     拉回来的数据过与 update_ndx.sh 同款防呆:名称 / 月份数 / 末月新鲜度 / 末值量级。 */
  var LIVE = {};                       // kind -> {start,end,updated,closes,live:true}
  function todayStr() { var d = new Date(); return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0"); }
  function liveCacheGet(kind) {
    try {
      var o = JSON.parse(localStorage.getItem("qd_live_" + kind) || "null");
      return o && o.day === todayStr() ? o : null;   // 只认当天缓存
    } catch { return null; }
  }
  function liveCachePut(kind, o) {
    try { o.day = todayStr(); localStorage.setItem("qd_live_" + kind, JSON.stringify(o)); } catch {}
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
    var name = "qd_jsonp_" + kind + "_" + ++requestId;
    var s = document.createElement("script");
    var t = setTimeout(finish, 8000);
    const cancel = () => finish(null);
    signal.addEventListener('abort', cancel, { once: true });
    function finish(j) {
      if (window[name] !== finish) return;
      signal.removeEventListener('abort', cancel);
      s.onerror = null;
      clearTimeout(t);
      if (s.parentNode) s.parentNode.removeChild(s);
      try { delete window[name]; } catch { window[name] = undefined; }
      if (!signal.aborted) done(j || null);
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
      if (cached) { LIVE[kind] = cached; refresh(); }        // 先用当天缓存渲染
      liveFetch(kind, function (d) {
        if (!d) return;                                     // 失败:保持静态/内嵌
        LIVE[kind] = d; liveCachePut(kind, d); refresh();    // 成功:覆盖并重绘
      });
    });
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
  return { idxData, initLive, shareDataStamp };
}
