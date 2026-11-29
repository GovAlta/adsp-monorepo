import { Router } from 'express';

const PLATFORM_ROLES = [
  'platform:operator',
  'platform:tenant-admin',
  'platform:metrics-reader',
  'platform:audit-reader',
  'platform:feedback-reader',
];

function shellFor(roles: string[]): 'operator' | 'authenticated' | 'public' {
  if (roles.includes('platform:operator') || roles.includes('platform:tenant-admin')) return 'operator';
  return 'authenticated';
}

export function createSessionRouter(): Router {
  const router = Router();

  router.get('/', (req, res) => {
    const user = req.session?.user;
    if (!user) {
      res.json({ authenticated: false, platformRoles: [], tenants: [], shell: 'public' });
      return;
    }
    const platformRoles = user.roles.filter((r) => PLATFORM_ROLES.includes(r));
    res.json({
      authenticated: true,
      user: { sub: user.sub, email: user.email, name: user.name },
      platformRoles,
      tenants: [],
      shell: shellFor(platformRoles),
    });
  });

  return router;
}
