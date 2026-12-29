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

// Rates are fractions. Stages are sorted by their first applicable year (1-based).
export function computeProjection({
  lump, mon, yrs, net, stop: stop0 = 0, spend = 0, stages: st = [],
  growthOn: gOn = false, growth: g = 0, infl = 0, spendInfl = false,
  startAbs = null, tp = null, dipBuy = null,
}, trackMonths = false) {
  const r = Math.pow(1 + net, 1 / 12) - 1;
  const bank = Math.pow(1.015, 1 / 12) - 1;
  spendInfl = spendInfl && infl > 0 && spend > 0;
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
           bankM: bank, tp, dipBuy,             // 历史回测的止盈与回撤加仓对照
           stDesc: stageDesc(mon, yrs, st, gOn, g) };
}

// 期末市值随「每月定投」只增不减,但不是处处成正比:设了停投后支出、投得太少时账户会在途中被取空,
// 期末一直是 0,过了某个金额才开始往上走。所以不按比例推,直接二分找「够到目标的最小金额」(整数元)。
// 返回 0 = 不用再投也够;null = 加到再多也够不到(每月定投对结果不起作用)。
export function solveMon(goal, goalEndValue) {
  if (goalEndValue(0) >= goal) return 0;
  var lo = 0, hi = 1000;                       // 始终保持 goalEndValue(lo) < goal <= goalEndValue(hi)
  while (goalEndValue(hi) < goal) { lo = hi; hi *= 2; if (hi > 1e9) return null; }
  while (hi - lo > 1) {
    var mid = Math.floor((lo + hi) / 2);
    if (goalEndValue(mid) >= goal) hi = mid; else lo = mid;
  }
  return hi;
}
