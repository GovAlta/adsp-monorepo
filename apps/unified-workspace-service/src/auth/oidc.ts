import { randomBytes, createHash } from 'crypto';
import * as jwt from 'jsonwebtoken';

export const CALLBACK_PATH = '/api/auth/callback';

function cfg() {
  return {
    issuer: (process.env.KEYCLOAK_ISSUER || '').replace(/\/$/, ''),
    clientId: process.env.KEYCLOAK_AUDIENCE || '',
    clientSecret: process.env.KEYCLOAK_CLIENT_SECRET || '',
    appBaseUrl: (process.env.APP_BASE_URL || '').replace(/\/$/, ''),
  };
}

const b64url = (b: Buffer) => b.toString('base64url');
export const pkce = () => {
  const verifier = b64url(randomBytes(32));
  return { verifier, challenge: b64url(createHash('sha256').update(verifier).digest()) };
};
export const randomToken = () => b64url(randomBytes(16));

export function authUrl(p: { challenge: string; state: string; nonce: string }) {
  const { issuer, clientId, appBaseUrl } = cfg();
  const u = new URL(`${issuer}/protocol/openid-connect/auth`);
  u.searchParams.set('response_type', 'code');
  u.searchParams.set('client_id', clientId);
  u.searchParams.set('redirect_uri', `${appBaseUrl}${CALLBACK_PATH}`);
  u.searchParams.set('scope', 'openid profile email');
  u.searchParams.set('code_challenge', p.challenge);
  u.searchParams.set('code_challenge_method', 'S256');
  u.searchParams.set('state', p.state);
  u.searchParams.set('nonce', p.nonce);
  return u.toString();
}

export interface TokenSet {
  accessToken: string;
  idToken: string;
  refreshToken?: string;
}

export async function exchangeCode(code: string, verifier: string): Promise<TokenSet> {
  const { issuer, clientId, clientSecret, appBaseUrl } = cfg();
  const res = await fetch(`${issuer}/protocol/openid-connect/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    signal: AbortSignal.timeout(10_000),
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      client_id: clientId,
      client_secret: clientSecret,
      redirect_uri: `${appBaseUrl}${CALLBACK_PATH}`,
      code,
      code_verifier: verifier,
    }),
  });
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new Error(`Token exchange returned HTTP ${res.status}: ${body}`);
  }
  const d = (await res.json()) as Record<string, unknown>;
  if (typeof d.access_token !== 'string') throw new Error('No access_token in response');
  if (typeof d.id_token !== 'string') throw new Error('No id_token in response');
  return {
    accessToken: d.access_token as string,
    idToken: d.id_token as string,
    refreshToken: typeof d.refresh_token === 'string' ? d.refresh_token : undefined,
  };
}

export interface UserClaims {
  sub: string;
  email?: string;
  name?: string;
  roles: string[];
}

// Decode the ID token to extract user claims. The token was received directly
// from Keycloak's token endpoint over TLS, so we trust its content.
export function extractClaims(idToken: string, accessToken: string): UserClaims {
  const id = jwt.decode(idToken) as Record<string, unknown> | null;
  const acc = jwt.decode(accessToken) as Record<string, unknown> | null;
  if (!id || typeof id.sub !== 'string') throw new Error('ID token missing sub claim');

  const realmRoles = (acc?.realm_access as { roles?: unknown } | undefined)?.roles;
  const roles: string[] = Array.isArray(realmRoles) ? realmRoles.filter((r): r is string => typeof r === 'string') : [];

  return {
    sub: id.sub,
    email: typeof id.email === 'string' ? id.email : undefined,
    name: typeof id.name === 'string' ? id.name : undefined,
    roles,
  };
}

// Browser-redirect logout — post_logout_redirect_uri is registered in Keycloak client.
export function logoutUrl(idTokenHint?: string) {
  const { issuer, clientId, appBaseUrl } = cfg();
  const u = new URL(`${issuer}/protocol/openid-connect/logout`);
  u.searchParams.set('client_id', clientId);
  if (idTokenHint) u.searchParams.set('id_token_hint', idTokenHint);
  if (appBaseUrl) u.searchParams.set('post_logout_redirect_uri', appBaseUrl);
  return u.toString();
}

// Backchannel revocation — invalidates the refresh token server-side.
export async function revokeRefreshToken(refreshToken: string): Promise<void> {
  const { issuer, clientId, clientSecret } = cfg();
  await fetch(`${issuer}/protocol/openid-connect/logout`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      refresh_token: refreshToken,
    }),
    signal: AbortSignal.timeout(5_000),
  });
}
