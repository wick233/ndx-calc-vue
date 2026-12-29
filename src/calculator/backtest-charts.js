import { btPath, btMixPath } from '../core/backtest.js';
import { absIndexOf, ymLabel } from '../core/calendar.js';
import { axisFmt, mk, niceTicks, yuan } from './chart-utils.js';
import { bindChartPointer } from './chart-pointer.js';
import { chartIndex, tooltipLeft } from './chart-geometry.js';

export function drawBacktestChart(d, bt, data, { btSvg, btBox, btTip }) {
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
    l.p = data.weights ? btMixPath(d, bt, l.s, l.strategy) : btPath(d, bt.rets, l.s, l.strategy); l.from = ymLabel(absIndexOf(data.start), l.s);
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
    var box = btSvg.getBoundingClientRect();
    var m = chartIndex(cx, box, W, M.l, iw, need);
    cross.setAttribute("x1", X(m)); cross.setAttribute("x2", X(m)); cross.setAttribute("opacity", 1);
    var row = function (color, name, v) {
      return '<div class="r"><span class="lb"><span class="swatch" style="background:' + color + '"></span>' + name +
             "</span><b>" + yuan(v) + "</b></div>";
    };
    var h = '<div class="t">第 ' + Math.floor(m / 12) + " 年 " + (m % 12) + " 个月</div>";
    lines.forEach(function (l) { h += row(l.color || "var(--series-2)", l.nm + "（起于 " + l.from + "）", l.p[m]); });
    btTip.innerHTML = h + '<div class="hr"></div>' + row("var(--series-1)", "累计投入本金", prin[m]);
    btTip.classList.add("on");
    var scale = box.width / W;
    btTip.style.left = tooltipLeft(X(m) * scale, box.width, btTip.offsetWidth, 12) + "px";
    btTip.style.top = M.t * scale + "px";
  }
  function hide() { cross.setAttribute("opacity", 0); btTip.classList.remove("on"); }
  bindChartPointer(rect, event => show(event.clientX), hide);
}

export function drawReplayChart(replaySvg, replayBox, pts) {
  while (replaySvg.firstChild) replaySvg.removeChild(replaySvg.firstChild);
  var W = Math.max(260, (replayBox && replayBox.clientWidth) || 700),
      M = { t: 22, r: 18, b: 30, l: 58 },
      H = 220 + M.t + M.b,
      iw = W - M.l - M.r, ih = 220;
  replaySvg.setAttribute("viewBox", "0 0 " + W + " " + H);
  replaySvg.setAttribute("width", W);
  replaySvg.setAttribute("height", H);
  var n = pts.length - 1 || 1;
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
