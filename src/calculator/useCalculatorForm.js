import { computed, reactive, shallowRef } from 'vue';
import { absIndexOf } from '../core/calendar.js';
import { computeProjection } from '../core/calculator-projection.js';
import { IDX } from './market-data.js';
import { useContributionGoal } from './useContributionGoal.js';

const frequencies = {
  monthly: { label: "每月", periods: 12 },
  weekly: { label: "每周", periods: 52 },
  daily: { label: "每交易日", periods: 252 },
};
/* ---- 预设场景 ----
   一键填入一套典型方案。只动「投多少、投多久、怎么取」这几项,标的、收益率、费率、回测选项保持原样;
   点之前先把当前输入存一份,「撤销」可以原样恢复。 */
const PRESET_BASE = { f: { stop: 0, spend: 0 },
                    s: { growthOn: false, goal: "", goalIncome: "", goalReal: false, spendInfl: false } };
const PRESETS = {
  salary: { f: { lump: 0, mon: 3000, yrs: 10 } },
  raise:  { f: { lump: 0, mon: 3000, yrs: 20 }, s: { growthOn: true, growth: 5 } },
  goal:   { f: { lump: 100000, yrs: 15 }, s: { goal: 200 }, solve: true },    // 每月投多少由目标反推
  fire:   { f: { lump: 100000, mon: 5000, yrs: 40, stop: 20, spend: 10000 } },
};

export function useCalculatorForm() {
  const now = new Date();
  const f = reactive({ lump: '100000', mon: '4167', rate: '12', fee: '1', yrs: '10', stop: '0', spend: '0' });
  const s = reactive({
    start: `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`,
    frequency: 'monthly', infl: '3', growth: '5', growthOn: false, save: true,
    goal: '', goalIncome: '', goalReal: false, spendInfl: false,
    btidx: 'ndx', btwin: '20', btdiv: '1', btfx: '0', rebalance: '1',
    tpOn: false, tpx: '50', tpy: '50', dipOn: false, dipx: '15', dipm: '2', mixn: '60', mixs: '30',
  });
  const stages = reactive([]);
  let stageSeq = 0;
  const undoState = shallowRef(null);
  const contribution = computed(() => frequencies[s.frequency]);
  const limits = computed(() => ({
    max: Math.floor(100000 * 1200 / contribution.value.periods) / 100,
    sliderMax: Math.floor(30000 * 12 / contribution.value.periods),
    step: s.frequency === 'monthly' ? 100 : 1,
  }));
  const years = computed(() => Math.round(readVal('yrs')));
  function readVal(k) {
    const max = { lump: 2000000, mon: limits.value.max, rate: 30, fee: 3, yrs: 40, spend: 200000 };
    const min = { rate: -10, yrs: 1 };
    const raw = parseFloat(f[k]);
    return Math.min(k === 'stop' ? years.value : max[k], Math.max(min[k] ?? 0, Number.isFinite(raw) ? raw : 0));
  }
  function monthlyContribution() { return readVal('mon') * contribution.value.periods / 12; }
  function setFrequency(value) {
    const monthly = monthlyContribution();
    s.frequency = value;
    f.mon = String(Math.min(limits.value.max, Math.round(monthly * 1200 / contribution.value.periods) / 100));
  }
  function idxKey() { return Object.hasOwn(IDX, s.btidx) ? s.btidx : 'ndx'; }
  function selectIndex(key) {
    if (readVal('rate') === IDX[idxKey()].defRate) f.rate = String(IDX[key].defRate);
    s.btidx = key;
  }
  function snapshot() {
    return { f: { ...f }, s: { ...s }, stages: stages.map(({ from, amt }) => ({ from, amt })) };
  }
  function restore(state) {
    for (const fields of ['f', 's']) {
      const target = fields === 'f' ? f : s;
      for (const key of Object.keys(target)) {
        const value = state[fields]?.[key];
        if (value != null) target[key] = typeof target[key] === 'boolean' ? !!value : String(value);
      }
    }
    if (!Object.hasOwn(frequencies, state.s?.frequency)) s.frequency = 'monthly';
    s.btidx = idxKey();
    if (Array.isArray(state.stages)) {
      stages.length = 0;
      for (const row of state.stages) {
        if (row) stages.push({ id: ++stageSeq, from: row.from, amt: row.amt });
      }
    }
  }
  function addStage() {
    var last = stages[stages.length - 1];
    stages.push({ id: ++stageSeq, from: last ? Math.min(60, (parseFloat(last.from) || 1) + 1) : 2,
                  amt: last ? (parseFloat(last.amt) || 0) : Math.round(monthlyContribution()) });
  }
  /* ---- 分段定投 ----
     stages: [{id, from: 第几个自然年(1起)生效, amt: 该年起每月投入(0=停投)}]
     同一年重复时后面的段覆盖前面；没被任何段覆盖的年份沿用「每月定投」。 */
  function stageList() {
    return stages
      .map(function (s) { return { y: Math.round(parseFloat(s.from)) || 0, amt: Math.max(0, parseFloat(s.amt) || 0) }; })
      .filter(function (s) { return s.y >= 1; })
      .sort(function (a, b) { return a.y - b.y; });
  }
  // 止盈规则:{x: 持仓浮盈到多少触发, y: 触发时卖出持仓的比例};没勾选或填得不对就是 null
  function tpRule() {
    if (!s.tpOn) return null;
    var x = parseFloat(s.tpx) / 100, y = Math.min(1, parseFloat(s.tpy) / 100);
    return x > 0 && y > 0 ? { x: x, y: y } : null;
  }

  // 回撤加仓规则:{x: 指数自高点回撤阈值, m: 加仓倍数};没勾选或填得不对就是 null
  function dipRule() {
    if (!s.dipOn) return null;
    var x = parseFloat(s.dipx) / 100, m = parseFloat(s.dipm);
    return x > 0 && x < 1 && m > 1 ? { x: x, m: m } : null;
  }
  function compute(monOv, trackMonths) {
    return computeProjection({
      lump: readVal('lump'), mon: monOv ?? monthlyContribution(),
      yrs: Math.round(readVal('yrs')), stop: Math.round(readVal('stop')),
      spend: readVal('spend'), net: (readVal('rate') - readVal('fee')) / 100,
      stages: stageList(), growthOn: s.growthOn,
      growth: Math.max(0, parseFloat(s.growth) || 0) / 100,
      infl: Math.max(0, parseFloat(s.infl) || 0) / 100,
      spendInfl: s.spendInfl, startAbs: absIndexOf(s.start),
      tp: tpRule(), dipBuy: dipRule(),
    }, trackMonths);
  }

  const projection = computed(() => compute());
  const goal = useContributionGoal({ projection, compute, contribution, limits, s });
  function applyGoal(keepUndo = false) {
    const target = goal.value.target;
    if (target == null || parseFloat(f.mon) === target) return;
    if (!keepUndo) undoState.value = snapshot();
    f.mon = String(target);
  }
  function preset(name) {
    const p = PRESETS[name];
    undoState.value = snapshot();
    restore({
      f: { mon: Math.round(monthlyContribution() * 100) / 100, ...PRESET_BASE.f, ...p.f },
      s: { ...PRESET_BASE.s, ...p.s }, stages: [],
    });
    if (p.solve) applyGoal(true);
  }
  function undo() {
    if (undoState.value) restore(undoState.value);
    undoState.value = null;
  }
  return { f, s, stages, years, goal, limits, projection, contribution, readVal, idxKey, selectIndex,
    setFrequency, addStage, snapshot, restore, compute, applyGoal, preset, undo, undoState };
}
