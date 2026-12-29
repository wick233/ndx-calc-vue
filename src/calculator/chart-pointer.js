// 统一使用 Pointer Events：触屏轻点/横向拖动看浮层，纵向滑屏交还给页面（配合 svg touch-action: pan-y）
export function bindChartPointer(rect, show, hide) {
  let activePointer = null;
  rect.addEventListener("pointerdown", function (e) {
    activePointer = e.pointerId;
    show(e);
  });
  rect.addEventListener("pointermove", function (e) {
    if (e.pointerType === "mouse" || activePointer === e.pointerId) show(e);
  });
  rect.addEventListener("pointerup", function () { activePointer = null; });
  rect.addEventListener("pointercancel", function () { activePointer = null; hide(); });
  rect.addEventListener("pointerleave", function (e) {
    if (e.pointerType === "mouse") hide();
  });
}
