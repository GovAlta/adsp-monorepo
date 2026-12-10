import { RedisClient } from 'redis';
import { createRedisGrantStore, Grant, grantsKey, toGrants } from './grants';
import { Membership } from './memberships';

// The commands the grant store uses, on an in-memory map, recording what was sent.
function fakeRedis() {
  const hashes = new Map<string, Record<string, string>>();
  const expiries = new Map<string, number>();
  const commands: unknown[][] = [];
  const apply = (command: unknown[]) => {
    commands.push(command);
    const [name, key, ...args] = command as [string, string, ...string[]];
    if (name === 'del') {
      hashes.delete(key);
      expiries.delete(key);
    } else if (name === 'hset') {
      const hash = hashes.get(key) ?? {};
      for (let i = 0; i < args.length; i += 2) {
        hash[args[i]] = args[i + 1];
      }
      hashes.set(key, hash);
    } else if (name === 'pexpire') {
      expiries.set(key, Number(args[0]));
    }
  };
  const client = {
    multi() {
      const queued: unknown[][] = [];
      const multi = {
        del: (key: string) => (queued.push(['del', key]), multi),
        hset: (key: string, ...args: string[]) => (queued.push(['hset', key, ...args]), multi),
        pexpire: (key: string, ms: number) => (queued.push(['pexpire', key, ms]), multi),
        exec: (done: (err: Error | null) => void) => {
          queued.forEach(apply);
          done(null);
        },
      };
      return multi;
    },
    hgetall: (key: string, done: (err: Error | null, value: Record<string, string> | null) => void) =>
      done(null, hashes.get(key) ?? null),
    del: (key: string, done: (err: Error | null) => void) => {
      apply(['del', key]);
      done(null);
    },
  };
  return { client: client as unknown as RedisClient, hashes, expiries, commands };
}

describe('grants', () => {
  const viewerRole = 'urn:ads:platform:tenant-metrics-gateway:tenant-metrics-viewer';
  const membership = (id: string, roles: string[]): Membership => ({
    id: `urn:ads:platform:tenant-service:v2:/tenants/${id}`,
    name: `Tenant ${id}`,
    realm: `realm-${id}`,
    roles,
  });

  describe('toGrants', () => {
    it('grants the tenants where the user has the viewer role, by bare tenant ID', () => {
      const grants = toGrants(
        [
          membership('a1', ['urn:ads:platform:tenant-service:tenant-admin', viewerRole]),
          membership('b2', ['urn:ads:platform:tenant-service:tenant-admin']),
          membership('c3', [viewerRole]),
        ],
        viewerRole,
        1000,
        600000,
      );

      expect(grants).toEqual([
        { tenantId: 'a1', name: 'Tenant a1', realm: 'realm-a1', checkedAt: 1000, expiresAt: 601000 },
        { tenantId: 'c3', name: 'Tenant c3', realm: 'realm-c3', checkedAt: 1000, expiresAt: 601000 },
      ]);
    });

    it('does not count tenant-admin alone, or the role of another client', () => {
      expect(
        toGrants(
          [
            membership('a1', ['urn:ads:platform:tenant-service:tenant-admin']),
            membership('b2', ['urn:ads:platform:other-service:tenant-metrics-viewer']),
          ],
          viewerRole,
          1000,
          600000,
        ),
      ).toEqual([]);
    });

    it('leaves out a tenant whose ID cannot be a metric label', () => {
      expect(toGrants([membership('a b', [viewerRole])], viewerRole, 1000, 600000)).toEqual([]);
    });
  });

  describe('createRedisGrantStore', () => {
    const grant = (tenantId: string, expiresAt: number): Grant => ({
      tenantId,
      name: `Tenant ${tenantId}`,
      realm: `realm-${tenantId}`,
      checkedAt: 1000,
      expiresAt,
    });

    it('replaces the user hash in one transaction, with the field per tenant the filter reads', async () => {
      const redis = fakeRedis();
      const store = createRedisGrantStore(redis.client);

      await store.save('core:abc', [grant('a1', 601000), grant('c3', 601000)], 600000);

      expect(redis.commands.map(([name]) => name)).toEqual(['del', 'hset', 'pexpire']);
      expect(grantsKey('core:abc')).toBe('tmg:grants:core:abc');
      expect(redis.hashes.get('tmg:grants:core:abc')).toEqual({
        a1: JSON.stringify({ name: 'Tenant a1', realm: 'realm-a1', checkedAt: 1000, expiresAt: 601000 }),
        c3: JSON.stringify({ name: 'Tenant c3', realm: 'realm-c3', checkedAt: 1000, expiresAt: 601000 }),
      });
      expect(redis.expiries.get('tmg:grants:core:abc')).toBe(600000);
    });

    it('removes every grant when the user has none left', async () => {
      const redis = fakeRedis();
      const store = createRedisGrantStore(redis.client);
      await store.save('core:abc', [grant('a1', 601000)], 600000);

      await store.save('core:abc', [], 600000);

      expect(redis.hashes.has('tmg:grants:core:abc')).toBe(false);
    });

    it('finds only grants that have not expired', async () => {
      const store = createRedisGrantStore(fakeRedis().client);
      await store.save('core:abc', [grant('a1', 5000), grant('c3', 601000)], 600000);

      expect(await store.find('core:abc', 6000)).toEqual([grant('c3', 601000)]);
      expect(await store.find('core:other', 6000)).toEqual([]);
    });

    it('removes the user hash', async () => {
      const redis = fakeRedis();
      const store = createRedisGrantStore(redis.client);
      await store.save('core:abc', [grant('a1', 601000)], 600000);

      await store.remove('core:abc');

      expect(redis.hashes.has('tmg:grants:core:abc')).toBe(false);
    });
  });
});
