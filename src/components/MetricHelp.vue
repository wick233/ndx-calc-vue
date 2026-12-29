<script setup>
import { ref, useId } from 'vue';
import { metricNotes } from '../core/metric-notes.js';

defineProps({ metric: { type: String, required: true, validator: key => Object.hasOwn(metricNotes, key) } });
const open = ref(false);
const id = useId();
</script>

<template>
  <button v-bind="$attrs" type="button" class="metric-help" :aria-label="`${metricNotes[metric][0]}说明`"
    aria-haspopup="dialog" @click.stop="open = true">?</button>
  <Teleport v-if="open" to="body">
    <dialog @vue:mounted="node => node.el.showModal()" @close="open = false" class="metric-dialog" :aria-labelledby="id" :aria-describedby="`${id}-note`">
      <h2 :id="id">{{ metricNotes[metric][0] }}</h2>
      <p :id="`${id}-note`">{{ metricNotes[metric][1] }}</p>
      <form method="dialog"><button type="submit" class="btn" autofocus>关闭</button></form>
    </dialog>
  </Teleport>
</template>

<style scoped>
.metric-help {
  display:inline-grid; place-items:center; vertical-align:middle; margin-inline-start:3px;
  width:24px; height:24px; padding:0; border:1px solid currentColor; border-radius:50%;
  background:transparent; color:inherit; font:600 14px/1 sans-serif; cursor:help;
}
.metric-help:focus-visible { outline:2px solid currentColor; outline-offset:2px; }
.metric-dialog { background:var(--field, Canvas); color:var(--text-primary, CanvasText); margin:auto; box-sizing:border-box; width:min(24rem, 90vw); padding:1.25rem; border:0; border-radius:1rem; }
.metric-dialog::backdrop { background:rgb(0 0 0 / 45%); }
.metric-dialog p { margin:1rem 0; line-height:1.7; }
</style>
