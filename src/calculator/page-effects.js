const THEME_KEY = 'qd_theme';

export function bindPageEffects({ cbox, redrawIfVisible, performReset, listen, signal }) {
  var resetDlg = document.getElementById("reset_dlg");
  if (resetDlg) {
    listen(resetDlg, "close", function () {
      var val = resetDlg.returnValue;
      resetDlg.returnValue = "";
      if (val === "confirm") performReset();
    });
    // 为尚不支持 closedby="any" 的浏览器（如 Safari）补充轻点遮罩关闭兜底
    if (!("closedBy" in HTMLDialogElement.prototype)) {
      var outside = function (e) {
        var r = resetDlg.getBoundingClientRect();
        return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
      };
      var pressedOut = false;
      listen(resetDlg, "pointerdown", function (e) { pressedOut = outside(e); });
      listen(resetDlg, "pointerup", function (e) { if (pressedOut && outside(e)) resetDlg.close(); });
    }
  }
  // 默认不打 data-theme 标记，让「跟随系统」正常生效；
  // 只有用户点了按钮才落一个显式标记（两个方向都要能压过系统设置），并记进 localStorage，
  // 下次打开由 <head> 里的早期脚本先套上。「清空恢复默认」会把它一起清掉，回到跟随系统。
  var tb = document.getElementById("theme"), mq = window.matchMedia("(prefers-color-scheme: dark)");
  function resolved() {
    return document.documentElement.getAttribute("data-theme") || (mq.matches ? "dark" : "light");
  }
  function syncLabel() { tb.textContent = resolved() === "dark" ? "切换浅色" : "切换深色"; }
  listen(tb, "click", function () {
    var next = resolved() === "dark" ? "light" : "dark";
    document.documentElement.setAttribute("data-theme", next);
    try { localStorage.setItem(THEME_KEY, next); } catch { /* 无痕模式等:这次照样生效,只是记不住 */ }
    syncLabel(); redrawIfVisible();
  });
  listen(mq, "change", function () { syncLabel(); redrawIfVisible(); });
  syncLabel();
  // 只监听 window.resize 会漏掉几种情况：首次布局尚未定稿、滚动条出现导致卡片变窄、
  // 字体加载完成后回流、卡片自身宽度变化——画布会停在过时的宽度上，多出的部分被裁掉。
  // 直接盯住图表容器本身，宽度一变只重绘 SVG，不重跑整套历史回测，避免卡顿。
  const observers = [];
  const observe = (observer, el) => {
    observers.push(observer);
    observer.observe(el);
  };
  if (window.ResizeObserver) {
    var lastW = 0;
    observe(new ResizeObserver(function (es) {
      var w = Math.round(es[0].contentRect.width);
      if (w && w !== lastW) { lastW = w; redrawIfVisible(); }   // 只认宽度变化，避免自触发
    }), cbox);
  } else {
    listen(window, "resize", redrawIfVisible);
  }
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(redrawIfVisible);

  // 滚过「期末账户市值」卡片后显示吸顶条，回到顶部自动隐藏
  (function () {
    var heroCard = document.getElementById("herocard"),
        stickyBar = document.getElementById("stickybar");
    if (!heroCard || !stickyBar || !window.IntersectionObserver) return;
    observe(new IntersectionObserver(function (entries) {
      if (signal.aborted) return;
      var show = !entries[0].isIntersecting && entries[0].boundingClientRect.top < 0;
      stickyBar.classList.toggle("on", show);
      stickyBar.setAttribute("aria-hidden", show ? "false" : "true");
    }, { threshold: 0 }), heroCard);
  })();
  return () => {
    for (const observer of observers) observer.disconnect();
  };
}
