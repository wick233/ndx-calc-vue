function absIndexOf(s) {
  var p = String(s || "").split("-"), y = +p[0], m = +p[1];
  return (y && m >= 1 && m <= 12) ? y * 12 + (m - 1) : null;
}
// 第 mi 个月(0起)的日历标签,如 2031-09;startAbs 无效返回 ""
function ymLabel(startAbs, mi) {
  if (startAbs == null) return "";
  var t = startAbs + mi;
  return Math.floor(t / 12) + "-" + String(t % 12 + 1).padStart(2, "0");
}

function endAbs(s) { return absIndexOf(s.start) + s.closes.length - 1; }

export { absIndexOf, ymLabel, endAbs };
