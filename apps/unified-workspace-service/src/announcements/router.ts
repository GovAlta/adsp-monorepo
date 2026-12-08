import * as express from 'express';
import { requirePlatformRole } from '../access';

interface Announcement {
  id: string;
  title: string;
  body: string;
  priority: 'info' | 'warning' | 'critical';
  createdAt: string;
  author: string;
}

const store: Announcement[] = [
  {
    id: 'ann-maintenance-2026',
    title: 'ADSP Unified Workspace – Scheduled Maintenance',
    body: 'As part of introducing ADSP Unified Workspace and continuing to improve the ADSP experience, we will be completing scheduled maintenance during the following window:\n\nMaintenance window: [Date], [Start Time] – [End Time] MT\n\nDuring this window, some ADSP services may be temporarily unavailable or experience intermittent disruption. Teams should avoid planning critical deployments or changes during the maintenance period.\n\nNo action is required from most users. We will provide an update once maintenance is complete and services are operating normally.\n\nThank you for your patience as we continue improving the ADSP platform.',
    priority: 'warning',
    createdAt: new Date().toISOString(),
    author: 'Platform Team',
  },
];

export function createAnnouncementsRouter() {
  const router = express.Router();

  router.get('/', (_req, res) => {
    res.json({ announcements: store, total: store.length });
  });

  router.post('/', requirePlatformRole, (req, res) => {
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
    const session = req.session as express.Request['session'] & { user?: { name?: string; email?: string } };
    const item: Announcement = {
      id: `ann-${Date.now()}`,
      title,
      body,
      priority,
      createdAt: new Date().toISOString(),
      author: session?.user?.name ?? session?.user?.email ?? 'Platform Admin',
    };
    store.unshift(item);
    res.status(201).json(item);
  });

  router.put('/:id', requirePlatformRole, (req, res) => {
    const idx = store.findIndex((a) => a.id === req.params.id);
    if (idx === -1) {
      res.status(404).json({ error: 'Not found' });
      return;
    }
    const { title, body, priority } = req.body as {
      title?: string;
      body?: string;
      priority?: 'info' | 'warning' | 'critical';
    };
    if (!title || !body) {
      res.status(400).json({ error: 'title and body are required' });
      return;
    }
    store[idx] = {
      ...store[idx],
      title,
      body,
      priority: priority ?? store[idx].priority,
    };
    res.json(store[idx]);
    return;
  });

  router.delete('/:id', requirePlatformRole, (req, res) => {
    const idx = store.findIndex((a) => a.id === req.params.id);
    if (idx === -1) {
      res.status(404).json({ error: 'Not found' });
      return;
    }
    store.splice(idx, 1);
    res.status(204).send();
  });

  return router;
}
