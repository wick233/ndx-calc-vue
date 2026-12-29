<script setup>
import { defineAsyncComponent, onMounted } from 'vue';
import { mountCalculator } from './calculator.js';
import StickyNavigation from './components/StickyNavigation.vue';
import SiteHeader from './components/SiteHeader.vue';
import CalculatorInputs from './components/CalculatorInputs.vue';
import ProjectionSummary from './components/ProjectionSummary.vue';
import ProjectionChart from './components/ProjectionChart.vue';
import RiskScenarios from './components/RiskScenarios.vue';
import BacktestPanel from './components/BacktestPanel.vue';
import AllocationPanel from './components/AllocationPanel.vue';
import InvestmentGuide from './components/InvestmentGuide.vue';
import ResetDialog from './components/ResetDialog.vue';
import PlansPage from './components/PlansPage.vue';
import Top100Page from './components/Top100Page.vue';

const MarketPage = defineAsyncComponent(() => import('./components/MarketPage.vue'));
const QqqFrequencyPage = defineAsyncComponent(() => import('./components/QqqFrequencyPage.vue'));
const GoalPage = defineAsyncComponent(() => import('./components/GoalPage.vue'));
const isPlansPage = /^\/plans\/?$/.test(window.location.pathname);
const isMarketPage = /^\/market\/?$/.test(window.location.pathname);
const isTop100Page = /^\/top100\/?$/.test(window.location.pathname);
const isQqqFrequencyPage = /^\/qqq-frequency\/?$/.test(window.location.pathname);
const isGoalPage = /^\/goal\/?$/.test(window.location.pathname);
let calculator;
onMounted(() => {
  if (!isPlansPage && !isMarketPage && !isTop100Page && !isQqqFrequencyPage && !isGoalPage) calculator = mountCalculator();
});
</script>

<template>
  <PlansPage v-if="isPlansPage" />
  <MarketPage v-else-if="isMarketPage" />
  <Top100Page v-else-if="isTop100Page" />
  <QqqFrequencyPage v-else-if="isQqqFrequencyPage" />
  <GoalPage v-else-if="isGoalPage" />
  <template v-else>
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
</template>
