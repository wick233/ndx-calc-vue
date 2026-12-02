const OAUTH_COOKIE = '__Host-plans-oauth';
const SESSION_COOKIE = '__Host-plans-session';
const SESSION_SECONDS = 7 * 24 * 60 * 60;
const CALLBACK = '/api/plans/callback';
const RANDOM_VALUE = /^[\w-]{43}$/;
const encoder = new TextEncoder();

export function plansOrigin(env) {
  try {
    const u = new URL(env.PLANS_ORIGIN);
    return u.protocol === 'https:' && !u.username && !u.password && u.pathname === '/' && !u.search && !u.hash ? u.origin : null;
  } catch { return null; }
}

export function authConfigured(env) {
  return plansOrigin(env) && Boolean(env.GITHUB_CLIENT_ID && env.GITHUB_CLIENT_SECRET && /^[1-9]\d*$/.test(env.GITHUB_ALLOWED_USER_ID || ''));
}

function base64url(bytes) {
  return btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}

const randomValue = () => base64url(crypto.getRandomValues(new Uint8Array(32)));
const sha256 = async value => base64url(new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(value))));

function readCookie(request, name) {
  const prefix = `${name}=`;
  const matching = (request.headers.get('Cookie') || '').split(';').map(part => part.trim()).filter(part => part.startsWith(prefix));
  return matching.length === 1 ? matching[0].slice(prefix.length) : '';
}

const cookie = (name, value, maxAge) => `${name}=${value}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAge}`;

function redirect(location, ...cookies) {
  const headers = new Headers({ Location: location, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' });
  for (const value of cookies) headers.append('Set-Cookie', value);
  return new Response(null, { status: 303, headers });
}

export async function startLogin(env, now) {
  const state = randomValue();
  const verifier = randomValue();
  const target = new URL('https://github.com/login/oauth/authorize');
  target.search = new URLSearchParams({
    client_id: env.GITHUB_CLIENT_ID, redirect_uri: plansOrigin(env) + CALLBACK, scope: '',
    state, code_challenge: await sha256(verifier), code_challenge_method: 'S256', allow_signup: 'false',
  });
  return redirect(target.href, cookie(OAUTH_COOKIE, `${state}.${verifier}.${now}`, 600));
}

export async function completeLogin(request, env, now, fetcher = fetch) {
  const clear = cookie(OAUTH_COOKIE, '', 0);
  const failed = () => redirect('/plans?login=failed', clear);
  const params = new URL(request.url).searchParams;
  const [state, verifier, issuedAt] = readCookie(request, OAUTH_COOKIE).split('.');
  const code = params.get('code');
  if (params.has('error') || !code || code.length > 512 || params.get('state') !== state ||
      !RANDOM_VALUE.test(state) || !RANDOM_VALUE.test(verifier) || !/^\d{13}$/.test(issuedAt) ||
      now - Number(issuedAt) < 0 || now - Number(issuedAt) >= 600_000) return failed();

  try {
    const tokenResponse = await fetcher('https://github.com/login/oauth/access_token', {
      method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(8000),
      headers: { Accept: 'application/json', 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: env.GITHUB_CLIENT_ID, client_secret: env.GITHUB_CLIENT_SECRET,
        code, code_verifier: verifier, redirect_uri: plansOrigin(env) + CALLBACK,
      }).toString(),
    });
    if (!tokenResponse.ok) return failed();
    const { access_token: token } = await tokenResponse.json();
    if (typeof token !== 'string' || !token) return failed();
    const userResponse = await fetcher('https://api.github.com/user', {
      redirect: 'manual', signal: AbortSignal.timeout(8000),
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'User-Agent': 'qd-vue-plans' },
    });
    if (!userResponse.ok) return failed();
    const { id } = await userResponse.json();
    if (!Number.isSafeInteger(id) || String(id) !== env.GITHUB_ALLOWED_USER_ID) return redirect('/plans?login=denied', clear);

    const session = randomValue();
    const db = env.PLANS_DB;
    await db.prepare('DELETE FROM plans_sessions WHERE expires_at<=?').bind(now).run();
    await db.prepare('INSERT INTO plans_sessions (token_hash,github_user_id,expires_at) VALUES (?,?,?)')
      .bind(await sha256(session), String(id), now + SESSION_SECONDS * 1000).run();
    return redirect('/plans', clear, cookie(SESSION_COOKIE, session, SESSION_SECONDS));
  } catch {
    return failed();
  }
}

export async function authenticate(request, env, now) {
  const token = readCookie(request, SESSION_COOKIE);
  if (!RANDOM_VALUE.test(token)) return false;
  const row = await env.PLANS_DB.prepare('SELECT 1 FROM plans_sessions WHERE token_hash=? AND github_user_id=? AND expires_at>?')
    .bind(await sha256(token), env.GITHUB_ALLOWED_USER_ID, now).first();
  return Boolean(row);
}

export async function endSession(request, env) {
  const token = readCookie(request, SESSION_COOKIE);
  if (RANDOM_VALUE.test(token)) await env.PLANS_DB.prepare('DELETE FROM plans_sessions WHERE token_hash=?').bind(await sha256(token)).run();
  return Response.json({ ok: true }, { headers: { 'Cache-Control': 'no-store', 'Set-Cookie': cookie(SESSION_COOKIE, '', 0) } });
}
