import { absIndexOf, ymLabel, endAbs } from './calendar.js';

const CASH_ANNUAL = 0.015;

/* ---- 汇率 ----
   fx-data.js(update_ndx.sh 生成):每月末 1 美元折合多少人民币。「计入汇率」= 把每个月的点位
   乘上当月汇率,变成人民币计价的走势,后面的回测照旧。只取两边都有数据的月份,并且只从
   1994-01 汇率并轨算起——更早的官方汇率和市场价脱节(1994 年 1 月一步从 5.8 调到 8.7)。 */
function fxApply(data, f) {
  if (!f || !Array.isArray(f.closes) || absIndexOf(f.start) == null) return null;
  var a = absIndexOf(data.start), b = absIndexOf(f.start),
      lo = Math.max(a, b, absIndexOf("1994-01")),
      hi = Math.min(a + data.closes.length, b + f.closes.length) - 1, out = [];
  for (var t = lo; t <= hi; t++) out.push(data.closes[t - a] * f.closes[t - b]);
  if (out.length < 2) return null;
  return { start: ymLabel(lo, 0), end: ymLabel(hi, 0), closes: out,
           updated: data.updated, ext: data.ext, live: data.live };
}

function buildMixData(assets, { weights: w, mode = "1", fxOn = false, fxData, divOn = false, yields = [0, 0], fee = 0 }) {
  if (!w) return { brief: "比例无效", err: "纳指和标普的比例不能为负，合计不能超过 100%。" };
  var feeM = fee / 1200;
  var keys = ["ndx", "spx"], data = assets;
  if (fxOn) data = data.map(function (d) { return d && fxApply(d, fxData); });
  if (data.some(function (d) { return !d; })) return { brief: "缺少共同数据", err: fxOn
    ? "组合回测缺少共同汇率数据。请放入 fx-data.js，或改为不计汇率。"
    : "组合回测缺少纳指或标普历史数据。" };
  var start = Math.max.apply(null, data.map(function (d) { return absIndexOf(d.start); }));
  var end = Math.min.apply(null, data.map(endAbs)), closes = [1];
  if (end <= start) return { brief: "无共同月份", err: "纳指和标普没有足够的共同月份。" };
  var offsets = data.map(function (d) { return start - absIndexOf(d.start); });
  var monthlyYields = yields.map(function (y) { return divOn ? Math.pow(1 + y, 1 / 12) - 1 : 0; });
  var assetRets = data.map(function (d, i) {
    var out = [];
    for (var j = 0; j < end - start; j++) {
      var ix = offsets[i] + j;
      out.push(d.closes[ix + 1] / d.closes[ix] + monthlyYields[i] - feeM);
    }
    return out;
  });
  var cashRate = Math.pow(1 + CASH_ANNUAL, 1 / 12), positions = [w[0], w[1]], cash = w[2];
  var rebal = mode, series = [];
  for (var m = 0; m < end - start; m++) {
    var values = positions.map(function (x, i) {
      return x * assetRets[i][m];
    });
    positions = values; cash *= cashRate;
    var total = positions[0] + positions[1] + cash;
    if ((rebal === "1" || rebal === "3" && (m + 1) % 3 === 0)) {
      positions = [total * w[0], total * w[1]]; cash = total * w[2];
    }
    total = positions[0] + positions[1] + cash;
    closes.push(total); series.push(total / closes[m]);
  }
  return { start: ymLabel(start, 0), end: ymLabel(end, 0), closes: closes, weights: w, returns: series, assetRets: assetRets, cashRate: cashRate, rebal: rebal,
    source: data.map(function (d, i) { return keys[i] + ":" + (d.source || (d.live ? "东方财富实时" : d.ext ? "静态数据文件(来源未记录)" : "页面内嵌快照")); }).join(" + "),
    updated: data.reduce(function (v, d) { return !v || d.updated && d.updated < v ? d.updated : v; }, "") };
}

function mixStep(positions, cash, assetReturns, weights, mode, pay, month, cashRate, initial) {
  var startValue = positions[0] + positions[1] + cash;
  positions = positions.map(function (v, i) { return v * assetReturns[i]; });
  cash *= cashRate;
  var marketValue = positions[0] + positions[1] + cash;
  pay += initial || 0;
  if (pay > 0) {
    if (mode === "new") {
      // 不卖出,只用新投入的钱去补:按「离目标金额还差多少」的比例分给偏少的那几类
      var cur = [positions[0], positions[1], cash], tgt = marketValue + pay, sumDef = 0;
      var def = cur.map(function (v, i) { var x = Math.max(0, tgt * weights[i] - v); sumDef += x; return x; });
      var add = def.map(function (x, i) { return sumDef > 0 ? pay * x / sumDef : pay * weights[i]; });
      positions[0] += add[0]; positions[1] += add[1]; cash += add[2];
    } else {
      positions[0] += pay * weights[0]; positions[1] += pay * weights[1]; cash += pay * weights[2];
    }
  }
  var value = positions[0] + positions[1] + cash;
  if (mode !== "new" && (mode === "1" || month % Number(mode) === 0)) {
    positions = [value * weights[0], value * weights[1]]; cash = value * weights[2];
  }
  return { positions: positions, cash: cash, value: value, marketValue: marketValue,
    return: startValue > 0 ? marketValue / startValue - 1 : 0 };
}

function mixInitial(value, weights) {
  return { positions: [value * weights[0], value * weights[1]], cash: value * weights[2] };
}

function mixWithdraw(state, amount) {
  var value = state.positions[0] + state.positions[1] + state.cash;
  var take = Math.min(amount, value), remain = value > 0 ? (value - take) / value : 0;
  state.positions = state.positions.map(function (v) { return v * remain; });
  state.cash *= remain;
  return take;
}

function btQuantile(a, p) {
  a.sort(function (x, y) { return x - y; });
  var i = (a.length - 1) * p, lo = Math.floor(i), hi = Math.ceil(i);
  return a[lo] + (a[hi] - a[lo]) * (i - lo);
}
// 月末现金流折现。支出期可能多次变号，出现这种情况时不报告不唯一的 IRR。
function btIRR(flows) {
  var signs = 0, prev = 0;
  flows.forEach(function (v) {
    var sign = Math.sign(v);
    if (sign && prev && sign !== prev) signs++;
    if (sign) prev = sign;
  });
  if (signs !== 1) return flows.some(function (v) { return v < 0; }) && !flows.some(function (v) { return v > 0; }) ? -1 : null;
  function npv(logRate) {
    var value = 0, discount = Math.exp(-logRate);
    for (var i = flows.length - 1; i >= 0; i--) value = value * discount + flows[i];
    return value;
  }
  var lo = -0.5, hi = 1;
  if (!(npv(lo) >= 0 && npv(hi) <= 0)) return null;
  for (var j = 0; j < 46; j++) {
    var mid = (lo + hi) / 2;
    if (npv(mid) > 0) lo = mid; else hi = mid;
  }
  return Math.expm1((lo + hi) / 2 * 12);
}
function runBacktest(d, { key, name, data, rebal = "1", fxOn = false, divOn = false,
  dividendYield = 0, fee = 0, winYrs = 0, withDetail = true, withIRR = true }) {
  var need = d.yrs * 12, closes = data.closes;
  var rets = [],
      divM = Math.pow(1 + dividendYield, 1 / 12) - 1, feeM = key === "mix" ? 0 : fee / 100 / 12;
  if (key === "mix") rets = data.returns;
  else for (var i = 0; i < closes.length - 1; i++)
    rets.push(closes[i + 1] / closes[i] - 1 + (divOn ? divM : 0) - feeM);

  var maxS = rets.length - need;
  if (maxS < 0) return { brief: "历史不够长，凑不出完整窗口", err: "回测需要至少 " + d.yrs + " 年历史数据（" + name + "：" + data.start + " 至 " + data.end + "）" };
  var minS = winYrs > 0 ? Math.max(0, maxS - winYrs * 12) : 0;


  var stopM = d.stop > 0 ? d.stop * 12 : Infinity,
      spend = d.spend,
      taking0 = spend > 0 && stopM < need;      // 这套方案有没有「停投后每月取钱」的阶段
  var prin = d.pts[d.pts.length - 1].prin;      // 投入与行情无关,固定
  // 设了停投后支出时,取出去花掉的钱也是这套方案挣到的:盈亏、排名都按 tot =「期末市值 + 途中取出」算,
  // 不然一路取走几十万、期末余额低于本金的窗口会被判成亏损。没设支出时 tot 就是期末市值。
  var flatTot = d.pts[d.pts.length - 1].val + (d.drawn || 0);     // 同方案的固定利率投影,同一口径
  var finals = [], tots = [], lost = 0, beat = 0, goalHits = 0, worst = null, best = null;
  var ruin = 0, ruinFirst = null;               // 途中把账户取空的窗口数;最早取空的那个 {m: 第几个月, s: 起点}
  // 途中最大浮亏:每个窗口里「市值 ÷ 已投入本金 − 1」的最低点。
  // 开始取钱之后市值本来就该低于本金,那段不算。
  var inv = [], acc = d.lump, dips = [], deep = null, ends = [];
  var annuals = [], ddWorst = { v: 0, s: minS }, bands = Array.from({ length: d.yrs + 1 }, function () { return []; });
  var ones = [], oneWin = 0, oneDeep = 0;
  var tp = d.tp, tps = [], tpWin = 0, tpDeep = 0, tpHit = 0;
  var dipBuy = d.dipBuy, dipEnds = [], dipCosts = [], dipIrrs = [], dipWin = 0, dipIrrWin = 0, dipDeep = 0, dipHit = 0;
  for (var k = 0; k < need; k++) { acc += d.payAt(k); inv.push(acc); }
  for (var s = minS; s <= maxS; s++) {
    // one = 对照组:把全部本金(acc)在第一个月一次性投进去,其余规则相同
    var bal = d.lump, mi = 0, dip = 0, one = acc, oneDip = 0, drawn = 0, oneDrawn = 0, emptyM = 0;
    var flows = withIRR ? [-d.lump] : null, unit = 1, peak = 1, dd = 0;
    var mixState = key === "mix" ? mixInitial(d.lump, data.weights) : null;
    var oneState = key === "mix" ? mixInitial(acc, data.weights) : null;
    if (withDetail) bands[0].push(bal);
    // 止盈对照组:pos 持仓市值、cost 持仓成本、cash 已落袋的钱(放货基)
    var pos = d.lump, cost = d.lump, cash = 0, tpDip = 0, sold = false, tpDrawn = 0;
    var tpState = key === "mix" ? mixInitial(d.lump, data.weights) : null, tpCost = d.lump, tpCash = 0;
    // 回撤加仓对照组:指数较窗口内高点回撤 >= dipBuy.x 时,当月定投乘以 dipBuy.m
    var dbBal = d.lump, dbCost = d.lump, dbDrawn = 0, dbDip = 0, dbTriggered = false;
    var dbState = key === "mix" ? mixInitial(d.lump, data.weights) : null;
    var dbFlows = dipBuy && withIRR ? [-d.lump] : null;
    for (; mi < need; mi++) {
      var r = rets[s + mi], pay = d.payAt(mi), taking = taking0 && mi >= stopM;
      var spendNow = d.spendAt ? d.spendAt(mi) : spend;
      if (key === "mix") {
        var rs = [data.assetRets[0][s + mi], data.assetRets[1][s + mi]];
        var mr = mixStep(mixState.positions, mixState.cash, rs, data.weights, rebal, pay, mi + 1, data.cashRate);
        mixState = { positions: mr.positions, cash: mr.cash }; bal = mr.value;
        r = mr.return;
        var or = mixStep(oneState.positions, oneState.cash, rs, data.weights, rebal, 0, mi + 1, data.cashRate);
        oneState = { positions: or.positions, cash: or.cash }; one = or.value;
        if (tp) {
          var tr = mixStep(tpState.positions, tpState.cash, rs, data.weights, rebal, pay, mi + 1, data.cashRate);
          tpState = { positions: tr.positions, cash: tr.cash }; tpCost += pay; tpCash *= 1 + d.bankM;
          if (tpCost > 0 && tr.value >= tpCost * (1 + tp.x)) {
            // tr.value 只是持仓(已落袋的 tpCash 不在里面),卖出额直接按持仓的 y 算
            var proceeds = tr.value * tp.y, keep = 1 - tp.y;
            tpState.positions = tpState.positions.map(function (v) { return v * keep; }); tpState.cash *= keep;
            tpCash += proceeds; tpCost = tr.value - proceeds; sold = true;
          }
        }
      }
      unit *= 1 + r; peak = Math.max(peak, unit); dd = Math.min(dd, unit / peak - 1);
      var dipTriggeredNow = dipBuy && !taking && pay > 0 && (1 - unit / peak) >= dipBuy.x;
      var dbPay = dipTriggeredNow ? pay * dipBuy.m : pay;
      if (dipTriggeredNow) dbTriggered = true;
      var take = 0;
      if (key !== "mix") bal = bal * (1 + r) + pay;
      if (key !== "mix") one *= 1 + r;
      if (dipBuy) {
        dbCost += dbPay;
        if (key === "mix") {
          var dr = mixStep(dbState.positions, dbState.cash, rs, data.weights, rebal, dbPay, mi + 1, data.cashRate);
          dbState = { positions: dr.positions, cash: dr.cash }; dbBal = dr.value;
        } else {
          dbBal = dbBal * (1 + r) + dbPay;
        }
      }
      if (tp && key !== "mix") {
        pos = pos * (1 + r) + pay; cost += pay; cash *= 1 + d.bankM;
        // 浮盈到线:卖出 y,剩下的持仓成本按现价重新起算(要再涨 x 才会再卖)
        if (cost > 0 && pos >= cost * (1 + tp.x)) { cash += pos * tp.y; pos *= 1 - tp.y; cost = pos; sold = true; }
        if (taking) {              // 取钱先动现金,不够再卖持仓;都不够就只能取出剩下的
          var got = Math.min(spendNow, cash + pos), fromCash = Math.min(cash, got), lack = got - fromCash;
          cash -= fromCash; tpDrawn += got;
          if (lack > 0) { cost *= pos > lack ? 1 - lack / pos : 0; pos = Math.max(0, pos - lack); }
        }
      }
      if (taking) {
        take = Math.min(spendNow, bal);
        var take1 = Math.min(spendNow, one);   // 余额不够时只能取出剩下的
        bal -= take; drawn += take;
        if (key === "mix") mixWithdraw(mixState, take);
        if (key === "mix" && tp) {
          var tpValue = tpState.positions[0] + tpState.positions[1] + tpState.cash + tpCash;
          var tpTake = Math.min(spendNow, tpValue), fromTpCash = Math.min(tpCash, tpTake), fromMix = tpTake - fromTpCash;
          tpCash -= fromTpCash;
          if (fromMix > 0) mixWithdraw(tpState, fromMix);
          tpDrawn += tpTake;
        }
        one -= take1; oneDrawn += take1;
        if (key === "mix") mixWithdraw(oneState, take1);   // 对照组的持仓也要真的扣掉,不然取出的钱还留在里面继续涨
        var dbTake = 0;
        if (dipBuy) {
          dbTake = Math.min(spendNow, dbBal);
          dbBal -= dbTake; dbDrawn += dbTake;
          if (key === "mix") mixWithdraw(dbState, dbTake);
        }
        if (bal <= 0 && !emptyM) emptyM = mi + 1;                        // 取空了:记下是第几个月
      } else {
        if (inv[mi] > 0 && bal / inv[mi] - 1 < dip) dip = bal / inv[mi] - 1;
        if (acc > 0 && one / acc - 1 < oneDip) oneDip = one / acc - 1;
        if (tp && inv[mi] > 0) {
          var tpValue = key === "mix" ? tpState.positions[0] + tpState.positions[1] + tpState.cash + tpCash : pos + cash;
          if (tpValue / inv[mi] - 1 < tpDip) tpDip = tpValue / inv[mi] - 1;
        }
        if (dipBuy && dbCost > 0 && dbBal / dbCost - 1 < dbDip) dbDip = dbBal / dbCost - 1;
      }
      if (flows) flows.push(take - pay);
      if (dbFlows) dbFlows.push((taking ? dbTake : 0) - dbPay);
      if (withDetail && (mi + 1) % 12 === 0) bands[(mi + 1) / 12].push(bal);
    }
    var tot = bal + drawn;
    if (flows) flows[need] += bal;
    var irr = flows ? btIRR(flows) : null;
    if (irr !== null) annuals.push(irr);
    if (dd < ddWorst.v) ddWorst = { v: dd, s: s };
    ones.push(one);
    if (one + oneDrawn > tot) oneWin++;
    if (oneDip < oneDeep) oneDeep = oneDip;
    if (tp) {
      var tpEnd = key === "mix" ? tpState.positions[0] + tpState.positions[1] + tpState.cash + tpCash : pos + cash;
      tps.push(tpEnd);
      if (tpEnd + tpDrawn > tot) tpWin++;
      if (tpDip < tpDeep) tpDeep = tpDip;
      if (sold) tpHit++;
    }
    if (dipBuy) {
      dipEnds.push(dbBal);
      dipCosts.push(dbCost);
      if (dbBal + dbDrawn > tot) dipWin++;
      if (dbDip < dipDeep) dipDeep = dbDip;
      if (dbTriggered) dipHit++;
      if (dbFlows) {
        dbFlows[need] += dbBal;
        var dbIrr = btIRR(dbFlows);
        if (dbIrr !== null) {
          dipIrrs.push(dbIrr);
          if (irr !== null && dbIrr > irr) dipIrrWin++;
        }
      }
    }
    dips.push(dip);
    if (!deep || dip < deep.v) deep = { v: dip, s: s };
    finals.push(bal); tots.push(tot); ends.push({ v: tot, s: s, irr: irr });
    if (d.goalTarget > 0 && bal >= d.goalTarget) goalHits++;
    if (tot < prin) lost++;
    if (tot > flatTot) beat++;
    if (!worst || tot < worst.tot) worst = { val: bal, tot: tot, s: s, irr: irr };
    if (!best  || tot > best.tot)  best  = { val: bal, tot: tot, s: s, irr: irr };
    if (emptyM) { ruin++; if (!ruinFirst || emptyM < ruinFirst.m) ruinFirst = { m: emptyM, s: s }; }
  }
  function median(a) {
    a.sort(function (x, y) { return x - y; });
    var m = Math.floor(a.length / 2);
    return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2;
  }
  ends.sort(function (a, b) { return a.v - b.v; });
  var n = finals.length;
  return {
    data: data, fxOn: fxOn,                      // 实际用来回测的那条数据(计入汇率时是折算、裁剪过的)
    irr: annuals.length ? { med: btQuantile(annuals, 0.5), count: annuals.length } : null,
    ddWorst: ddWorst,
    band: withDetail ? { lo: bands.map(function (a) { return btQuantile(a, 0.25); }), hi: bands.map(function (a) { return btQuantile(a, 0.75); }) } : null,
    // 一次性投入对照;没有后续定投时两者是一回事,不给
    one: acc > d.lump ? { winPct: oneWin / n * 100, dip: oneDeep, med: median(ones) } : null,
    // 止盈对照(规则见 tpRule);和「一直拿着」逐个窗口比
    tp: tp ? { x: tp.x, y: tp.y, winPct: tpWin / n * 100, hitPct: tpHit / n * 100, dip: tpDeep, med: median(tps) } : null,
    // 回撤加仓对照(规则见 dipRule)
    dipBuy: dipBuy ? {
      x: dipBuy.x, m: dipBuy.m, winPct: dipWin / n * 100,
      irrWinPct: dipIrrs.length ? dipIrrWin / dipIrrs.length * 100 : null,
      irrMed: dipIrrs.length ? btQuantile(dipIrrs, 0.5) : null,
      hitPct: dipHit / n * 100, dip: dipDeep, med: median(dipEnds), medCost: median(dipCosts),
    } : null,
    // 设了停投后支出才有:途中把账户取空的窗口占比、个数,以及最早取空的那个窗口
    ruin: taking0 ? { pct: ruin / n * 100, n: ruin, first: ruinFirst } : null,
    rets: rets, inv: inv, medS: ends[Math.floor(n / 2)].s, medWindowIRR: ends[Math.floor(n / 2)].irr,
    dipWorst: deep, dipMed: median(dips),
    // med、worst.val、best.val 是期末市值;medTot、.tot 是「期末市值 + 途中取出」(没设支出时两者相等)
    count: n, med: median(finals), medTot: median(tots), worst: worst, best: best,
    lossPct: lost / n * 100, beatPct: beat / n * 100,
    goalPct: d.goalTarget > 0 ? goalHits / n * 100 : null,
    minS: minS, maxS: maxS, need: need,
    winYrs: winYrs, divOn: divOn,
  };
}
function btPath(d, rets, s, strategy) {   // 起点 s 的窗口逐月市值,算法同 backtest 的内层循环
  var bal = d.lump, out = [bal], stopM = d.stop > 0 ? d.stop * 12 : Infinity;
  if (strategy === "one") {
    for (var k = 0; k < d.yrs * 12; k++) bal += d.payAt(k);
    out[0] = bal;
  }
  var cost = bal, cash = 0, unit = 1, peak = 1;
  for (var mi = 0; mi < d.yrs * 12; mi++) {
    var r = rets[s + mi];
    unit *= 1 + r; peak = Math.max(peak, unit);
    var pay = strategy === "one" ? 0 : d.payAt(mi);
    var taking = d.stop > 0 && mi >= stopM && d.spend > 0;
    if (strategy === "dip" && d.dipBuy && !taking && pay > 0 && (1 - unit / peak) >= d.dipBuy.x) {
      pay *= d.dipBuy.m;
    }
    bal = bal * (1 + r) + pay;
    if (strategy === "tp" && d.tp) {
      cash *= 1 + d.bankM; cost += pay;
      if (cost > 0 && bal >= cost * (1 + d.tp.x)) {
        cash += bal * d.tp.y; bal *= 1 - d.tp.y; cost = bal;
      }
    }
    if (d.stop > 0 && mi >= stopM && d.spend > 0) {
      var spending = d.spendAt ? d.spendAt(mi) : d.spend;
      var fromCash = Math.min(cash, spending), lack = Math.min(bal, spending - fromCash);
      cash -= fromCash;
      cost *= bal > lack ? 1 - lack / bal : 0;
      bal -= lack;
    }
    out.push(bal + cash);
  }
  return out;
}
function btMixPath(d, bt, s, strategy) {
  var data = bt.data, weights = data.weights, mode = data.rebal, totalPay = 0;
  for (var k = 0; k < d.yrs * 12; k++) totalPay += d.payAt(k);
  var initial = strategy === "one" ? d.lump + totalPay : d.lump;
  var state = mixInitial(initial, weights), out = [initial], cost = initial, tpCash = 0, sold = false, unit = 1, peak = 1;
  for (var mi = 0; mi < d.yrs * 12; mi++) {
    var pay = strategy === "one" ? 0 : d.payAt(mi), idx = s + mi;
    var rs = [data.assetRets[0][idx], data.assetRets[1][idx]];
    var taking = d.stop > 0 && mi >= d.stop * 12 && d.spend > 0;
    if (strategy === "dip" && d.dipBuy && !taking && pay > 0) {
      var probe = mixStep(state.positions, state.cash, rs, weights, mode, 0, mi + 1, data.cashRate);
      unit *= 1 + probe.return; peak = Math.max(peak, unit);
      if ((1 - unit / peak) >= d.dipBuy.x) pay *= d.dipBuy.m;
    }
    var step = mixStep(state.positions, state.cash, rs, weights, mode, pay, mi + 1, data.cashRate);
    if (strategy !== "dip") { unit *= 1 + step.return; peak = Math.max(peak, unit); }
    state = { positions: step.positions, cash: step.cash };
    var cash = state.cash;
    if (strategy === "tp" && d.tp) {
      cost += pay; tpCash *= 1 + d.bankM;
      if (cost > 0 && step.value >= cost * (1 + d.tp.x)) {
        var proceeds = step.value * d.tp.y, keep = 1 - d.tp.y;
        state.positions = state.positions.map(function (v) { return v * keep; });
        state.cash *= keep; tpCash += proceeds; cost = step.value - proceeds; sold = true;
      }
    }
    var value = strategy === "tp" ? state.positions[0] + state.positions[1] + state.cash + tpCash : step.value;
    if (d.stop > 0 && mi >= d.stop * 12 && d.spend > 0) {
      var spend = d.spendAt ? d.spendAt(mi) : d.spend, take = Math.min(spend, value);
      if (strategy === "tp") {
        var fromCash = Math.min(tpCash, take); tpCash -= fromCash;
        if (take > fromCash) mixWithdraw(state, take - fromCash);
        value = state.positions[0] + state.positions[1] + state.cash + tpCash;
      } else { mixWithdraw(state, take); value -= take; }
    }
    out.push(value);
  }
  return out;
}

function backtestSpecificStart(d, data, startYm, opts) {
  if (!data || data.err || !Array.isArray(data.closes) || data.closes.length < 2) {
    return { err: "暂无可用历史数据。" };
  }
  var startAbs = absIndexOf(data.start);
  var reqAbs = absIndexOf(startYm);
  if (startAbs == null || reqAbs == null) return { err: "起始月份格式无效。" };
  var s = reqAbs - startAbs;
  var totalMonths = data.closes.length - 1;
  if (s < 0 || s >= totalMonths) {
    return { err: "所选起点超出当前标的历史范围（" + data.start + "～" + data.end + "）。" };
  }
  var isMix = !!data.assetRets;
  var divOn = !!(opts && opts.divOn);
  var annualYield = (opts && opts.annualYield) || 0;
  var fee = (opts && opts.fee) || 0;
  var feeM = fee / 1200;
  var divM = divOn ? Math.pow(1 + annualYield, 1 / 12) - 1 : 0;
  var rets = [];
  if (isMix) {
    rets = data.returns;
  } else {
    for (var i = 0; i < totalMonths; i++) {
      rets.push(data.closes[i + 1] / data.closes[i] - 1 + divM - feeM);
    }
  }
  var targetMonths = d.yrs * 12;
  var elapsed = Math.min(targetMonths, rets.length - s);
  var stopM = d.stop > 0 ? d.stop * 12 : Infinity;
  var bal = d.lump;
  var state = isMix ? mixInitial(d.lump, data.weights) : null;
  var contributed = d.lump;
  var withdrawn = 0;
  var flows = [-d.lump];
  var maxLossPct = 0;
  var maxLossYm = "";
  var curUnder = 0;
  var curUnderStart = "";
  var longestUnder = 0;
  var longestStart = "";
  var longestRecover = "";
  var stillUnder = false;
  var series = [{ ym: ymLabel(reqAbs, 0), contributed: contributed, value: bal }];

  for (var mi = 0; mi < elapsed; mi++) {
    var pay = d.payAt(mi);
    var take = 0;
    if (isMix) {
      var idx = s + mi;
      var rs = [data.assetRets[0][idx], data.assetRets[1][idx]];
      var step = mixStep(state.positions, state.cash, rs, data.weights, data.rebal, pay, mi + 1, data.cashRate);
      state = { positions: step.positions, cash: step.cash };
      bal = step.value;
      if (d.stop > 0 && mi >= stopM && d.spend > 0) {
        var sp = d.spendAt ? d.spendAt(mi) : d.spend;
        take = mixWithdraw(state, sp);
        bal -= take;
      }
    } else {
      bal = bal * (1 + rets[s + mi]) + pay;
      if (d.stop > 0 && mi >= stopM && d.spend > 0) {
        var sp2 = d.spendAt ? d.spendAt(mi) : d.spend;
        take = Math.min(bal, sp2);
        bal -= take;
      }
    }
    contributed += pay;
    withdrawn += take;
    flows.push(take - pay);
    var ym = ymLabel(reqAbs, mi + 1);
    var tot = bal + withdrawn;
    if (contributed > 0 && tot < contributed) {
      var lossPct = (tot - contributed) / contributed;
      if (lossPct < maxLossPct) {
        maxLossPct = lossPct;
        maxLossYm = ym;
      }
      if (curUnder === 0) curUnderStart = ym;
      curUnder += 1;
    } else {
      if (curUnder > longestUnder) {
        longestUnder = curUnder;
        longestStart = curUnderStart;
        longestRecover = ym;
        stillUnder = false;
      }
      curUnder = 0;
      curUnderStart = "";
    }
    series.push({ ym: ym, contributed: contributed, value: bal });
  }
  if (curUnder > longestUnder) {
    longestUnder = curUnder;
    longestStart = curUnderStart;
    longestRecover = "";
    stillUnder = true;
  }
  flows[flows.length - 1] += bal;
  var irr = btIRR(flows);
  var totalVal = bal + withdrawn;
  return {
    startYm: ymLabel(reqAbs, 0),
    endYm: ymLabel(reqAbs, elapsed),
    elapsedMonths: elapsed,
    targetMonths: targetMonths,
    contributed: contributed,
    value: bal,
    withdrawn: withdrawn,
    gain: totalVal - contributed,
    returnPct: contributed > 0 ? (totalVal - contributed) / contributed * 100 : 0,
    irr: irr,
    maxLossPct: maxLossPct * 100,
    maxLossYm: maxLossYm,
    longestUnderwaterMonths: longestUnder,
    longestUnderwaterStartYm: longestStart,
    longestUnderwaterRecoveryYm: longestRecover,
    stillUnderwater: stillUnder,
    series: series,
  };
}

export { fxApply, buildMixData, mixStep, mixInitial, runBacktest, btPath, btMixPath, backtestSpecificStart };
