import worker from '../../../server/top100/worker.js';

export function onRequest({ request, env }) {
  const source = new URL(request.url);
  const path = source.pathname.replace(/^\/api\/top100(?=\/|$)/, '/api');
  const rewritten = new URL(source);
  rewritten.pathname = path;
  const top100Env = { ...env, DB: env.TOP100_DB };
  return worker.fetch(new Request(rewritten, request), top100Env);
}
