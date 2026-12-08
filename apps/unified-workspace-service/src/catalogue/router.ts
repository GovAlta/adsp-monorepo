import { Router } from 'express';
import { buildCatalogue } from './entries';

export function createCatalogueRouter(): Router {
  const router = Router();

  router.get('/', (req, res) => {
    const platformRole = req.session.user?.platformRole;
    const platformUser = platformRole === 'admin' || platformRole === 'operator';

    res.set('Cache-Control', 'no-store');
    res.json({ entries: buildCatalogue(platformUser) });
  });

  return router;
}
