export function yuan(v) {
  var s = v < 0 ? "-" : "", a = Math.abs(v);
  if (a >= 1e8) return s + (a / 1e8).toFixed(2) + " 亿";
  if (a >= 1e4) return s + (a / 1e4).toFixed(a >= 1e6 ? 0 : 1) + " 万";
  return s + Math.round(a).toLocaleString("zh-CN") + " 元";
}
export function axisFmt(v) {
  var a = Math.abs(v);
  if (a >= 1e8) return (v / 1e8).toFixed(1) + "亿";
  if (a >= 1e4) return Math.round(v / 1e4) + "万";
  return String(Math.round(v));
}

const SVG = "http://www.w3.org/2000/svg";
export function mk(tag, attrs) {
  var n = document.createElementNS(SVG, tag);
  for (var k in attrs) n.setAttribute(k, attrs[k]);
  return n;
}
export function niceTicks(max) {
  if (max <= 0) return [0, 1];
  var raw = max / 5, mag = Math.pow(10, Math.floor(Math.log10(raw))), n = raw / mag;
  var step = (n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10) * mag;
  // 顶端刻度必须 >= 最大值。此前循环停在 max 以下，ymax 比数据还小，
  // 曲线就会冲出画布顶部被裁掉（116 万配 100 万的刻度顶）
  var top = Math.ceil(max / step) * step, out = [];
  for (var v = 0; v <= top + step * 0.001; v += step) out.push(v);
  return out;
}
