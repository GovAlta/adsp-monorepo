import { adspId } from '@abgov/adsp-service-sdk';
import { RequestHandler } from 'express';
import { Logger } from 'winston';
import { TenantRepository } from '../repository';
import { WorkspaceClientRegistrar } from '../types';

const LOG_CONTEXT = { context: 'WorkspaceRegistrations' };
// Tenants in progress at once; each starts as soon as another finishes. About 100 tenants take around 10 seconds,
// within the route's timeout, without flooding Keycloak and token handler.
const CONCURRENCY = 10;

interface RegisteredTenant {
  id: string;
  name: string;
}

/**
 * Registers the workspace client in every active tenant that doesn't have it yet. Registered tenants are skipped,
 * because registering again would replace the client and end its sign-ins, so the request is safe to repeat.
 */
export function registerWorkspaceClients(
  logger: Logger,
  repository: TenantRepository,
  registrar: WorkspaceClientRegistrar,
): RequestHandler {
  return async (_req, res, next) => {
    try {
      const tenants = await repository.find({ activeOnly: true });
      const registered: RegisteredTenant[] = [];
      const failed: (RegisteredTenant & { error: string })[] = [];
      let alreadyRegistered = 0;

      let next = 0;
      async function registerNext() {
        while (next < tenants.length) {
          const { id, name, realm } = tenants[next++];
          const tenantId = adspId`urn:ads:platform:tenant-service:v2:/tenants/${id}`;
          try {
            if (await registrar.isRegistered({ id: tenantId, realm })) {
              alreadyRegistered++;
              continue;
            }
            await registrar.register({ id: tenantId, realm });
            registered.push({ id: tenantId.toString(), name });
          } catch (err) {
            logger.warn(`Failed to register the workspace client in realm '${realm}': ${err.message}`, LOG_CONTEXT);
            failed.push({ id: tenantId.toString(), name, error: err.message });
          }
        }
      }
      await Promise.all(Array.from({ length: Math.min(CONCURRENCY, tenants.length) }, registerNext));

      logger.info(
        `Workspace client registrations: ${registered.length} registered, ${alreadyRegistered} already registered, ` +
          `${failed.length} failed.`,
        LOG_CONTEXT,
      );
      res.send({ registered, alreadyRegistered, failed });
    } catch (err) {
      next(err);
    }
  };
}
