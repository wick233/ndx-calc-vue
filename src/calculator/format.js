// 概率类的百分比(拼进 innerHTML 用,所以尖括号是转义过的):不到 1% 但不是 0 时写「<1%」,
// 免得出现「0%」后面却跟着「有 3 个窗口」;接近但没到 100% 同理
function pctTxt(p) { return p > 0 && p < 1 ? "&lt;1%" : p > 99 && p < 100 ? "&gt;99%" : p.toFixed(0) + "%"; }
// 比例:最多一位小数、不带多余的 0,如「60%」「33.3%」
function pc1(v) { return parseFloat((v * 100).toFixed(1)) + "%"; }
function formatContribution(value) { return value.toLocaleString("zh-CN", { maximumFractionDigits: 2 }); }
export { pctTxt, pc1, formatContribution };
