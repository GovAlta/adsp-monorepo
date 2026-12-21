import { environment } from '../environments/environment';

// Cache service account token to avoid a token request on every API call
let cachedToken: string | null = null;
let tokenExpiresAt = 0;

export async function getServiceToken(): Promise<string> {
  if (cachedToken && Date.now() < tokenExpiresAt - 30_000) {
    return cachedToken;
  }
  const {
    KEYCLOAK_ISSUER: issuer,
    KEYCLOAK_SERVICE_CLIENT_ID: clientId,
    KEYCLOAK_SERVICE_CLIENT_SECRET: clientSecret,
  } = environment;
  const tokenUrl = `${issuer}/protocol/openid-connect/token`;
  const body = new URLSearchParams({
    grant_type: 'client_credentials',
    client_id: clientId,
    client_secret: clientSecret,
  });
  const res = await fetch(tokenUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body.toString(),
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`Token request failed HTTP ${res.status}: ${text.substring(0, 200)}`);
  }
  const data = (await res.json()) as { access_token: string; expires_in: number };
  cachedToken = data.access_token;
  tokenExpiresAt = Date.now() + data.expires_in * 1000;
  return cachedToken;
}

let serviceActorId: string | undefined;

// The ID audit-service records as the actor of the workspace's own reads; it never changes, so it's read once.
export async function getServiceActorId(): Promise<string> {
  if (!serviceActorId) {
    const [, payload] = (await getServiceToken()).split('.');
    serviceActorId = (JSON.parse(Buffer.from(payload, 'base64url').toString()) as { sub: string }).sub;
  }
  return serviceActorId;
}

export async function adspGet<T>(url: string, token?: string, timeoutMs = 10_000): Promise<T> {
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (token) headers['Authorization'] = `Bearer ${token}`;
  const res = await fetch(url, { headers, signal: AbortSignal.timeout(timeoutMs) });
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new Error(`ADSP API ${url} returned HTTP ${res.status}: ${body.substring(0, 200)}`);
  }
  return res.json() as Promise<T>;
}

export async function adspPost(url: string, body: unknown, token?: string): Promise<void> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (token) headers['Authorization'] = `Bearer ${token}`;
  const res = await fetch(url, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`ADSP API ${url} returned HTTP ${res.status}: ${text.substring(0, 200)}`);
  }
}

export async function adspPatch<T>(url: string, body: unknown, token?: string): Promise<T> {
  const headers: Record<string, string> = { Accept: 'application/json', 'Content-Type': 'application/json' };
  if (token) headers['Authorization'] = `Bearer ${token}`;
  const res = await fetch(url, {
    method: 'PATCH',
    headers,
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`ADSP API ${url} returned HTTP ${res.status}: ${text.substring(0, 200)}`);
  }
  return res.json() as Promise<T>;
}
