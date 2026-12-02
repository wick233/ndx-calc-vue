export function barkConfigured(env) {
  return typeof env.BARK_DEVICE_KEY === 'string' && Boolean(env.BARK_DEVICE_KEY.trim());
}

export async function sendBark(env, message, fetcher = fetch) {
  if (!barkConfigured(env)) throw new Error('未配置 Bark');
  try {
    const url = new URL(env.BARK_PUSH_URL || 'https://api.day.app/push');
    if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash || !url.pathname.endsWith('/push')) throw new Error();
    const response = await fetcher(url, {
      // workerd supports manual redirects; the status check below rejects them.
      method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(8000),
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...message, group: '定投提醒', device_key: env.BARK_DEVICE_KEY.trim() }),
    });
    if (!response.ok || (await response.json()).code !== 200) throw new Error();
  } catch {
    throw new Error('Bark 未确认接收，请检查服务端设置');
  }
}
