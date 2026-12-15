import * as express from 'express';
import { requirePlatformRole } from '../access';
import { adspGet, adspPatch } from '../adsp/client';
import { serviceUrl } from '../adsp/directory';
import { logger } from '../logger';
import {
  broadcastAnnouncementIds,
  hasBroadcast,
  listTenants,
  readBroadcastStatus,
  removeBroadcast,
  sendBroadcast,
} from './broadcast';

interface Announcement {
  id: string;
  title: string;
  body: string;
  priority: 'info' | 'warning' | 'critical';
  createdAt: string;
  author: string;
}

interface AnnouncementsConfiguration {
  items?: Announcement[];
}

const NAMESPACE = 'unified-workspace-service';
const NAME = 'announcements';
const DEFINITION_KEY = `${NAMESPACE}:${NAME}`;
const TITLE_MAX_LENGTH = 200;
const BODY_MAX_LENGTH = 5000;

let anonymousReadEnsured = false;

async function ensureAnonymousRead(token?: string): Promise<void> {
  if (anonymousReadEnsured) return;
  try {
    await adspPatch(
      `${serviceUrl('configuration-service:v2')}/configuration/platform/configuration-service`,
      {
        operation: 'UPDATE',
        update: {
          [DEFINITION_KEY]: { anonymousRead: true, description: 'Platform announcements.', configurationSchema: {} },
        },
      },
      token,
    );
    anonymousReadEnsured = true;
  } catch (err) {
    logger.warn(`Failed to register announcements for anonymous read: ${(err as Error).message}`);
    return;
  }
}

async function readAnnouncements(): Promise<Announcement[]> {
  try {
    const configuration = await adspGet<AnnouncementsConfiguration>(
      `${serviceUrl('configuration-service:v2')}/configuration/${NAMESPACE}/${NAME}/latest?core`,
    );
    return configuration?.items ?? [];
  } catch (err) {
    logger.warn(`Failed to fetch announcements: ${(err as Error).message}`);
    return [];
  }
}

async function writeAnnouncements(items: Announcement[], token?: string): Promise<void> {
  await ensureAnonymousRead(token);
  await adspPatch(
    `${serviceUrl('configuration-service:v2')}/configuration/${NAMESPACE}/${NAME}`,
    { operation: 'REPLACE', configuration: { items } },
    token,
  );
}

export function createAnnouncementsRouter(): express.Router {
  const router = express.Router();

  function lengthError(title: string, body: string): string | null {
    if (title.length > TITLE_MAX_LENGTH) return `title must be ${TITLE_MAX_LENGTH} characters or fewer`;
    if (body.length > BODY_MAX_LENGTH) return `body must be ${BODY_MAX_LENGTH} characters or fewer`;
    return null;
  }

  router.get('/', async (req, res) => {
    try {
      const items = (await readAnnouncements()).map(
        ({ broadcast: _stored, ...item }: Announcement & { broadcast?: unknown }) => item,
      );
      const role = req.user?.platformRole;
      if (role !== 'admin' && role !== 'operator') {
        res.json({ announcements: items, total: items.length });
        return;
      }
      const broadcast = await broadcastAnnouncementIds(req.user?.token?.bearer ?? '').catch((err: Error) => {
        logger.warn(`Failed to read broadcast records: ${err.message}`);
        return new Set<string>();
      });
      res.json({
        announcements: items.map((item) => ({ ...item, broadcast: broadcast.has(item.id) })),
        total: items.length,
      });
    } catch (err) {
      res.status(502).json({ error: 'Failed to fetch announcements', detail: (err as Error).message });
    }
  });

  router.get('/broadcast-tenants', requirePlatformRole, async (req, res) => {
    try {
      const tenants = await listTenants(req.user?.token?.bearer ?? '');
      res.set('Cache-Control', 'no-store');
      res.json({
        tenants: tenants.map(({ id, name, adminEmail }) => ({ id, name, adminEmail: adminEmail || null })),
      });
    } catch (err) {
      res.status(502).json({ error: 'Failed to fetch tenants', detail: (err as Error).message });
    }
  });

  router.post('/', requirePlatformRole, async (req, res) => {
    const {
      title,
      body,
      priority = 'info',
    } = req.body as {
      title?: string;
      body?: string;
      priority?: 'info' | 'warning' | 'critical';
    };
    if (!title || !body) {
      res.status(400).json({ error: 'title and body are required' });
      return;
    }
    const titleOrBodyError = lengthError(title, body);
    if (titleOrBodyError) {
      res.status(400).json({ error: titleOrBodyError });
      return;
    }
    const item: Announcement = {
      id: `ann-${Date.now()}`,
      title,
      body,
      priority,
      createdAt: new Date().toISOString(),
      author: req.user?.name ?? req.user?.email ?? 'Platform Admin',
    };
    try {
      const items = await readAnnouncements();
      items.unshift(item);
      await writeAnnouncements(items, req.user?.token?.bearer);
      res.status(201).json(item);
    } catch (err) {
      res.status(502).json({ error: 'Failed to save announcement', detail: (err as Error).message });
    }
  });

  router.put('/:id', requirePlatformRole, async (req, res) => {
    const { title, body, priority } = req.body as {
      title?: string;
      body?: string;
      priority?: 'info' | 'warning' | 'critical';
    };
    if (!title || !body) {
      res.status(400).json({ error: 'title and body are required' });
      return;
    }
    const titleOrBodyError = lengthError(title, body);
    if (titleOrBodyError) {
      res.status(400).json({ error: titleOrBodyError });
      return;
    }
    try {
      const items = await readAnnouncements();
      const idx = items.findIndex((a) => a.id === req.params.id);
      if (idx === -1) {
        res.status(404).json({ error: 'Not found' });
        return;
      }
      items[idx] = { ...items[idx], title, body, priority: priority ?? items[idx].priority };
      await writeAnnouncements(items, req.user?.token?.bearer);
      res.json(items[idx]);
    } catch (err) {
      res.status(502).json({ error: 'Failed to save announcement', detail: (err as Error).message });
    }
  });

  router.delete('/:id', requirePlatformRole, async (req, res) => {
    try {
      const items = await readAnnouncements();
      const idx = items.findIndex((a) => a.id === req.params.id);
      if (idx === -1) {
        res.status(404).json({ error: 'Not found' });
        return;
      }
      items.splice(idx, 1);
      await writeAnnouncements(items, req.user?.token?.bearer);
    } catch (err) {
      res.status(502).json({ error: 'Failed to delete announcement', detail: (err as Error).message });
      return;
    }
    try {
      await removeBroadcast(req.params.id, req.user?.token?.bearer ?? '');
    } catch (err) {
      logger.warn(`Failed to remove broadcast record for ${req.params.id}: ${(err as Error).message}`);
    }
    res.status(204).send();
  });

  router.post('/:id/broadcast', requirePlatformRole, async (req, res) => {
    const token = req.user?.token?.bearer ?? '';
    const { tenantIds } = req.body as { tenantIds?: string[] | 'all' };
    if (tenantIds !== 'all' && (!Array.isArray(tenantIds) || tenantIds.length === 0)) {
      res.status(400).json({ error: "tenantIds must be 'all' or a non-empty list of tenant ids" });
      return;
    }
    try {
      const announcement = (await readAnnouncements()).find((a) => a.id === req.params.id);
      if (!announcement) {
        res.status(404).json({ error: 'Not found' });
        return;
      }
      if (await hasBroadcast(announcement.id, token)) {
        res.status(409).json({ error: 'This announcement has already been broadcast' });
        return;
      }
      const allTenants = await listTenants(token);
      const tenants = tenantIds === 'all' ? allTenants : allTenants.filter((t) => tenantIds?.includes(t.id));
      if (tenantIds !== 'all' && tenants.length !== new Set(tenantIds).size) {
        res.status(400).json({ error: 'tenantIds includes an unknown tenant' });
        return;
      }
      const result = await sendBroadcast(
        announcement,
        tenants,
        { name: req.user?.name, email: req.user?.email },
        token,
      );
      res.status(201).json(result);
    } catch (err) {
      res.status(502).json({ error: 'Failed to send broadcast', detail: (err as Error).message });
    }
  });

  router.get('/:id/broadcast-status', requirePlatformRole, async (req, res) => {
    try {
      const status = await readBroadcastStatus(req.params.id, req.user?.token?.bearer ?? '');
      if (!status) {
        res.status(404).json({ error: 'This announcement has not been broadcast' });
        return;
      }
      res.json(status);
    } catch (err) {
      const detail = (err as Error).message;
      if (detail.includes('/value/v1/') && /HTTP (401|403)/.test(detail)) {
        res.status(403).json({
          error:
            "Your account doesn't have permission to read delivery status yet. Ask the platform team to grant the value-reader role on value-service.",
          detail,
        });
        return;
      }
      res.status(502).json({ error: 'Failed to read broadcast status', detail });
    }
  });

  return router;
}
