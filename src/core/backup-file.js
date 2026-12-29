import { compareAssets } from './goal-risk.js';
export const snapshotKey = 'qd_goal_observations_v1';
const baselineKeys = ['start','initial','monthly','annualPct'];
function validateSnapshots(log) {
  if (log == null) return;
  if (!object(log) || Object.keys(log).some(k => ![...baselineKeys,'observations'].includes(k)) || !Array.isArray(log.observations) || !log.observations.length || log.observations.length > 1200 ||
    !log.observations.every(r => object(r) && typeof r.source === 'string' && r.source.length <= 4096 && Object.keys(r).every(k => ['source','day','value'].includes(k))) ||
    Number(log.observations.at(-1).day?.slice(0,4)) - Number(log.start?.slice(0,4)) > 100) throw new Error('持仓快照无效');
  compareAssets(log);
}
export function planSnapshotRestore(current, incoming) {
  validateSnapshots(incoming);
  if (!incoming) return { add:0, skip:0 };
  if (!current) return { add:incoming.observations.length, skip:0, next:incoming };
  validateSnapshots(current);
  if (baselineKeys.some(k => current[k] !== incoming[k])) return { add:0, skip:incoming.observations.length, conflict:true };
  const months = new Set(current.observations.map(r => r.day.slice(0,7)));
  const extra = incoming.observations.filter(r => !months.has(r.day.slice(0,7)));
  const next = { ...current, observations:[...current.observations, ...extra].sort((a,b)=>a.day.localeCompare(b.day)) };
  validateSnapshots(next);
  return { add:extra.length, skip:incoming.observations.length-extra.length, next };
}
export const calculatorKey = 'qd_calc_state_v1';
const header = 'section,record_json';
const object = x => x && typeof x === 'object' && !Array.isArray(x);
const numeric = x => (typeof x === 'number' || typeof x === 'string') && Number.isFinite(Number(x));

function validateCalculator(state) {
  if (state === null) return;
  const fields = 'lump mon rate fee yrs stop spend'.split(' ');
  const simple = 'start frequency infl growth growthOn save goal goalIncome goalReal btidx btwin btdiv btfx rebalance tpOn tpx tpy dipOn dipx dipm spendInfl mixn mixs'.split(' ');
  if (!object(state) || !object(state.f) || !object(state.s) || !Array.isArray(state.stages)
    || Object.keys(state).some(k => !['f', 's', 'stages'].includes(k))
    || !Object.entries(state.f).every(([k,v]) => fields.includes(k) && numeric(v))
    || !Object.entries(state.s).every(([k,v]) => simple.includes(k) && (typeof v === 'boolean' || (typeof v === 'string' && v.length <= 100)))
    || !state.stages.every(row => object(row) && numeric(row.from) && numeric(row.amt) && Object.keys(row).length === 2)
    || JSON.stringify(state).length > 65536) throw new Error('计算器存档无效');
}

// A tagged CSV row per record. JSON inside a quoted field keeps nulls,
// line breaks and numeric precision; no user text starts a spreadsheet cell.
export function serializeBackup({ backup, calculator, snapshots }, format) {
  validateCalculator(calculator);
  validateSnapshots(snapshots);
  if (format === 'json') return JSON.stringify({ backup, calculator, snapshots });
  const { version, exportedAt, signature, goal } = backup;
  const lines = [header];
  const push = (key, row) => lines.push(`${key},"${JSON.stringify(row).replaceAll('"', '""')}"`);
  push('metadata', { version, exportedAt, signature });
  for (const key of ['plans','executions','watchlist']) for (const row of backup[key]) push(key, row);
  if (snapshots) push('snapshots', snapshots);
  push('goal', goal);
  push('calculator', calculator);
  return '\uFEFF' + lines.join('\r\n');
}

function fromCsv(text) {
  const lines = text.split(/\r?\n/);
  function read(line, key) {
    if (!line?.startsWith(`${key},"`) || !line.endsWith('"')) throw new Error('CSV 格式错误');
    return JSON.parse(line.slice(key.length + 2, -1).replaceAll('""','"'));
  }
  const { version, exportedAt, signature } = read(lines[1], 'metadata');
  const backup = { version, exportedAt, plans: [], executions: [], watchlist: [], goal: read(lines.at(-2), 'goal'), signature };
  let snapshots;
  for (const line of lines.slice(2, -2)) {
    const key = line.split(',', 1)[0];
    if (key === 'snapshots' && snapshots === undefined) { snapshots = read(line,key); continue; }
    if (!['plans','executions','watchlist'].includes(key)) throw new Error('CSV 分区无效');
    backup[key].push(read(line, key));
  }
  return { backup, calculator: read(lines.at(-1), 'calculator'), snapshots };
}

export function parseBackup(raw) {
  const text = raw.trim();
  const { backup, calculator, snapshots } = text.startsWith(header) ? fromCsv(text) : JSON.parse(text);
  if (backup?.version !== 1 || !Array.isArray(backup.plans) || !Array.isArray(backup.executions)
    || !Array.isArray(backup.watchlist) || typeof backup.signature !== 'string') throw new Error('备份版本或格式错误');
  validateCalculator(calculator);
  validateSnapshots(snapshots);
  return { backup, calculator, ...(snapshots && {snapshots}) };
}
