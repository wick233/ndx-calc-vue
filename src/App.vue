<script setup>
import { defineAsyncComponent } from 'vue';
const pages = {
  plans: () => import('./components/PlansPage.vue'),
  top100: () => import('./components/Top100Page.vue'),
  market: () => import('./components/MarketPage.vue'),
  'qqq-frequency': () => import('./components/QqqFrequencyPage.vue'),
  goal: () => import('./components/GoalPage.vue'),
};
const path = window.location.pathname.replace(/^\/|\/$/g, '');
const Page = defineAsyncComponent(Object.hasOwn(pages, path) ? pages[path] : () => import('./components/CalculatorHome.vue'));
</script>
<template><Page /></template>
