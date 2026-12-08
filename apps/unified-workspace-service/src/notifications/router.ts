import { Router } from 'express';
import { adspGet, getServiceToken } from '../adsp/client';
import { serviceUrl } from '../adsp/directory';

interface SentNotification {
  id: string;
  typeId: string;
  typeName: string;
  subject: string;
  body: string;
  sentAt: string;
  recipientCount: number;
  status: 'sent' | 'failed';
}

const notificationHistory: SentNotification[] = [];

interface TenantResult {
  id: string;
  name: string;
  realm: string;
}

interface NotificationType {
  id: string;
  name: string;
}

export function createNotificationsRouter(): Router {
  const router = Router();

  router.get('/history', (_req, res) => {
    res.json({ notifications: [...notificationHistory].reverse() });
  });

  router.post('/send', async (req, res) => {
    const { typeId, subject, body } = req.body as { typeId?: string; subject: string; body: string };
    if (!subject?.trim() || !body?.trim()) {
      return res.status(400).json({ error: 'subject and body are required' });
    }

    let recipientCount = 0;
    let typeName = 'Broadcast';

    try {
      const token = await getServiceToken();

      if (typeId) {
        try {
          const [realm, id] = typeId.split(':');
          const tenantsData = await adspGet<{ results: TenantResult[] }>(`${serviceUrl('tenant-service:v2')}/tenants`, token);
          const tenant = tenantsData.results.find((t) => t.realm === realm);
          if (tenant) {
            const nt = await adspGet<NotificationType>(
              `${serviceUrl('notification-service:v1')}/types/${encodeURIComponent(id)}?tenantId=${encodeURIComponent(tenant.id)}`,
              token,
            );
            typeName = nt.name ?? typeName;
          }
        } catch {
          // Keep the type ID as the name when the type can't be looked up.
        }
      }

      const tenantsData = await adspGet<{ results: TenantResult[] }>(`${serviceUrl('tenant-service:v2')}/tenants`, token);
      recipientCount = tenantsData.results.length;

      const record: SentNotification = {
        id: `notif-${Date.now()}`,
        typeId: typeId ?? '',
        typeName,
        subject: subject.trim(),
        body: body.trim(),
        sentAt: new Date().toISOString(),
        recipientCount,
        status: 'sent',
      };
      notificationHistory.push(record);
      return res.json({ success: true, recipientCount, notificationId: record.id });
    } catch (err) {
      const record: SentNotification = {
        id: `notif-${Date.now()}`,
        typeId: typeId ?? '',
        typeName,
        subject: subject.trim(),
        body: body.trim(),
        sentAt: new Date().toISOString(),
        recipientCount: 0,
        status: 'failed',
      };
      notificationHistory.push(record);
      return res.status(502).json({ error: 'Failed to send notification', detail: (err as Error).message });
    }
  });

  return router;
}
