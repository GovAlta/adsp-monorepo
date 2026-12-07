import { randomBytes } from 'crypto';
import { createClient } from 'redis5';
import { SignInStore, StoreUnavailableError } from './store';

/**
 * The only Redis commands the sign-in store issues. Declared structurally so node-redis satisfies it without this
 * file depending on the client's types, and so a test can stand a working fake in its place.
 */
export interface RedisSignInClient {
  get(key: string): Promise<string | Buffer | null>;
  set(
    key: string,
    value: string,
    options: { expiration: { type: 'PX'; value: number }; condition?: 'NX' },
  ): Promise<string | Buffer | null>;
  eval(script: string, options: { keys: string[]; arguments: string[] }): Promise<unknown>;
  del(key: string): Promise<unknown>;
  getDel(key: string): Promise<string | Buffer | null>;
}

/** Verbatim from Redis's "Distributed Locks" page; DEL alone would delete a lock another holder now owns. */
const RELEASE_LOCK = `if redis.call("get",KEYS[1]) == ARGV[1] then
    return redis.call("del",KEYS[1])
else
    return 0
end`;

export interface RedisSignInStoreOptions {
  client: RedisSignInClient;
  /** Scopes every key, so the instance can be shared and an ACL can be written against one pattern. */
  keyPrefix?: string;
}

/** Sign-in state in Redis, so every replica reads and writes the same pending sign-ins and tokens. */
export function createRedisSignInStore({ client, keyPrefix = '' }: RedisSignInStoreOptions): SignInStore {
  const scoped = (key: string) => `${keyPrefix}${key}`;
  // Replies are typed string | Buffer because the client's type mapping is configurable; both decode the same.
  const decode = <T>(raw: string | Buffer | null): T | undefined =>
    raw === null ? undefined : (JSON.parse(raw.toString()) as T);
  // The client's own error carries the command, so it is replaced rather than wrapped: a stored value must not
  // reach a log through a cause chain.
  const reachable = async <T>(command: () => Promise<T>): Promise<T> => {
    try {
      return await command();
    } catch {
      throw new StoreUnavailableError();
    }
  };

  return {
    async get<T>(key: string): Promise<T | undefined> {
      return decode<T>(await reachable(() => client.get(scoped(key))));
    },
    async set(key, value, ttlMs) {
      const body = JSON.stringify(value);
      await reachable(() => client.set(scoped(key), body, { expiration: { type: 'PX', value: ttlMs } }));
    },
    async delete(key) {
      await reachable(() => client.del(scoped(key)));
    },
    async take<T>(key: string): Promise<T | undefined> {
      // GETDEL rather than GET then DEL, so two replicas racing on one state cannot both consume it.
      return decode<T>(await reachable(() => client.getDel(scoped(key))));
    },
    async acquire(key, ttlMs) {
      // The single-instance lock Redis documents: SET NX PX, released by comparing the token first.
      const token = randomBytes(16).toString('base64url');
      const won = await reachable(() =>
        client.set(scoped(key), token, { expiration: { type: 'PX', value: ttlMs }, condition: 'NX' }),
      );
      if (won === null) {
        return undefined;
      }
      return {
        release: async () => {
          // Compare-and-delete, so a lock already expired and retaken by someone else is not deleted from under them.
          await reachable(() => client.eval(RELEASE_LOCK, { keys: [scoped(key)], arguments: [token] }));
        },
      };
    },
  };
}

export interface RedisSignInClientOptions {
  url: string;
  password?: string;
  /** PEM for the in-cluster service CA, so the serving certificate verifies. */
  caCertificate?: string;
  commandTimeoutMs?: number;
  connectTimeoutMs?: number;
  maxReconnectDelayMs?: number;
  log?: (message: string) => void;
}

export interface RedisSignInConnection {
  client: RedisSignInClient;
  /**
   * Starts connecting and returns at once. Deliberately not awaitable: awaiting a connection to a Redis that is
   * down would hold up startup indefinitely, and the knowledge tools must keep serving without the store.
   */
  connect(): void;
  close(): Promise<void>;
}

/**
 * A client that fails fast and recovers on its own. While the socket is down every command rejects immediately
 * rather than queueing, so a tool reports the outage and returns; reconnection keeps retrying with a capped
 * backoff, so Redis restarting or being redeployed heals without restarting this server.
 */
export function createRedisSignInClient({
  url,
  password,
  caCertificate,
  commandTimeoutMs = 2_000,
  connectTimeoutMs = 5_000,
  maxReconnectDelayMs = 3_000,
  log = (message) => console.error(`[adsp-sdk-mcp-server] ${message}`),
}: RedisSignInClientOptions): RedisSignInConnection {
  const client = createClient({
    url,
    password,
    disableOfflineQueue: true,
    commandOptions: { timeout: commandTimeoutMs },
    socket: {
      connectTimeout: connectTimeoutMs,
      reconnectStrategy: (retries) => Math.min(100 * 2 ** retries, maxReconnectDelayMs),
      ...(caCertificate ? { ca: [caCertificate] } : {}),
    },
  });
  // Without a listener the client's own connection errors would be unhandled and take the process down.
  // Reported once per outage rather than once per retry, which would fill the log while Redis is down. The text is
  // fixed: the client's own message can name a command, and a command argument can be a token.
  let reportedDown = false;
  client.on('error', () => {
    if (!reportedDown) {
      reportedDown = true;
      log('The sign-in store is unreachable; tools needing a sign-in will ask callers to retry.');
    }
  });
  client.on('ready', () => {
    if (reportedDown) {
      reportedDown = false;
      log('The sign-in store is reachable again.');
    }
  });

  return {
    client,
    connect: () => {
      void client.connect().catch(() => undefined);
    },
    close: async () => {
      try {
        await client.destroy();
      } catch {
        // Already closed, or never connected.
      }
    },
  };
}
