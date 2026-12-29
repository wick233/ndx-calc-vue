<script setup>
import { onMounted } from 'vue';
import { mountCalculator } from '../calculator.js';
import StickyNavigation from './StickyNavigation.vue';
import SiteHeader from './SiteHeader.vue';
import CalculatorInputs from './CalculatorInputs.vue';
import ProjectionSummary from './ProjectionSummary.vue';
import ProjectionChart from './ProjectionChart.vue';
import RiskScenarios from './RiskScenarios.vue';
import BacktestPanel from './BacktestPanel.vue';
import AllocationPanel from './AllocationPanel.vue';
import InvestmentGuide from './InvestmentGuide.vue';
import ResetDialog from './ResetDialog.vue';
let calculator;
onMounted(() => { calculator = mountCalculator(); });
</script>
<template>
    <StickyNavigation />
    <div class="wrap">
      <SiteHeader />
      <main>
        <CalculatorInputs />
        <ProjectionSummary />
        <ProjectionChart @show-chart="calculator?.redrawProjection()" />
        <RiskScenarios />
        <BacktestPanel />
        <AllocationPanel />
        <InvestmentGuide />
      </main>
      <footer>
        按月复利，定投于每月末投入；费率以「年化收益率 − 年费率」的方式近似扣除。<br>
        结果为数学推算，不构成投资建议——历史收益率不保证未来重现。
      </footer>
    </div>
    <ResetDialog />
</template>
