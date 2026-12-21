import axios from 'axios';
import { mapWithLimit } from '../mapWithLimit';

const RETRY_DELAY_MS = 1000;
const READ_TIMEOUT_MS = 10_000;
const CONCURRENT_TENANT_READS = 4;

export const failureOf = (err: unknown) => {
  const { response, code, message } = err as { response?: { status?: number }; code?: string; message?: string };
  return response?.status ?? code ?? message;
};

const options = (token: string) => ({
  headers: { Accept: 'application/json', Authorization: `Bearer ${token}` },
  timeout: READ_TIMEOUT_MS,
});

// axios, not fetch: Node's undici before 7.30.4 can crash on a paused response a server closes. A 503 means the service
// is briefly not ready, so it gets one more try.
async function withRetryOn503<T>(call: () => Promise<{ data: T }>): Promise<T> {
  const { data } = await call().catch(async (err) => {
    if (failureOf(err) !== 503) throw err;
    await new Promise((resolve) => setTimeout(resolve, RETRY_DELAY_MS));
    return call();
  });
  return data;
}

export const getTenantData = <T>(url: string, token: string): Promise<T> =>
  withRetryOn503(() => axios.get<T>(url, options(token)));

export const postTenantData = <T>(url: string, body: unknown, token: string): Promise<T> =>
  withRetryOn503(() => axios.post<T>(url, body, options(token)));

// Four at a time keeps a full load from overwhelming the service; reads not yet started are skipped once the caller has
// gone, so a replaced load doesn't keep reading every tenant.
export function readEachTenant<T, P>(
  tenants: T[],
  read: (tenant: T) => Promise<P>,
  skipped: (tenant: T) => P,
  callerGone: () => boolean,
): Promise<P[]> {
  return mapWithLimit(tenants, CONCURRENT_TENANT_READS, (tenant) =>
    callerGone() ? Promise.resolve(skipped(tenant)) : read(tenant),
  );
}
