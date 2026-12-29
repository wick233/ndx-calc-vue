import { computed } from 'vue';
import { solveMon } from '../core/calculator-projection.js';
import { yuan } from './chart-utils.js';
import { formatContribution } from './format.js';

export function useContributionGoal({ projection, compute, contribution: frequency, limits, s }) {
  function goalEndValue(mon) {
    var pts = compute(mon).pts;
    return pts[pts.length - 1].val;
  }
  return computed(() => {
    const d = projection.value;
    const contribution = frequency.value;
    const goalPeriodAmount = monthly => Math.ceil(monthly * 1200 / contribution.periods) / 100;
    let goalMon, goalAmt, goalBaseText, text;
    var income = parseFloat(s.goalIncome) || 0;
    var monthlyTarget = income;
    var goal = income > 0 ? 0 : parseFloat(s.goal) * 1e4, realTxt = "", monthlyRate = d.mrate;
    if (income > 0) {
      if (s.goalReal && d.infl > 0) {
        income *= Math.pow(1 + d.infl, d.yrs);
        realTxt = "按今天购买力折算，届时月收益目标 " + yuan(income) + "；";
      }
      goal = monthlyRate > 0 ? income / monthlyRate : 0;
      realTxt += "月收益目标 " + yuan(income) + "，按净月化 " + (monthlyRate * 100).toFixed(3) + "% 需期末市值 " + yuan(goal) + "；";
    }
    goalMon = null;
    // 「按今天的购买力」:目标先按通胀放大到期末那年的等值金额,再反推
    if (income <= 0 && goal > 0 && s.goalReal && d.infl > 0) {
      goal *= Math.pow(1 + d.infl, d.yrs);
      realTxt = "按 " + (d.infl * 100).toFixed(1) + "% 通胀，届时需要 " + yuan(goal) + "；";
    }
    goalAmt = goal > 0 ? goal : 0;      // 回测那边按历史行情再反推一遍时用(见 solveHistMon)
    if (income > 0 && goal <= 0) {
      goalBaseText = "";
      text = "→ 净月收益率需大于 0 才能反推";
    } else if (goal > 0) {
      var m = solveMon(goal, goalEndValue);
      var monthlyValues = income > 0 && m != null && m * 12 / contribution.periods <= limits.value.max ? compute(m, true).monthlyValues : null;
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
        var periodText = s.frequency === 'monthly' ? "" : "，折合" + contribution.label + " " + formatContribution(goalPeriodAmount(goalMon)) + " 元";
        goalBaseText = "→ 等效每月需投 " + formatContribution(goalMon) + " 元" + periodText + "（" + realTxt + "按净年化 " +
          (d.net * 100).toFixed(1) + "%、" + d.yrs + " 年" +
          (d.growthOn ? "，此为第 1 年金额，之后逐年 +" + (d.growth * 100).toFixed(1) + "%" : "") +
          (d.stop > 0 && d.stop < d.yrs ? "，第 " + d.stop + " 年停投" +
            (d.spend > 0 ? "、取用首月取 " + yuan(d.spendAt(d.stop * 12)) + (d.spendInfl ? "，以后随通胀上调" : "") : "") : "") + "）";
      }
      if (monthlyValues) {
        var inflation = s.goalReal ? d.infl : 0;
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
      text = goalBaseText;
    } else {
      goalBaseText = "";
      text = "—— 填个期末市值或每月收益目标，算出每月要投多少";
    }
    return { text, amount: goalAmt, target: goalMon == null ? null : Math.min(goalPeriodAmount(goalMon), limits.value.max) };
  });
}
