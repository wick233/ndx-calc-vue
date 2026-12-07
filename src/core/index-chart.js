import { computePriceMetrics } from './stock-metrics.js';

const RANGE_MONTHS = {
  '1mo': 1,
  '3mo': 3,
  '6mo': 6,
  '1y': 12,
  '2y': 24,
  '5y': 60,
  max: 0,
};

/**
 * Parse OHLCV bar tuples `[date, open, close, low, high, volume]` into sorted bar objects.
 */
export function parseIndexBars(rawBars) {
  if (!Array.isArray(rawBars)) return [];
  const bars = [];
  for (const row of rawBars) {
    if (!Array.isArray(row) || row.length < 5) continue;
    const [date, open, close, low, high, volume = 0] = row;
    if (typeof date !== 'string' || !date) continue;
    const time = Date.parse(`${date}T00:00:00Z`);
    if (!Number.isFinite(time)) continue;
    if (![open, close, low, high].every(v => Number.isFinite(v) && v > 0)) continue;
    bars.push({
      date,
      time,
      open,
      close,
      low,
      high,
      volume: Number.isFinite(volume) && volume >= 0 ? volume : 0,
    });
  }
  bars.sort((a, b) => a.time - b.time);
  return bars;
}

/**
 * Convert bundled monthly close snapshot (`window.NDX_DATA` / `window.SPX_DATA`) into bar objects.
 */
export function fallbackMonthlyIndexBars(data) {
  const values = data?.closes;
  if (!Array.isArray(values) || !/^\d{4}-(0[1-9]|1[0-2])$/.test(data?.start || '') || data.months !== values.length) {
    return [];
  }
  const [year, month] = data.start.split('-').map(Number);
  const bars = [];
  for (let i = 0; i < values.length; i++) {
    const close = values[i];
    if (!Number.isFinite(close) || close <= 0) return [];
    const ym = new Date(Date.UTC(year, month - 1 + i, 1)).toISOString().slice(0, 7);
    const date = `${ym}-01`;
    bars.push({
      date,
      label: ym,
      time: Date.parse(`${date}T00:00:00Z`),
      open: close,
      high: close,
      low: close,
      close,
      volume: 0,
      monthly: true,
    });
  }
  return bars;
}

/**
 * Slice monthly or daily bars by a preset range key (`1mo`, `3mo`, `6mo`, `1y`, `2y`, `5y`, `max`).
 */
export function sliceBarsByRange(bars, range) {
  if (!Array.isArray(bars) || !bars.length) return [];
  const months = RANGE_MONTHS[range] ?? 0;
  if (!months) return bars;
  const lastTime = bars[bars.length - 1].time;
  const dt = new Date(lastTime);
  const cutoff = Date.UTC(dt.getUTCFullYear(), dt.getUTCMonth() - months, dt.getUTCDate());
  const sliced = bars.filter(bar => bar.time >= cutoff);
  return sliced.length >= 2 ? sliced : bars.slice(-Math.min(bars.length, 2));
}

/**
 * Compute simple moving average series for a given bar array and window period.
 */
export function computeMovingAverage(bars, period) {
  if (!Array.isArray(bars) || !Number.isInteger(period) || period < 2 || bars.length < period) {
    return [];
  }
  const points = [];
  let sum = 0;
  for (let i = 0; i < bars.length; i++) {
    sum += bars[i].close;
    if (i >= period) sum -= bars[i - period].close;
    if (i >= period - 1) {
      points.push({ time: bars[i].time, value: sum / period });
    }
  }
  return points;
}

/**
 * Compute summary stats (latest close, daily move, period return, drawdowns, volatility) for index bars.
 */
export function computeIndexStats(bars, prevClose = null) {
  if (!Array.isArray(bars) || !bars.length) return null;
  const latest = bars[bars.length - 1];
  const prevBarClose = bars.length >= 2 ? bars[bars.length - 2].close : prevClose;
  const hasPrev = Number.isFinite(prevBarClose) && prevBarClose > 0;
  const dailyChange = hasPrev ? latest.close - prevBarClose : null;
  const dailyChangePct = hasPrev ? (latest.close / prevBarClose - 1) * 100 : null;
  const metrics = computePriceMetrics(bars.map(bar => ({ date: bar.label || bar.date, value: bar.close })));
  return {
    ...(metrics || {
      start: latest.close,
      returnPct: null,
      high: latest.high,
      highDate: latest.label || latest.date,
      low: latest.low,
      lowDate: latest.label || latest.date,
      drawdownFromHigh: 0,
      maxDrawdown: 0,
      annualizedVolatility: null,
    }),
    latest,
    dailyChange,
    dailyChangePct,
  };
}

/**
 * Build normalized percentage return series aligned on the common overlapping start time.
 */
export function buildIndexComparisonSeries(entries) {
  const valid = entries.filter(item => Array.isArray(item?.bars) && item.bars.length >= 2);
  if (!valid.length) return [];
  const commonStart = Math.max(...valid.map(item => item.bars[0].time));
  return valid.flatMap(item => {
    const aligned = item.bars.filter(bar => bar.time >= commonStart && bar.close > 0);
    if (aligned.length < 2) return [];
    const base = aligned[0].close;
    return [{
      name: item.name,
      points: aligned.map(bar => ({
        time: bar.time,
        value: (bar.close / base - 1) * 100,
      })),
    }];
  });
}
