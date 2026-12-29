<script setup>
import { ref, shallowRef } from 'vue';
import { calculatorKey, snapshotKey, planSnapshotRestore, parseBackup, serializeBackup } from '../core/backup-file.js';

const emit = defineEmits(['restored']);
const labels = { plans: '计划', executions: '打卡', watchlist: '自选', goal: '退休目标' };
const preview = shallowRef(null);
const busy = ref(false);
const message = ref('');
const error = ref('');

async function request(path = '', body) {
  const response = await fetch('/api/plans/backup' + path, {
    cache: 'no-store', redirect: 'error',
    ...(body && { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
  });
  const result = await response.json();
  if (!response.ok) {
    error.value = result.error || '请求失败，请重新登录后再试。';
    throw new Error();
  }
  return result;
}

async function run(action, fallback) {
  busy.value = true;
  message.value = error.value = '';
  try { await action(); }
  catch { error.value ||= fallback; }
  finally { busy.value = false; }
}

function download(format) {
  run(async () => {
    const { backup } = await request();
    const calculator = JSON.parse(localStorage.getItem(calculatorKey));
    const snapshots = JSON.parse(localStorage.getItem(snapshotKey));
    const text = serializeBackup({ backup, calculator, snapshots }, format);
    const type = format === 'csv' ? 'text/csv' : 'application/json';
    const blob = new Blob([text], { type: type + ';charset=utf-8' });
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = `qd-backup-${backup.exportedAt}.${format}`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 30000);
    message.value = `已生成备份，${calculator ? '包含' : '没有'}本机计算器存档；持仓快照 ${snapshots?.observations.length || 0} 个月。`;
    if (blob.size > 8 * 1024 * 1024) message.value += '文件超过 8 MiB，请尝试 JSON；超限文件暂不支持恢复。';
  }, '导出失败，请检查网络和本机计算器存档。');
}

function selectFile(event) {
  const file = event.target.files?.[0];
  event.target.value = '';
  preview.value = null;
  if (!file) return;
  run(async () => {
    if (file.size > 8 * 1024 * 1024) { error.value = '文件超过 8 MiB。'; return; }
    const { backup, calculator, snapshots } = parseBackup(await file.text());
    const original = localStorage.getItem(snapshotKey);
    const snapshotPlan = planSnapshotRestore(snapshots ? JSON.parse(original) : null, snapshots);
    const restoreLocal = !!calculator && localStorage.getItem(calculatorKey) === null;
    const result = await request('/preview', { backup });
    preview.value = { ...result, backup, calculator, restoreLocal, snapshotPlan, original };
  }, '无法预览，请使用未修改的完整 JSON 或 CSV 备份。');
}

function confirm() {
  const { backup, token, calculator, restoreLocal, snapshotPlan, original } = preview.value;
  preview.value = null;
  run(async () => {
    await request('/confirm', { backup, token });
    message.value = '云端恢复完成。';
    if (restoreLocal) {
      try {
        if (localStorage.getItem(calculatorKey) === null) {
          localStorage.setItem(calculatorKey, JSON.stringify(calculator));
          message.value += '本机计算器存档已恢复。';
        } else message.value += '已有本机存档，已跳过。';
      } catch { error.value = '云端已提交，但本机计算器存档写入失败，可重新导入。'; }
    }
    if (snapshotPlan.add) {
      try {
        if (localStorage.getItem(snapshotKey) !== original) throw new Error();
        localStorage.setItem(snapshotKey, JSON.stringify(snapshotPlan.next));
        message.value += `已补回 ${snapshotPlan.add} 个月的持仓快照。`;
      } catch { error.value = '云端已提交；本机快照已变化或不可写，请重新预览。'; }
    }
    emit('restored');
  }, '未能确认恢复结果，请重新选择文件预览。');
}
</script>

<template>
  <section class="plans-panel" aria-labelledby="backup-title" :aria-busy="busy">
    <h2 id="backup-title">个人完整备份</h2>
    <p class="sub">计划、全部打卡、自选、退休目标和本机已保存的计算器参数、实际持仓快照及其计划基线（这两项只在本机处理，不上传）。备份未加密，请妥善保管。</p>
    <div class="plans-row">
      <button v-for="format in ['json','csv']" :key="format" class="btn" type="button" :disabled="busy" @click="download(format)">下载完整 {{ format.toUpperCase() }}</button>
    </div>
    <p class="sub">仅限本账号未修改的完整备份（最多 8 MiB）。按计划和打卡 ID、自选代码去重，保留现有目标及本机存档，不覆盖、不删除。启用的计划恢复后将继续提醒。</p>
    <label>选择完整备份 <input type="file" accept=".json,.csv" :disabled="busy" @change="selectFile"></label>
    <p v-if="busy" role="status">正在处理备份…</p>
    <div v-if="preview">
      <h3>恢复预览</h3>
      <ul>
        <li v-for="(label,key) in labels" :key="key">{{ label }}：新增 {{ preview.add[key] }}，跳过 {{ preview.skip[key] }}</li>
        <li>持仓快照：新增 {{ preview.snapshotPlan.add }} 个月，跳过 {{ preview.snapshotPlan.skip }} 个月。{{ preview.snapshotPlan.conflict ? '基线不同，不合并。' : '已有月份保留。' }}</li>
        <li>本机计算器：{{ preview.restoreLocal ? '新增' : preview.calculator ? '已有存档，跳过' : '无存档' }}</li>
      </ul>
      <div class="plans-row">
        <button type="button" class="btn" @click="confirm">确认追加恢复</button>
        <button type="button" class="btn" @click="preview = null">取消恢复</button>
      </div>
    </div>
    <p v-if="message" role="status">{{ message }}</p>
    <p v-if="error" role="alert">{{ error }}</p>
  </section>
</template>

<style scoped>
input { max-width: 100%; }
</style>
