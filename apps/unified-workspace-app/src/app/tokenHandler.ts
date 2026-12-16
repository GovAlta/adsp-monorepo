// The workspace's site proxies Token Handler's multi-tenant endpoints, so its session cookie belongs to this site.
export const TOKEN_HANDLER_PATH = '/token-handler/v1/multi-tenant';
export const CLIENT_ID = 'unified-workspace';

const CLIENT_PATH = `${TOKEN_HANDLER_PATH}/clients/${CLIENT_ID}`;
const CSRF_COOKIE = 'XSRF-TOKEN';
const SAFE_METHODS = ['GET', 'HEAD', 'OPTIONS'];

export const signInUrl = (tenant: string, origin = window.location.origin): string =>
  `${CLIENT_PATH}/auth?tenant=${encodeURIComponent(tenant)}&callbackUrl=${encodeURIComponent(
    `${origin}${CLIENT_PATH}/callback`,
  )}`;

export const SIGN_OUT_URL = `${TOKEN_HANDLER_PATH}/logout`;

export const signOut = (win: Window = window) => win.location.assign(SIGN_OUT_URL);

function csrfToken(): string | undefined {
  const cookie = document.cookie.split('; ').find((c) => c.startsWith(`${CSRF_COOKIE}=`));
  return cookie && decodeURIComponent(cookie.substring(CSRF_COOKIE.length + 1));
}

// Token Handler refuses requests that change data unless they carry its CSRF token.
export function apiFetch(input: string, init: RequestInit = {}): Promise<Response> {
  const token = csrfToken();
  if (SAFE_METHODS.includes((init.method ?? 'GET').toUpperCase()) || !token) {
    return fetch(input, init);
  }
  const headers = new Headers(init.headers);
  headers.set('X-XSRF-TOKEN', token);
  return fetch(input, { ...init, headers });
}

export const tenantFetch = (tenantId: string, target: string, path: string, init?: RequestInit) =>
  apiFetch(`${TOKEN_HANDLER_PATH}/tenants/${encodeURIComponent(tenantId)}/targets/${target}${path}`, init);

export interface TokenHandlerSession {
  tenants: Array<{ tenantId: string; roles: string[] }>;
}

export async function getTokenHandlerSession(): Promise<TokenHandlerSession | null> {
  const res = await fetch(`${TOKEN_HANDLER_PATH}/session`);
  return res.ok ? res.json() : null;
}
