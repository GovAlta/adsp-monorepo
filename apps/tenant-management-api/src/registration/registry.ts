import { hasRequiredRole, UnauthorizedUserError, User } from '@abgov/adsp-service-sdk';
import { Router } from 'express';
import { TenantServiceRoles } from '../tenant/roles';
import type { RegistrationStore } from './store';

export const REGISTRY_READER_ROLE = `urn:ads:platform:tenant-service:${TenantServiceRoles.ApplicationRegistryReader}`;

interface RegistryRouterProps {
  store: Pick<RegistrationStore, 'registry'>;
}

/**
 * The read-only registry for the ADSP Proxy: every registration of every tenant. Only a core service account with the
 * reader role can read it, and the role gives no right to manage registrations.
 */
export function createRegistryRouter({ store }: RegistryRouterProps): Router {
  const router = Router();
  router.get('/registry', async (req, res, next) => {
    try {
      const user = req.user as User;
      if (!user?.isCore || !hasRequiredRole(user, REGISTRY_READER_ROLE)) {
        throw new UnauthorizedUserError('read the application registry', user);
      }
      res.send(await store.registry());
    } catch (err) {
      next(err);
    }
  });
  return router;
}
