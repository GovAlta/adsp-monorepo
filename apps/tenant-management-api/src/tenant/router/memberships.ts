import { UnauthorizedUserError } from '@abgov/adsp-service-sdk';
import { InvalidOperationError } from '@core-services/core-common';
import { RequestHandler } from 'express';
import * as NodeCache from 'node-cache';
import { Logger } from 'winston';
import { TenantRepository } from '../repository';
import { MembershipReader } from '../types';

const LOG_CONTEXT = { context: 'MembershipRouter' };
// The same clients the roles are listed for: ADSP service clients.
const CLIENT_ID_PATTERN = /^urn:ads:[a-z0-9-]+:[a-z0-9-]+$/;

function parseClient(value: unknown): string | undefined {
  if (value === undefined) {
    return undefined;
  }
  if (typeof value !== 'string' || !CLIENT_ID_PATTERN.test(value)) {
    throw new InvalidOperationError('Client must be an ADSP client ID, such as urn:ads:platform:my-service.');
  }
  return value;
}

interface MembershipResponse {
  id: string;
  name: string;
  realm: string;
  userId: string;
  roles: string[];
}

/**
 * @param cacheSkipClients Clients whose callers always get a fresh result, matched on the token's `azp`. A caller that
 * checks access, such as the tenant metrics gateway, then sees a removed role on its next call.
 */
export function getMemberships(
  logger: Logger,
  repository: TenantRepository,
  reader: MembershipReader,
  cacheSkipClients: string[] = [],
  cache = new NodeCache({ stdTTL: 300 }),
): RequestHandler {
  return async (req, res, next) => {
    try {
      const user = req.user;
      if (!user.isCore) {
        throw new UnauthorizedUserError('get tenant memberships', user);
      }

      const client = parseClient(req.query.client);
      const cacheKey = client ? `${user.id}:${client}` : user.id;
      let results = cacheSkipClients.includes(user.token?.azp) ? undefined : cache.get<MembershipResponse[]>(cacheKey);
      if (!results) {
        const tenants = await repository.find({ activeOnly: true });
        const memberships = await reader.findMemberships(
          user.id,
          tenants.map(({ realm }) => realm),
          client,
        );
        results = tenants
          .filter(({ realm }) => memberships[realm])
          .map(({ id, name, realm }) => ({
            id: `urn:ads:platform:tenant-service:v2:/tenants/${id}`,
            name,
            realm,
            ...memberships[realm],
          }));
        cache.set(cacheKey, results);
      }

      res.send({ results });
    } catch (err) {
      logger.error(`Failed to get tenant memberships with error: ${err.message}`, LOG_CONTEXT);
      next(err);
    }
  };
}
