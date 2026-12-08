import { Router } from 'express';
import { getRbacData } from '../session/router';

export function createAdminRouter(): Router {
  const router = Router();

  router.get('/platform-users', async (_req, res) => {
    try {
      const data = await getRbacData();
      return res.json(data);
    } catch (err) {
      return res.status(502).json({ error: 'Failed to fetch RBAC data', detail: (err as Error).message });
    }
  });

  return router;
}
