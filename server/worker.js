import { sendDuePlans } from './plans-cron.js';

export default {
  async scheduled(_controller, env) {
    const { failed, disabled } = await sendDuePlans(env);
    if (disabled) throw new Error('定投提醒 Worker 未配置 D1 或 Bark');
    if (failed) throw new Error(`定投提醒有 ${failed} 条未完成，稍后重试`);
  },
};
