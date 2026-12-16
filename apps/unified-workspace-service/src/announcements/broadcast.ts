import { adspGet, adspPatch, adspPost, getServiceToken } from '../adsp/client';
import { serviceUrl } from '../adsp/directory';
import { logger } from '../logger';

export type DeliveryStatus = 'sent' | 'failed' | 'pending' | 'no-email';
type Outcome = 'queued' | 'no-email' | 'rejected';

export interface BroadcastTenant {
  id: string;
  name: string;
  adminEmail?: string;
}

export interface BroadcastAnnouncement {
  id: string;
  title: string;
  body: string;
  priority: string;
}

export interface BroadcastSender {
  name?: string;
  email?: string;
}

interface BroadcastRecord {
  sentAt: string;
  sentBy: BroadcastSender;
  tenants: Array<{ id: string; name: string; outcome: Outcome }>;
}

interface BroadcastsConfiguration {
  broadcasts?: Record<string, BroadcastRecord>;
}

interface TenantsResponse {
  results: BroadcastTenant[];
}

interface ValueEventsResponse {
  'event-service'?: { event?: unknown[] };
}

export const BROADCAST_EVENT_NAMESPACE = 'unified-workspace-service';
export const BROADCAST_EVENT_NAME = 'announcement-broadcast';
export const BROADCAST_NOTIFICATION_TYPE = 'platform-broadcast';

const RECORDS_NAME = 'announcement-broadcasts';
const STATUS_BATCH_SIZE = 10;

export const broadcastNotificationType = {
  id: BROADCAST_NOTIFICATION_TYPE,
  name: 'Platform broadcast',
  description: 'Emails a platform announcement to the administrator of a tenant.',
  publicSubscribe: false,
  manageSubscribe: false,
  subscriberRoles: [],
  channels: ['email'],
  addressPath: 'recipientEmail',
  events: [
    {
      namespace: BROADCAST_EVENT_NAMESPACE,
      name: BROADCAST_EVENT_NAME,
      templates: {
        email: {
          subject: '{{ event.payload.title }}',
          title: '{{ event.payload.title }}',
          subtitle: 'Platform announcement for {{ event.payload.tenantName }}',
          body: `
<section>
  {{#each event.payload.paragraphs}}<p>{{#each this}}{{this}}{{#unless @last}}<br>{{/unless}}{{/each}}</p>{{/each}}
</section>`,
        },
      },
    },
  ],
};

let notificationTypeEnsured = false;

async function ensureNotificationType(token: string): Promise<void> {
  if (notificationTypeEnsured) return;
  try {
    await adspPatch(
      `${serviceUrl('configuration-service:v2')}/configuration/platform/notification-service`,
      { operation: 'UPDATE', update: { [BROADCAST_NOTIFICATION_TYPE]: broadcastNotificationType } },
      token,
    );
  } catch (err) {
    logger.warn(`Failed to register the ${BROADCAST_NOTIFICATION_TYPE} notification type: ${(err as Error).message}`);
    throw err;
  }
  notificationTypeEnsured = true;
}

export async function listTenants(): Promise<BroadcastTenant[]> {
  const token = await getServiceToken();
  const { results } = await adspGet<TenantsResponse>(`${serviceUrl('tenant-service:v2')}/tenants`, token);
  return results;
}

function recordsUrl(): string {
  return `${serviceUrl('configuration-service:v2')}/configuration/${BROADCAST_EVENT_NAMESPACE}/${RECORDS_NAME}`;
}

async function readRecords(token: string): Promise<Record<string, BroadcastRecord>> {
  const configuration = await adspGet<BroadcastsConfiguration>(`${recordsUrl()}/latest?core`, token);
  return configuration?.broadcasts ?? {};
}

async function writeRecords(broadcasts: Record<string, BroadcastRecord>, token: string): Promise<void> {
  await adspPatch(recordsUrl(), { operation: 'REPLACE', configuration: { broadcasts } }, token);
}

export async function broadcastAnnouncementIds(): Promise<Set<string>> {
  return new Set(Object.keys(await readRecords(await getServiceToken())));
}

export async function hasBroadcast(announcementId: string): Promise<boolean> {
  return announcementId in (await readRecords(await getServiceToken()));
}

export async function removeBroadcast(announcementId: string): Promise<void> {
  const token = await getServiceToken();
  const records = await readRecords(token);
  if (!(announcementId in records)) return;
  delete records[announcementId];
  await writeRecords(records, token);
}

export function toParagraphs(body: string): string[][] {
  return body
    .split(/\r?\n[ \t]*\r?\n/)
    .map((paragraph) => paragraph.split(/\r?\n/).filter((line) => line.trim() !== ''))
    .filter((lines) => lines.length > 0);
}

async function sendTenantEvent(
  announcement: BroadcastAnnouncement,
  tenant: BroadcastTenant,
  sender: BroadcastSender,
  token: string,
): Promise<void> {
  await adspPost(
    `${serviceUrl('event-service')}/event/v1/events`,
    {
      namespace: BROADCAST_EVENT_NAMESPACE,
      name: BROADCAST_EVENT_NAME,
      timestamp: new Date().toISOString(),
      correlationId: `${announcement.id}:${tenant.id}`,
      tenantId: tenant.id,
      payload: {
        title: announcement.title,
        body: announcement.body,
        paragraphs: toParagraphs(announcement.body),
        priority: announcement.priority,
        tenantName: tenant.name,
        recipientEmail: tenant.adminEmail,
        sentBy: sender,
      },
    },
    token,
  );
}

export interface BroadcastResult {
  sent: Array<{ id: string; name: string }>;
  skipped: Array<{ id: string; name: string }>;
  failed: Array<{ id: string; name: string }>;
}

export async function sendBroadcast(
  announcement: BroadcastAnnouncement,
  tenants: BroadcastTenant[],
  sender: BroadcastSender,
): Promise<BroadcastResult> {
  const token = await getServiceToken();
  const withEmail = tenants.filter((tenant) => tenant.adminEmail);
  const skipped = tenants.filter((tenant) => !tenant.adminEmail);

  if (withEmail.length > 0) {
    await ensureNotificationType(token);
  }

  const outcomes = await Promise.allSettled(
    withEmail.map((tenant) => sendTenantEvent(announcement, tenant, sender, token)),
  );
  const rejections = outcomes.filter((outcome): outcome is PromiseRejectedResult => outcome.status === 'rejected');
  if (withEmail.length > 0 && rejections.length === withEmail.length) {
    throw rejections[0].reason;
  }
  rejections.forEach(({ reason }) =>
    logger.warn(`Failed to send announcement broadcast: ${(reason as Error).message}`),
  );

  const sent = withEmail.filter((_tenant, index) => outcomes[index].status === 'fulfilled');
  const failed = withEmail.filter((_tenant, index) => outcomes[index].status === 'rejected');

  const records = await readRecords(token);
  records[announcement.id] = {
    sentAt: new Date().toISOString(),
    sentBy: sender,
    tenants: [
      ...sent.map(({ id, name }) => ({ id, name, outcome: 'queued' as const })),
      ...failed.map(({ id, name }) => ({ id, name, outcome: 'rejected' as const })),
      ...skipped.map(({ id, name }) => ({ id, name, outcome: 'no-email' as const })),
    ],
  };
  await writeRecords(records, token);

  const summary = ({ id, name }: BroadcastTenant) => ({ id, name });
  return { sent: sent.map(summary), skipped: skipped.map(summary), failed: failed.map(summary) };
}

async function hasNotificationEvent(
  tenantId: string,
  correlationId: string,
  name: 'notification-sent' | 'notification-send-failed',
  token: string,
): Promise<boolean> {
  const params = new URLSearchParams({
    tenantId,
    correlationId,
    context: JSON.stringify({ namespace: 'notification-service', name }),
    top: '1',
  });
  const data = await adspGet<ValueEventsResponse>(
    `${serviceUrl('value-service')}/value/v1/event-service/values/event?${params}`,
    token,
  );
  return (data?.['event-service']?.event?.length ?? 0) > 0;
}

async function deliveryStatus(announcementId: string, tenant: BroadcastRecord['tenants'][number], token: string) {
  if (tenant.outcome === 'no-email') return 'no-email' as DeliveryStatus;
  if (tenant.outcome === 'rejected') return 'failed' as DeliveryStatus;

  const correlationId = `${announcementId}:${tenant.id}`;
  if (await hasNotificationEvent(tenant.id, correlationId, 'notification-sent', token)) return 'sent';
  if (await hasNotificationEvent(tenant.id, correlationId, 'notification-send-failed', token)) return 'failed';
  return 'pending';
}

export interface BroadcastStatus {
  sentAt: string;
  sentBy: BroadcastSender;
  tenants: Array<{ id: string; name: string; status: DeliveryStatus }>;
}

export async function readBroadcastStatus(announcementId: string): Promise<BroadcastStatus | null> {
  const token = await getServiceToken();
  const record = (await readRecords(token))[announcementId];
  if (!record) return null;

  const tenants: BroadcastStatus['tenants'] = [];
  for (let start = 0; start < record.tenants.length; start += STATUS_BATCH_SIZE) {
    const batch = record.tenants.slice(start, start + STATUS_BATCH_SIZE);
    const statuses = await Promise.all(batch.map((tenant) => deliveryStatus(announcementId, tenant, token)));
    batch.forEach(({ id, name }, index) => tenants.push({ id, name, status: statuses[index] }));
  }
  return { sentAt: record.sentAt, sentBy: record.sentBy, tenants };
}
