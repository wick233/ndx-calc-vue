import { barkConfigured, sendBark } from './bark.js';

export function webhookConfigured(env) {
  return typeof env.WEBHOOK_URL === 'string' && Boolean(env.WEBHOOK_URL.trim());
}

export function anyChannelConfigured(env) {
  return barkConfigured(env) || webhookConfigured(env);
}

export async function sendWebhook(env, message, fetcher = fetch) {
  if (!webhookConfigured(env)) throw new Error('未配置 Webhook');
  try {
    const url = new URL(env.WEBHOOK_URL.trim());
    if (url.protocol !== 'https:' || url.username || url.password) throw new Error();
    const text = `${message.title}\n${message.body}`;
    const response = await fetcher(url, {
      method: 'POST',
      redirect: 'manual',
      signal: AbortSignal.timeout(8000),
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: message.title,
        body: message.body,
        text,
        msg_type: 'text',
        content: { text },
      }),
    });
    if (!response.ok) throw new Error();
  } catch {
    throw new Error('Webhook 未确认接收，请检查服务端设置');
  }
}

export async function sendNotifications(env, message, fetcher = fetch) {
  const tasks = [];
  if (barkConfigured(env)) tasks.push(sendBark(env, message, fetcher));
  if (webhookConfigured(env)) tasks.push(sendWebhook(env, message, fetcher));
  if (!tasks.length) throw new Error('未配置通知渠道');
  await Promise.all(tasks);
}
