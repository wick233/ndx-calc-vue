import { fxApply, buildMixData, runBacktest } from '../core/backtest.js';
import { IDX } from './market-data.js';
export function createSimulation({ s, idxKey, readVal, compute }, idxData) {
  // 当前选的再平衡方式,说明文字里用
  function rebalTxt() {
    return { "1": "每月恢复目标权重", "3": "每季度恢复目标权重", "new": "只用新增资金补偏少的部分、不卖出" }[s.rebalance || "1"];
  }
  function mixWeights() {
    const n = Number(s.mixn), sp = Number(s.mixs);
    if (!s.mixn || !s.mixs || !Number.isFinite(n + sp) || n < 0 || sp < 0 || n + sp > 100) return null;
    return [n / 100, sp / 100, (100 - (n + sp)) / 100];
  }
  function mixData(weights, mode) {
    return buildMixData([idxData('ndx'), idxData('spx')], {
      weights: weights || mixWeights(), mode: mode || s.rebalance || '1',
      fxOn: s.btfx === '1', fxData: window.FX_DATA,
      divOn: s.btdiv === '1', yields: [IDX.ndx.yld, IDX.spx.yld], fee: readVal('fee'),
    });
  }

  function backtest(d, key, weights, withDetail, withIRR) {
    key = key || idxKey();
    var prof = IDX[key], rebal = s.rebalance || '1';
    var data = key === 'mix' ? mixData(weights, rebal) : idxData(key);
    if (data && data.err) return data;
    if (!data) return { brief: '数据未加载', err: prof.name + ' 数据未加载——请在同目录放 ' + prof.extFile +
      '（由 update_ndx.sh 生成），或改用纳斯达克100' };
    var fxOn = s.btfx === '1';
    if (fxOn && key !== 'mix') {
      data = fxApply(data, window.FX_DATA);
      if (!data) return { brief: '汇率数据未加载', err: '汇率数据未加载——请在同目录放 fx-data.js（由 update_ndx.sh 生成），或把「汇率」改回「不计汇率」' };
    }
    return runBacktest(d, { key, name: prof.name, data, rebal, fxOn,
      divOn: s.btdiv === '1', dividendYield: prof.yld, fee: readVal('fee'),
      winYrs: Math.round(parseFloat(s.btwin) || 0), withDetail, withIRR });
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
  return { mixData, mixWeights, rebalTxt, backtest, solveHistMon };
}
