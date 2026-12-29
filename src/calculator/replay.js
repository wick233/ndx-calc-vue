import { IDX } from './market-data.js';
import { yuan } from './chart-utils.js';
import { drawReplayChart } from './backtest-charts.js';
import { backtestSpecificStart } from '../core/backtest.js';

export function createReplay({ s, readVal }, listen, current) {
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
      divOn: s.btdiv === "1",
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

    drawReplayChart(replaySvg, replayBox, res.series);
  }

  if (replayPresets) {
    listen(replayPresets, "click", function (e) {
      var btn = e.target.closest("[data-replay]");
      if (!btn || !replayInput) return;
      replayInput.value = btn.getAttribute("data-replay");
      const lastBtCtx = current();
      if (lastBtCtx && lastBtCtx.bt && !lastBtCtx.bt.err) {
        drawReplay(lastBtCtx.d, lastBtCtx.key, lastBtCtx.bt.data);
      }
    });
  }
  if (replayInput) {
    listen(replayInput, "change", function () {
      const lastBtCtx = current();
      if (lastBtCtx && lastBtCtx.bt && !lastBtCtx.bt.err) {
        drawReplay(lastBtCtx.d, lastBtCtx.key, lastBtCtx.bt.data);
      }
    });
  }
  return drawReplay;
}
