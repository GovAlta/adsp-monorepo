import { UnauthorizedUserError } from '@abgov/adsp-service-sdk';
import { RequestHandler } from 'express';
import * as NodeCache from 'node-cache';
import { Logger } from 'winston';
import { TenantRepository } from '../repository';
import { MembershipReader } from '../types';

const LOG_CONTEXT = { context: 'MembershipRouter' };

interface MembershipResponse {
  id: string;
  name: string;
  realm: string;
  userId: string;
  roles: string[];
}

export function getMemberships(
  logger: Logger,
  repository: TenantRepository,
  reader: MembershipReader,
  cache = new NodeCache({ stdTTL: 300 }),
): RequestHandler {
  return async (req, res, next) => {
    try {
      const user = req.user;
      if (!user.isCore) {
        throw new UnauthorizedUserError('get tenant memberships', user);
      }

      let results = cache.get<MembershipResponse[]>(user.id);
      if (!results) {
        const tenants = await repository.find({ activeOnly: true });
        const memberships = await reader.findMemberships(
          user.id,
          tenants.map(({ realm }) => realm),
        );
        results = tenants
          .filter(({ realm }) => memberships[realm])
          .map(({ id, name, realm }) => ({
            id: `urn:ads:platform:tenant-service:v2:/tenants/${id}`,
            name,
            realm,
            ...memberships[realm],
          }));
        cache.set(user.id, results);
      }

      res.send({ results });
    } catch (err) {
      logger.error(`Failed to get tenant memberships with error: ${err.message}`, LOG_CONTEXT);
      next(err);
    }
  };
}
