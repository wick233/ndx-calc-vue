import { onBeforeUnmount, onMounted, reactive, watch } from 'vue';
import { useCalculatorForm } from './calculator/useCalculatorForm.js';
import { useCalculatorStorage } from './calculator/useCalculatorStorage.js';
import { createMarketData } from './calculator/market-data.js';
import { createSimulation } from './calculator/simulation.js';
import { createProjectionView } from './calculator/projection-view.js';
import { createBacktestView } from './calculator/backtest-view.js';
import { bindPanelControls } from './calculator/panel-controls.js';
import { bindPageEffects } from './calculator/page-effects.js';

export function useCalculator() {
  const form = useCalculatorForm();
  const history = reactive({ note: '', probability: '' });
  const controller = new AbortController();
  const { signal } = controller;
  const listen = (target, event, handler) => target.addEventListener(event, handler, { signal });
  let projectionView, backtestView, disconnect;
  const market = createMarketData(form.s, signal, () => backtestView.schedule(form.projection.value));
  const simulation = createSimulation(form, market.idxData);
  const storage = useCalculatorStorage(form, market.shareDataStamp, simulation.mixWeights);

  function redrawProjection() {
    if (!signal.aborted && !document.getElementById('chartview').classList.contains('hidden')) {
      projectionView.drawChart(form.projection.value);
    }
  }
  function redrawIfVisible() {
    if (signal.aborted) return;
    redrawProjection();
    backtestView.redraw();
  }
  onMounted(() => {
    storage.hydrate();
    const syncPanels = bindPanelControls(form, simulation.mixWeights, listen);
    projectionView = createProjectionView(form, simulation.mixWeights, listen);
    backtestView = createBacktestView({ ...form, history }, simulation, market.idxData, listen, signal);
    disconnect = bindPageEffects({ cbox: projectionView.cbox, redrawIfVisible,
      performReset: storage.performReset, listen, signal });
    function update() {
      if (Number(form.f.stop) > form.years.value) form.f.stop = String(form.years.value);
      syncPanels();
      projectionView.render(form.projection.value);
      backtestView.schedule(form.projection.value);
    }
    update();
    // Only edits after hydration should replace a recipient's saved inputs.
    watch([form.f, form.s, form.stages], () => {
      update();
      storage.saveState();
    }, { deep: true });
    try { market.initLive(); } catch { /* static data remains available */ }
  });
  onBeforeUnmount(() => {
    controller.abort();
    disconnect?.();
  });
  return { form, storage, history, redrawProjection };
}
