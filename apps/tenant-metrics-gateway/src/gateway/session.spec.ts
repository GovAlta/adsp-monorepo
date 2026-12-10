import { createHmac } from 'crypto';
import * as express from 'express';
import { RedisClient } from 'redis';
import * as request from 'supertest';
import { createKey, createSessionMiddleware, createSessionStore, decrypt, encrypt, parseSession } from './session';
// The session's fields.
import './types';

describe('session encryption', () => {
  const key = createKey('store-secret-for-testing', 'salt-for-testing-only');
  const data = { user: { login: 'core:abc' }, tokens: { accessToken: 'access', expiresAt: 1 } };

  it('decrypts what it encrypted', () => {
    expect(decrypt(key, encrypt(key, data))).toEqual(data);
  });

  it('uses a new IV each time', () => {
    expect(encrypt(key, data)).not.toBe(encrypt(key, data));
  });

  it('refuses a changed value', () => {
    const [iv, tag, encrypted] = encrypt(key, data).split('.');
    const changed = Buffer.from(encrypted, 'base64url');
    changed[0] ^= 1;

    expect(() => decrypt(key, [iv, tag, changed.toString('base64url')].join('.'))).toThrow();
  });

  it('refuses a value encrypted with another key', () => {
    const otherKey = createKey('other-secret-for-testing', 'salt-for-testing-only');

    expect(() => decrypt(otherKey, encrypt(key, data))).toThrow();
  });
});

describe('session store', () => {
  const key = createKey('store-secret-for-testing', 'salt-for-testing-only');
  const data = { cookie: { originalMaxAge: 60000 }, user: { sub: 'abc', login: 'core:abc', name: 'Tester' } };

  it('reads a session it can decrypt', () => {
    expect(parseSession(key, encrypt(key, data))).toEqual(data);
  });

  it('treats a session it cannot decrypt as no session', () => {
    const oldKey = createKey('old-store-secret-for-testing', 'salt-for-testing-only');

    expect(parseSession(key, encrypt(oldKey, data))).toBeNull();
    expect(parseSession(key, 'not.a.session')).toBeNull();
  });

  it('starts a new session instead of failing after the store secret changed', async () => {
    const oldKey = createKey('old-store-secret-for-testing', 'salt-for-testing-only');
    // Every stored session was written with the old secret.
    const redisClient = {
      get: jest.fn((_key: string, done: (err: Error | null, data?: string) => void) => done(null, encrypt(oldKey, data))),
    } as unknown as RedisClient;
    const app = express();
    app.use(
      createSessionMiddleware({
        store: createSessionStore({
          redisClient,
          storeSecret: 'store-secret-for-testing',
          secretSalt: 'salt-for-testing-only',
        }),
        sessionSecret: 'session-secret-for-testing',
        idleSeconds: 60,
      }),
    );
    app.get('/whoami', (req, res) => res.json({ user: req.session.user ?? null }));
    // Signed like express-session's cookie, so the session is looked up in the store.
    const signature = createHmac('sha256', 'session-secret-for-testing').update('old-session').digest('base64');
    const cookie = `adsp_tmg_session=${encodeURIComponent(`s:old-session.${signature.replace(/=+$/, '')}`)}`;

    const res = await request(app).get('/whoami').set('Cookie', cookie).expect(200);

    expect(res.body).toEqual({ user: null });
    expect(redisClient.get).toHaveBeenCalledWith('tmg:sess:old-session', expect.any(Function));
  });
});
