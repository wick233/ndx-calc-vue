import { ymLabel } from '../core/calendar.js';
import { bindChartPointer } from './chart-pointer.js';
import { axisFmt, mk, niceTicks, yuan } from './chart-utils.js';

export function drawProjectionChart(d, lockedPlanA, { svg, cbox, tip }) {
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
  const hot = mk("g", {});
  var cross = mk("line", { y1: M.t, y2: M.t + ih, stroke: "var(--baseline)",
    "stroke-width": 1, opacity: 0 });
  hot.appendChild(cross);
  var dot1 = mk("circle", { r: 5, fill: "var(--series-2)", stroke: "var(--surface-1)", "stroke-width": 2, opacity: 0 });
  var dot2 = mk("circle", { r: 5, fill: "var(--series-1)", stroke: "var(--surface-1)", "stroke-width": 2, opacity: 0 });
  hot.appendChild(dot1); hot.appendChild(dot2);
  var rect = mk("rect", { x: M.l, y: M.t, width: iw, height: ih, fill: "transparent" });
  hot.appendChild(rect);
  svg.appendChild(hot);

  const geom = { X: X, Y: Y, pts: pts, M: M, iw: iw, ih: ih, W: W, net: d.net, mrate: d.mrate, mon: d.mon,
           stop: d.stop, spend: d.spend, spendAt: d.spendAt, startAbs: d.startAbs,
           cross: cross, dot1: dot1, dot2: dot2, rect: rect };
  bindHover(svg, tip, geom);
}

function bindHover(svg, tip, g) {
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
  bindChartPointer(g.rect, show, hide);
}
