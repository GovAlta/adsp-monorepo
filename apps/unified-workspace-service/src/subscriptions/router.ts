import { Router } from 'express';
import { adspGet, getServiceToken } from '../adsp/client';
import { serviceUrl } from '../adsp/directory';

interface Membership {
  id: string;
  name: string;
  realm: string;
  userId: string;
  roles: string[];
}

interface NotificationType {
  id: string;
  name: string;
  description?: string;
  channels?: string[];
}

interface SubscriberSubscription {
  typeId: string;
  type?: NotificationType;
}

interface SubscriberDetails {
  id: string;
  subscriptions?: SubscriberSubscription[];
}

interface Subscription {
  tenantId: string;
  tenantName: string;
  typeName: string;
  channels: string[];
  subscriberId: string;
}

// Read with the user's own token, so tenant-service returns only that user's memberships (CS-5975).
async function getMemberships(accessToken?: string): Promise<Membership[] | null> {
  if (!accessToken) {
    return null;
  }
  try {
    const { results } = await adspGet<{ results: Membership[] }>(
      `${serviceUrl('tenant-service:v2')}/memberships`,
      accessToken,
    );
    return results;
  } catch (err) {
    console.warn(`Tenant memberships unavailable: ${(err as Error).message}`);
    return null;
  }
}

async function getTenantSubscriptions(tenant: Membership, token: string): Promise<Subscription[]> {
  try {
    const details = await adspGet<SubscriberDetails>(
      `${serviceUrl('notification-service:v1')}/subscribers/for-user?userId=${encodeURIComponent(
        tenant.userId,
      )}&includeSubscriptions=true&tenantId=${encodeURIComponent(tenant.id)}`,
      token,
    );
    return (details.subscriptions ?? []).map((subscription) => ({
      tenantId: tenant.id,
      tenantName: tenant.name,
      typeName: subscription.type?.name ?? subscription.typeId,
      channels: subscription.type?.channels ?? [],
      subscriberId: details.id,
    }));
  } catch (err) {
    console.warn(`Subscriptions unavailable for tenant '${tenant.name}': ${(err as Error).message}`);
    return [];
  }
}

export function createSubscriptionsRouter(): Router {
  const router = Router();

  router.get('/', async (req, res) => {
    const memberships = await getMemberships(req.session.accessToken);
    if (memberships === null) {
      return res.json({ subscriptions: [], membershipsAvailable: false });
    }

    try {
      const token = await getServiceToken();
      const results = await Promise.allSettled(memberships.map((tenant) => getTenantSubscriptions(tenant, token)));
      const subscriptions = results.flatMap((result) => (result.status === 'fulfilled' ? result.value : []));
      return res.json({ subscriptions, membershipsAvailable: true });
    } catch (err) {
      return res.status(502).json({ error: 'Failed to fetch subscriptions', detail: (err as Error).message });
    }
  });

  return router;
}
