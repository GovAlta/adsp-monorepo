import { readFileSync } from 'fs';
import { SignInStoreConfig } from '../config';
import { createRedisSignInClient, createRedisSignInStore } from './redisStore';
import { createMemorySignInStore, SignInStore } from './store';

export interface ConfiguredSignInStore {
  store: SignInStore;
  /** Starts connecting, if the store needs a connection. Returns at once; see createRedisSignInClient. */
  connect(): void;
  close(): Promise<void>;
  /** The PEM actually loaded, so a caller can confirm the store is verifying the server it was told to. */
  caCertificate?: string;
}

/** Builds the store the configuration asks for. The one place that decides where sign-in state lives. */
export function createSignInStore(config: SignInStoreConfig): ConfiguredSignInStore {
  if (config.kind === 'memory') {
    return { store: createMemorySignInStore(), connect: () => undefined, close: async () => undefined };
  }

  // Read before connecting: a missing CA must stop startup rather than quietly leave the connection unverified.
  const caCertificate = config.caCertificateFile ? readCaCertificate(config.caCertificateFile) : undefined;
  const connection = createRedisSignInClient({ url: config.url, password: config.password, caCertificate });

  return {
    store: createRedisSignInStore({ client: connection.client, keyPrefix: config.keyPrefix }),
    connect: connection.connect,
    close: connection.close,
    caCertificate,
  };
}

function readCaCertificate(path: string): string {
  try {
    return readFileSync(path, 'utf8');
  } catch {
    throw new Error(`REDIS_CA_FILE could not be read: ${path}`);
  }
}
