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
export function serializeBackup({ backup, calculator }, format) {
  validateCalculator(calculator);
  if (format === 'json') return JSON.stringify({ backup, calculator });
  const { version, exportedAt, signature, goal } = backup;
  const lines = [header];
  const push = (key, row) => lines.push(`${key},"${JSON.stringify(row).replaceAll('"', '""')}"`);
  push('metadata', { version, exportedAt, signature });
  for (const key of ['plans','executions','watchlist']) for (const row of backup[key]) push(key, row);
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
  for (const line of lines.slice(2, -2)) {
    const key = line.split(',', 1)[0];
    if (!['plans','executions','watchlist'].includes(key)) throw new Error('CSV 分区无效');
    backup[key].push(read(line, key));
  }
  return { backup, calculator: read(lines.at(-1), 'calculator') };
}

export function parseBackup(raw) {
  const text = raw.trim();
  const { backup, calculator } = text.startsWith(header) ? fromCsv(text) : JSON.parse(text);
  if (backup?.version !== 1 || !Array.isArray(backup.plans) || !Array.isArray(backup.executions)
    || !Array.isArray(backup.watchlist) || typeof backup.signature !== 'string') throw new Error('备份版本或格式错误');
  validateCalculator(calculator);
  return { backup, calculator };
}
