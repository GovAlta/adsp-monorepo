import { RedisClient } from 'redis';

/**
 * Reads a user's granted tenants from the tenant metrics gateway's Redis. The gateway's contract
 * (docs/services/tenant-metrics-gateway.md): one hash per user at `tmg:grants:<login>`, where the login is the Grafana
 * user (X-WEBAUTH-USER); each field is a bare tenant ID and each value JSON with `expiresAt` in milliseconds since the
 * epoch. Grants past `expiresAt`, and values that can't be read, count as no grant.
 */
export type GrantReader = (login: string, now?: number) => Promise<string[]>;

export const grantsKey = (login: string): string => `tmg:grants:${login}`;

export function toGrantedTenants(values: Record<string, string> | null, now: number): string[] {
  return Object.entries(values ?? {})
    .filter(([, value]) => {
      try {
        const { expiresAt } = JSON.parse(value);
        return typeof expiresAt === 'number' && expiresAt > now;
      } catch {
        return false;
      }
    })
    .map(([tenantId]) => tenantId);
}

export function createRedisGrantReader(redisClient: RedisClient): GrantReader {
  return (login, now = Date.now()) =>
    new Promise((resolve, reject) =>
      redisClient.hgetall(grantsKey(login), (err, values) =>
        err ? reject(err) : resolve(toGrantedTenants(values, now)),
      ),
    );
}
