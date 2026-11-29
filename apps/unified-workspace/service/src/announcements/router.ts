import * as express from 'express';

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
    id: 'ann-welcome',
    title: 'Welcome to ADSP Unified Workspace',
    body: 'Real-time operator dashboard for all ADSP platform services and tenants. Use the sidebar to navigate between views.',
    priority: 'info',
    createdAt: new Date().toISOString(),
    author: 'Platform Team',
  },
];

export function createAnnouncementsRouter() {
  const router = express.Router();

  router.get('/', (_req, res) => {
    res.json({ announcements: store, total: store.length });
  });

  router.post('/', (req, res) => {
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
    const session = req.session as express.Request['session'] & { user?: { name?: string } };
    const item: Announcement = {
      id: `ann-${Date.now()}`,
      title,
      body,
      priority,
      createdAt: new Date().toISOString(),
      author: session?.user?.name ?? 'Operator',
    };
    store.unshift(item);
    res.status(201).json(item);
  });

  router.delete('/:id', (req, res) => {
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
