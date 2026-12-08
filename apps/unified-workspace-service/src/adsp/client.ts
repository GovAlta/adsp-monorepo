// Cache service account token to avoid a token request on every API call
let cachedToken: string | null = null;
let tokenExpiresAt = 0;

export async function getServiceToken(): Promise<string> {
  if (cachedToken && Date.now() < tokenExpiresAt - 30_000) {
    return cachedToken;
  }
  const issuer = process.env.KEYCLOAK_ISSUER;
  // Use the dedicated service account client; fall back to the app client for local dev
  const clientId = process.env.KEYCLOAK_SERVICE_CLIENT_ID ?? process.env.KEYCLOAK_AUDIENCE;
  const clientSecret = process.env.KEYCLOAK_SERVICE_CLIENT_SECRET ?? process.env.KEYCLOAK_CLIENT_SECRET;
  if (!issuer || !clientId || !clientSecret) {
    throw new Error('Missing KEYCLOAK_ISSUER, KEYCLOAK_SERVICE_CLIENT_ID, or KEYCLOAK_SERVICE_CLIENT_SECRET env vars');
  }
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

export async function adspGet<T>(url: string, token?: string): Promise<T> {
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (token) headers['Authorization'] = `Bearer ${token}`;
  const res = await fetch(url, { headers, signal: AbortSignal.timeout(10_000) });
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new Error(`ADSP API ${url} returned HTTP ${res.status}: ${body.substring(0, 200)}`);
  }
  return res.json() as Promise<T>;
}
