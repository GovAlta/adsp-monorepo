import { tenantFetch } from './tokenHandler';

// The adoption scan's checks, made with the user's own token for the tenant.
export const SERVICE_PROBES = [
  { target: 'form-service', name: 'Form', path: '/form/v1/forms?top=1' },
  { target: 'file-service', name: 'File', path: '/file/v1/types?top=1' },
  { target: 'notification-service', name: 'Notification', path: '/subscription/v1/types?top=1' },
  { target: 'configuration-service', name: 'Configuration', path: '/configuration/v2/configuration?top=1' },
  { target: 'event-service', name: 'Event', path: '/event/v1/definitions?top=1' },
  { target: 'status-service', name: 'Status', path: '/status/v1/applications?top=1' },
  { target: 'feedback-service', name: 'Feedback', path: '/feedback/v1/feedback?top=1' },
];

const RESULT_KEYS = ['results', 'feedback', 'types', 'forms', 'applications', 'definitions'];

function hasResults(body: unknown): boolean {
  if (Array.isArray(body)) return body.length > 0;
  if (!body || typeof body !== 'object') return false;
  const list = RESULT_KEYS.map((key) => (body as Record<string, unknown>)[key]).find(Array.isArray);
  return list ? list.length > 0 : Object.keys(body).length > 0;
}

async function isInUse(tenantId: string, target: string, path: string): Promise<boolean> {
  try {
    const res = await tenantFetch(tenantId, target, path);
    return res.ok && hasResults(await res.json());
  } catch {
    return false;
  }
}

export async function getServicesInUse(tenantId: string): Promise<string[]> {
  const inUse = await Promise.all(SERVICE_PROBES.map(({ target, path }) => isInUse(tenantId, target, path)));
  return SERVICE_PROBES.filter((_probe, i) => inUse[i]).map(({ name }) => name);
}
