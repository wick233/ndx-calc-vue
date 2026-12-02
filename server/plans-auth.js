import { createRemoteJWKSet, jwtVerify } from 'jose';

let cachedIssuer;
let jwks;
export function plansOrigin(env) {
  try {
    const u = new URL(env.PLANS_ORIGIN);
    return u.protocol === 'https:' && !u.username && !u.password && u.pathname === '/' && !u.search && !u.hash ? u.origin : null;
  } catch { return null; }
}

export function accessConfigured(env) {
  return plansOrigin(env) && /^[a-z0-9-]+\.cloudflareaccess\.com$/.test(env.ACCESS_TEAM_DOMAIN || '') && Boolean(env.ACCESS_AUD && env.ACCESS_EMAIL?.trim());
}

export async function authenticate(request, env) {
  const token = request.headers.get('Cf-Access-Jwt-Assertion');
  if (!token || new URL(request.url).origin !== plansOrigin(env)) return false;
  const issuer = `https://${env.ACCESS_TEAM_DOMAIN}`;
  if (cachedIssuer !== issuer) {
    jwks = createRemoteJWKSet(new URL('/cdn-cgi/access/certs', issuer));
    cachedIssuer = issuer;
  }
  try {
    const { payload } = await jwtVerify(token, jwks, {
      issuer, audience: env.ACCESS_AUD, algorithms: ['RS256'], requiredClaims: ['exp', 'iat', 'sub'],
    });
    return typeof payload.email === 'string' && payload.email.toLowerCase() === env.ACCESS_EMAIL.trim().toLowerCase();
  } catch { return false; }
}
