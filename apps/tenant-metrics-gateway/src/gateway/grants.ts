import { requireTenantMetricLabel } from '@abgov/adsp-service-sdk';
import { RedisClient } from 'redis';
import { Membership } from './memberships';

// A tenant the user may view, until it expires or the next check replaces it.
export interface Grant {
  // Bare tenant ID, the value of the adsp_tenant_id metric label.
  tenantId: string;
  name: string;
  realm: string;
  checkedAt: number;
  expiresAt: number;
}

/**
 * Tenants whose memberships hold the viewer role of the gateway's client. Memberships are read with that client, so
 * the role counts when it comes through tenant-admin too. Tenants whose ID can't be a metric label are left out.
 */
export function toGrants(memberships: Membership[], viewerRole: string, now: number, ttlMs: number): Grant[] {
  return memberships
    .filter(({ roles }) => roles.includes(viewerRole))
    .flatMap(({ id, name, realm }) => {
      try {
        return [{ tenantId: requireTenantMetricLabel(id), name, realm, checkedAt: now, expiresAt: now + ttlMs }];
      } catch {
        return [];
      }
    });
}

/**
 * Grants in Redis, shared with the tenant metrics filter (CS-6052), which reads them for every Grafana query.
 *
 * Contract: one hash per user at `tmg:grants:<login>` (login `core:<sub>`, the X-WEBAUTH-USER Grafana gets). Each
 * field is a tenant ID and its value the JSON of { name, realm, checkedAt, expiresAt } (milliseconds since the epoch).
 * A reader must ignore grants past expiresAt. Each check replaces the whole hash, and the key expires with the grants.
 */
export interface GrantStore {
  save(login: string, grants: Grant[], ttlMs: number): Promise<void>;
  find(login: string, now?: number): Promise<Grant[]>;
  remove(login: string): Promise<void>;
}

export const grantsKey = (login: string): string => `tmg:grants:${login}`;

function run<T>(command: (done: (err: Error | null, result?: T) => void) => void): Promise<T> {
  return new Promise((resolve, reject) => command((err, result) => (err ? reject(err) : resolve(result))));
}

export function createRedisGrantStore(redisClient: RedisClient): GrantStore {
  return {
    async save(login, grants, ttlMs) {
      const key = grantsKey(login);
      const multi = redisClient.multi().del(key);
      if (grants.length > 0) {
        const fields = grants.flatMap(({ tenantId, name, realm, checkedAt, expiresAt }) => [
          tenantId,
          JSON.stringify({ name, realm, checkedAt, expiresAt }),
        ]);
        multi.hset(key, ...(fields as [string, string])).pexpire(key, ttlMs);
      }
      await run((done) => multi.exec(done));
    },
    async find(login, now = Date.now()) {
      const values =
        (await run<Record<string, string> | null>((done) => redisClient.hgetall(grantsKey(login), done))) ?? {};
      return Object.entries(values)
        .map(([tenantId, value]) => ({ tenantId, ...JSON.parse(value) }) as Grant)
        .filter(({ expiresAt }) => expiresAt > now);
    },
    async remove(login) {
      await run((done) => redisClient.del(grantsKey(login), done));
    },
  };
}
