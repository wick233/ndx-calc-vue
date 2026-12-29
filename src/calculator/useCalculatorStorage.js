import { buildMixPlanDraft, storePlanDraft, consumeCalcDraft } from '../data/market-plan.js';
import { ref, onBeforeUnmount } from 'vue';
import { IDX } from './market-data.js';
/* ---------------- 参数持久化（localStorage） ---------------- */
var MODEL_VERSION = 3;
var SKEY = "qd_calc_state_v1",
    THEME_KEY = "qd_theme";      // 手动选的深/浅色;<head> 里那段早期脚本读的是同一个键
// 分享链接:整套参数放在网址 # 后面(不经过服务器)。带参数打开时以链接为准,
// 但不会覆盖对方浏览器里的存档——对方自己改了输入才会存。
function shareRaw() {
  var m = /^#s=(.+)/.exec(location.hash);
  if (!m) return null;
  try { return decodeURIComponent(m[1]); } catch { return null; }
}

export function useCalculatorStorage({ f, s, snapshot, restore, idxKey }, shareDataStamp, mixWeights) {
  const shareNote = ref('');
  const copied = ref(false);
  let timer, disposed = false;
  onBeforeUnmount(() => { disposed = true; clearTimeout(timer); });
  function saveState() {
    if (!s.save) return;
    try { localStorage.setItem(SKEY, JSON.stringify(snapshot())); } catch { /* private mode */ }
  }
  async function share() {
    const payload = { v: MODEL_VERSION, state: snapshot(), data: shareDataStamp() };
    const url = location.origin + location.pathname + '#s=' + encodeURIComponent(JSON.stringify(payload));
    try {
      await navigator.clipboard.writeText(url);
      if (disposed) return;
      copied.value = true;
      shareNote.value = "分享链接已复制到剪贴板，发送给他人打开即可复现当前参数。";
      clearTimeout(timer);
      timer = setTimeout(() => { copied.value = false; }, 1500);
    } catch {
      if (!disposed) window.prompt('复制这个链接：', url);
    }
  }
  function loadState() {
    var raw = shareRaw();
    if (!raw) { try { raw = localStorage.getItem(SKEY); } catch { return; } }
    if (!raw) return;
    try {
      var saved = JSON.parse(raw);
      if (saved && saved.v && saved.state) {
        restore(saved.state);
        var changed = saved.v !== MODEL_VERSION;
        var oldData = saved.data || {};
        ["ndx", "spx", "qqq", "fx"].forEach(function (k) {
          var now = shareDataStamp()[k], was = oldData[k];
          // 只比数据截止月份:更新日期每天都变,比它等于每次都提示
          if (!was || !now || was.end !== now.end) changed = true;
        });
        if (changed) shareNote.value = "分享参数已恢复；模型版本或行情数据与生成链接时不同，历史回测结果可能变化。链接不包含行情文件。";
      } else restore(saved); // 兼容旧版仅含参数的分享链接与本地存档
    } catch { /* 存档坏了就用默认值 */ }
  }
  // 清空恢复默认：通过原生模态 <dialog> 二次确认，防误触丢失参数与分段
  function performReset() {
    try { localStorage.removeItem(SKEY); localStorage.removeItem(THEME_KEY); } catch {}   // 深/浅色也回到跟随系统
    try { history.replaceState(null, "", location.pathname); } catch {}   // 去掉分享参数,否则刷新又恢复回来
    location.reload();
  }
  function hydrate() {
    loadState();
    const calcDraft = consumeCalcDraft();
    if (!calcDraft) return;
    if (['monthly', 'daily', 'weekly'].includes(calcDraft.frequency)) s.frequency = calcDraft.frequency;
    if (Number.isFinite(calcDraft.lump) && calcDraft.lump >= 0) f.lump = String(Math.round(calcDraft.lump));
    if (Number.isFinite(calcDraft.amount) && calcDraft.amount > 0) f.mon = String(Math.round(calcDraft.amount * 100) / 100);
    if (Number.isFinite(calcDraft.rate)) f.rate = String(calcDraft.rate);
    if (Number.isFinite(calcDraft.fee)) f.fee = String(calcDraft.fee);
    if (Number.isFinite(calcDraft.yrs)) f.yrs = String(Math.round(calcDraft.yrs));
    if (calcDraft.idx && IDX[calcDraft.idx]) s.btidx = calcDraft.idx;
    restore({ s: { frequency: s.frequency }, stages: [] });
  }
  function toPlan() {
    var key = idxKey();
    var rawAmt = parseFloat(f.mon);
    var rawLump = parseFloat(f.lump);
    var rawRate = parseFloat(f.rate);
    var rawYrs = parseInt(f.yrs, 10);
    var freq = s.frequency === "daily" ? "daily" : s.frequency === "weekly" ? "weekly" : "monthly";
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
  }
  return { hydrate, saveState, share, shareNote, copied, performReset, toPlan };
}
