<script setup>
defineProps({ barkConfigured: Boolean, webhookConfigured: Boolean, pending: Boolean });
defineEmits(['test']);
</script>

<template>
  <section class="plans-panel" aria-labelledby="bark-title">
    <h2 id="bark-title">通知渠道</h2>
    <p>
      Bark：{{ barkConfigured ? '已配置' : '未配置' }} ·
      Webhook（飞书 / 钉钉 / 自定义）：{{ webhookConfigured ? '已配置' : '未配置' }}
    </p>
    <button class="btn" type="button" :disabled="(!barkConfigured && !webhookConfigured) || pending" @click="$emit('test')">{{ webhookConfigured ? '发送测试通知' : '发送 Bark 测试通知' }}</button>
    <slot />
  </section>
</template>
