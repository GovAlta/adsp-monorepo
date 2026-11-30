const TENANT_SERVICE_URL = 'https://tenant-service.adsp-dev.gov.ab.ca/api/tenant/v2';
const TENANT_SERVICE_BASE = 'https://tenant-service.adsp-dev.gov.ab.ca';
const DIRECTORY_SERVICE_URL = 'https://directory-service.adsp-dev.gov.ab.ca';
const NOTIFICATION_SERVICE_URL = 'https://notification-service.adsp-dev.gov.ab.ca/subscription/v1';
const AUDIT_SERVICE_URL = 'https://audit-service-adsp-dev.apps.aro-01.int.gov.ab.ca/audit/v1';
const FEEDBACK_SERVICE_URL = 'https://feedback-service.adsp-dev.gov.ab.ca/feedback/v1';
const FORM_SERVICE_URL = 'https://form-service.adsp-dev.gov.ab.ca/form/v1';
const VALUE_SERVICE_URL = 'https://value-service.adsp-dev.gov.ab.ca';
const EVENT_SERVICE_URL = 'https://event-service.adsp-dev.gov.ab.ca';
const FILE_SERVICE_URL = 'https://file-service.adsp-dev.gov.ab.ca';
const CONFIGURATION_SERVICE_URL = 'https://configuration-service.adsp-dev.gov.ab.ca';
const STATUS_SERVICE_URL = 'https://status-service.adsp-dev.gov.ab.ca';

export {
  TENANT_SERVICE_URL,
  TENANT_SERVICE_BASE,
  DIRECTORY_SERVICE_URL,
  NOTIFICATION_SERVICE_URL,
  AUDIT_SERVICE_URL,
  FEEDBACK_SERVICE_URL,
  FORM_SERVICE_URL,
  VALUE_SERVICE_URL,
  EVENT_SERVICE_URL,
  FILE_SERVICE_URL,
  CONFIGURATION_SERVICE_URL,
  STATUS_SERVICE_URL,
};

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
