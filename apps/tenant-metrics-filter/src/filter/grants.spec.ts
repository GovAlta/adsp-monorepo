import { RedisClient } from 'redis';
import { createRedisGrantReader, toGrantedTenants } from './grants';

describe('grants', () => {
  const grant = (expiresAt: unknown) => JSON.stringify({ name: 'Tenant', realm: 'realm', checkedAt: 1, expiresAt });

  it('returns the tenants whose grants have not expired', () => {
    expect(toGrantedTenants({ a1: grant(2000), b2: grant(1000), c3: grant(5000) }, 1000)).toEqual(['a1', 'c3']);
  });

  it('counts unreadable grants and no grants as no access', () => {
    expect(toGrantedTenants({ a1: 'not json', b2: grant('soon') }, 1000)).toEqual([]);
    expect(toGrantedTenants(null, 1000)).toEqual([]);
  });

  it("reads the user's hash that the gateway writes", async () => {
    const hgetall = jest.fn((_key, done) => done(null, { a1: grant(Date.now() + 60000) }));
    const read = createRedisGrantReader({ hgetall } as unknown as RedisClient);

    expect(await read('core:abc')).toEqual(['a1']);
    expect(hgetall).toHaveBeenCalledWith('tmg:grants:core:abc', expect.any(Function));
  });

  it('fails when Redis does', async () => {
    const read = createRedisGrantReader({
      hgetall: (_key, done) => done(new Error('connection lost')),
    } as unknown as RedisClient);

    await expect(read('core:abc')).rejects.toThrow('connection lost');
  });
});
