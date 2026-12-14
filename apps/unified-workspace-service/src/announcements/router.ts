import * as express from 'express';
import { requirePlatformRole } from '../access';
import { adspGet, adspPatch } from '../adsp/client';
import { serviceUrl } from '../adsp/directory';
import { logger } from '../logger';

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

  router.get('/', async (_req, res) => {
    try {
      const items = await readAnnouncements();
      res.json({ announcements: items, total: items.length });
    } catch (err) {
      res.status(502).json({ error: 'Failed to fetch announcements', detail: (err as Error).message });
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
      res.status(204).send();
    } catch (err) {
      res.status(502).json({ error: 'Failed to delete announcement', detail: (err as Error).message });
    }
  });

  return router;
}
