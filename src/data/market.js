import { fundPresets } from './fund-disclosures.js';

const quarterlyNav = [
  { date: '2025-12-31', a: 2.0485, i: 2.0488, report: '2026/01/21/948850394801' },
  { date: '2026-03-31', a: 1.9020, i: 1.9022, report: '2026/04/21/748850506750' },
  { date: '2026-06-30', a: 2.3595, i: 2.3597, report: '2026/07/20/493896699097' },
  { date: '2026-09-30', a: 2.3425, i: 2.3427, report: '2026/10/26/167131493004' },
];

export const marketInstruments = [
  {
    code: 'QQQ', name: 'Invesco QQQ ETF', currency: 'USD',
    type: '美股 ETF', benchmark: '纳斯达克 100', aliases: 'NASDAQ 100 NDX 纳指',
    url: 'https://www.invesco.com/qqq-etf',
  },
  ...fundPresets.map(fund => ({
    code: fund.code, name: fund.name, currency: 'CNY', fund,
    type: fund.listed ? '场内 QDII ETF' : '场外 QDII 基金',
    benchmark: fund.listed ? '标普 500' : '纳斯达克 100',
    aliases: fund.listed ? 'S&P 500 SP500 SPX' : 'NASDAQ 100 NDX 纳指',
    url: `https://www.nffund.com/main/nffund/personal-financing/detail.shtml?fundCode=${fund.code}`,
    nav: fund.listed ? null : quarterlyNav.map(row => ({
      date: row.date,
      value: fund.code === '021000' ? row.i : row.a,
      source: `https://www.nffund.com/main/files/${row.report}.pdf`,
    })),
  })),
];

export function findMarketInstrument(code) {
  return marketInstruments.find(item => item.code === code);
}

export function qqqMonthlyPoints(data, adjusted) {
  const values = adjusted ? data?.adjusted : data?.closes;
  if (!Array.isArray(values) || !/^\d{4}-(0[1-9]|1[0-2])$/.test(data.start) || data.months !== values.length) return [];
  const [year, month] = data.start.split('-').map(Number);
  const dateAt = index => new Date(Date.UTC(year, month - 1 + index, 1)).toISOString().slice(0, 7);
  if (!values.length || dateAt(values.length - 1) !== data.end) return [];
  if (values.some(value => !Number.isFinite(value) || value <= 0)) return [];
  return values.map((value, index) => ({ date: dateAt(index), value }));
}
