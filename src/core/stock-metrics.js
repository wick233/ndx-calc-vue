export function computePriceMetrics(points) {
  if (!Array.isArray(points)) return null;
  const clean = points.filter(point => Number.isFinite(point?.value) && point.value > 0);
  if (clean.length < 2) return null;

  const start = clean[0].value;
  const latest = clean[clean.length - 1].value;
  let high = clean[0].value;
  let highDate = clean[0].date || '';
  let low = clean[0].value;
  let lowDate = clean[0].date || '';
  let runningPeak = clean[0].value;
  let maxDrawdown = 0;
  const returns = [];

  for (let i = 0; i < clean.length; i++) {
    const { value, date = '' } = clean[i];
    if (value > high) { high = value; highDate = date; }
    if (value < low) { low = value; lowDate = date; }
    if (value > runningPeak) runningPeak = value;
    const dd = (value / runningPeak - 1) * 100;
    if (dd < maxDrawdown) maxDrawdown = dd;
    if (i > 0) returns.push(value / clean[i - 1].value - 1);
  }

  let annualizedVolatility = null;
  if (returns.length >= 4) {
    const mean = returns.reduce((sum, r) => sum + r, 0) / returns.length;
    const variance = returns.reduce((sum, r) => sum + (r - mean) ** 2, 0) / (returns.length - 1);
    annualizedVolatility = Math.sqrt(variance * 252) * 100;
  }

  return {
    start,
    latest,
    returnPct: (latest / start - 1) * 100,
    high,
    highDate,
    low,
    lowDate,
    drawdownFromHigh: (latest / high - 1) * 100,
    maxDrawdown,
    annualizedVolatility,
  };
}
