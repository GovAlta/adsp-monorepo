import { Router } from 'express';
import { getServiceActorId } from '../adsp/client';
import { environment } from '../environments/environment';

export function createSessionRouter(): Router {
  const router = Router();

  router.get('/', async (req, res) => {
    const user = req.user;
    // Keycloak's own check, the one keycloak-js uses, for whether its cookies reach a frame on this site.
    const cookieCheckUrl = `${environment.KEYCLOAK_ISSUER}/protocol/openid-connect/3p-cookies/step1.html`;
    if (!user) {
      res.json({ authenticated: false, tenants: [], platformRole: 'none', cookieCheckUrl });
      return;
    }
    res.json({
      authenticated: true,
      user: { sub: user.id, email: user.email, name: user.name },
      tenants: [],
      platformRole: user.platformRole ?? 'none',
      cookieCheckUrl,
      workspaceActorId: await getServiceActorId().catch(() => undefined),
    });
  });

  return router;
}
