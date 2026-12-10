import * as createRedisSession from 'connect-redis';
import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from 'crypto';
import { RequestHandler } from 'express';
import * as session from 'express-session';
import { RedisClient } from 'redis';

export const SESSION_COOKIE = 'adsp_tmg_session';

export function createKey(secret: string, salt: string): Buffer {
  return scryptSync(secret, salt, 32);
}

// AES-256-GCM, so a changed value fails to decrypt instead of producing other data.
export function encrypt(key: Buffer, data: unknown): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(JSON.stringify(data), 'utf8'), cipher.final()]);
  return [iv, cipher.getAuthTag(), encrypted].map((part) => part.toString('base64url')).join('.');
}

export function decrypt<T = unknown>(key: Buffer, text: string): T {
  const [iv, tag, encrypted] = text.split('.').map((part) => Buffer.from(part, 'base64url'));
  const decipher = createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(tag);
  return JSON.parse(Buffer.concat([decipher.update(encrypted), decipher.final()]).toString('utf8'));
}

interface SessionStoreProps {
  redisClient: RedisClient;
  storeSecret: string;
  secretSalt: string;
}

// A stored session that doesn't decrypt, e.g. after STORE_SECRET or SECRET_SALT changed, counts as no session, so the
// user signs in again instead of every request failing until the cookie expires.
export function parseSession(key: Buffer, text: string): unknown {
  try {
    return decrypt(key, text);
  } catch {
    return null;
  }
}

// Sessions hold the users' core realm tokens, so they are encrypted in Redis.
export function createSessionStore({ redisClient, storeSecret, secretSalt }: SessionStoreProps): session.Store {
  const RedisStore = createRedisSession(session);
  const key = createKey(storeSecret, secretSalt);
  return new RedisStore({
    client: redisClient,
    prefix: 'tmg:sess:',
    serializer: { stringify: (data: unknown) => encrypt(key, data), parse: (text: string) => parseSession(key, text) },
  });
}

interface SessionMiddlewareProps {
  store: session.Store;
  sessionSecret: string;
  idleSeconds: number;
}

export function createSessionMiddleware({ store, sessionSecret, idleSeconds }: SessionMiddlewareProps): RequestHandler {
  return session({
    name: SESSION_COOKIE,
    secret: sessionSecret,
    store,
    // Each request moves the idle expiry of the cookie and the stored session.
    rolling: true,
    resave: false,
    saveUninitialized: false,
    unset: 'destroy',
    // Lax so the cookie comes back on the redirect from Keycloak to the callback.
    cookie: { secure: 'auto', sameSite: 'lax', httpOnly: true, maxAge: idleSeconds * 1000 },
  });
}
