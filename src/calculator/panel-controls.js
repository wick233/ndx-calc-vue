import { IDX } from './market-data.js';

// Adapter for the standalone backtest, allocation and header panels.
export function bindPanelControls({ s, selectIndex, idxKey }, mixWeights, listen) {
  const controls = {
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
    mixn: document.getElementById("n_mixn"),
    mixs: document.getElementById("n_mixs"),
  };
  const idxSeg = document.getElementById('idxseg');
  for (const [key, control] of Object.entries(controls)) {
    const checkbox = control.type === 'checkbox';
    listen(control, checkbox || control.tagName === 'SELECT' ? 'change' : 'input', () => {
      if (key === 'btidx') selectIndex(control.value);
      else s[key] = checkbox ? control.checked : control.value;
    });
  }
  listen(idxSeg, 'click', event => {
    const button = event.target.closest('[data-idx]');
    if (button) selectIndex(button.dataset.idx);
  });
  listen(document.getElementById('b_mix'), 'click', () => {
    if (!mixWeights()) return;
    selectIndex('mix');
    document.getElementById("backtest-title").scrollIntoView({ behavior: "smooth", block: "start" });
  });
  Array.prototype.forEach.call(document.querySelectorAll("[data-sync-select]"), function (grp) {
    var sel = document.getElementById(grp.getAttribute("data-sync-select"));
    if (!sel) return;
    listen(grp, "click", function (e) {
      var b = e.target.closest("button[data-val]");
      if (!b || b.getAttribute("data-val") === sel.value) return;
      sel.value = b.getAttribute("data-val");
      sel.dispatchEvent(new Event('change'));
    });
  });
  function syncSegControls() {
    Array.prototype.forEach.call(document.querySelectorAll("[data-sync-select]"), function (grp) {
      var sel = document.getElementById(grp.getAttribute("data-sync-select"));
      if (!sel) return;
      Array.prototype.forEach.call(grp.querySelectorAll("button[data-val]"), function (b) {
        b.setAttribute("aria-pressed", b.getAttribute("data-val") === sel.value ? "true" : "false");
      });
    });
  }
  let pageIdx;
  return function syncPanels() {
    for (const [key, control] of Object.entries(controls)) {
      if (control.type === 'checkbox') control.checked = s[key];
      else if (control.value !== s[key]) control.value = s[key];
    }
    syncSegControls();
    const key = idxKey();
    if (key === pageIdx) return;
    const prof = IDX[key];
    pageIdx = key;
    document.title = prof.title;
    document.getElementById("pagetitle").textContent = prof.title;
    document.getElementById("ddnote").textContent = prof.ddNote + "取钱的时点由不了你，所以这一行值得看。";
    controls.btdiv.options[0].textContent = key === "qqq" ? "分红再投资（复权收盘价）" : "加回分红（按指数股息率近似）";
    controls.btdiv.options[1].textContent = key === "qqq" ? "不含分红（拆股调整收盘价）" : "不含分红（纯价格指数）";
    Array.prototype.forEach.call(idxSeg.querySelectorAll("button"), function (b) {
      b.setAttribute("aria-pressed", b.getAttribute("data-idx") === key ? "true" : "false");
    });
    // 「组合再平衡」仅在选择组合或查看配置表时有意义，单指数下视觉弱化但保持可调
    var rebalCtrl = document.getElementById("rebal_ctrl");
    if (rebalCtrl) rebalCtrl.style.opacity = key === "mix" ? "1" : "0.75";
  }
}
