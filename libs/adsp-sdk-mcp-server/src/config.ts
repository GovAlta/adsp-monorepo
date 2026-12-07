import { runtimeEnv } from './env';

export interface McpServerConfig {
  maxInFlight: number;
  inFlightWaitMs: number;
  /** 0 disables the rate limit. */
  rateLimitPerMinute: number;
  liveToolMaxConcurrent: number;
  /** Passed to Express `trust proxy`. */
  trustedProxy: boolean | number | string;
  corsOrigins: '*' | string[];
  shutdownDelayMs: number;
  shutdownTimeoutMs: number;
}

/** HTTP mode, where every request signs in. */
export interface HostedMcpServerConfig extends McpServerConfig {
  auth: HostedAuthConfig;
  signInStore: SignInStoreConfig;
  /** Local development only: POST /mcp skips sign-in and every request runs as one fixed caller. */
  offlineMode?: boolean;
}

/** Where sign-in state lives. Redis is what lets the server run more than one replica. */
export type SignInStoreConfig =
  | { kind: 'memory' }
  | {
      kind: 'redis';
      url: string;
      password?: string;
      /** Path to the PEM for the in-cluster service CA; read where the client is built, not here. */
      caCertificateFile?: string;
      keyPrefix: string;
    };

export interface HostedAuthConfig {
  /** This server's external origin, used in sign-in metadata and redirects; never taken from request headers. */
  publicUrl: string;
  accessServiceUrl: string;
  directoryServiceUrl: string;
  /** The realm callers sign in to on /mcp. */
  coreRealm: string;
  /** The only client whose tokens /mcp accepts: the developer's MCP client. */
  mcpClientId: string;
  /** The client this server signs the caller in with, to call tenant-service as them. */
  serverClientId: string;
  /** The client this server signs the caller in to a tenant realm with. */
  tenantClientId: string;
  /** The ADSP environment this server creates tenants in, as the tenant confirmation page names it. */
  environmentName: string;
}

/** New realms are UUIDs; older ones are simple names. Anything else never reaches a URL. */
export const REALM_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;

function readInteger(env: NodeJS.ProcessEnv, name: string, defaultValue: number, minimum: number): number {
  const raw = env[name]?.trim();
  if (!raw) {
    return defaultValue;
  }
  if (!/^\d+$/.test(raw) || Number(raw) < minimum) {
    throw new Error(`${name} must be an integer of at least ${minimum}, but is "${raw}".`);
  }
  return Number(raw);
}

function readTrustedProxy(env: NodeJS.ProcessEnv): McpServerConfig['trustedProxy'] {
  const raw = env['TRUSTED_PROXY']?.trim();
  if (!raw) {
    return 'uniquelocal';
  }
  if (raw === 'true' || raw === 'false') {
    return raw === 'true';
  }
  return /^\d+$/.test(raw) ? Number(raw) : raw;
}

function readCorsOrigins(env: NodeJS.ProcessEnv): McpServerConfig['corsOrigins'] {
  const origins = (env['CORS_ORIGIN'] ?? '')
    .split(',')
    .map((origin) => origin.trim().replace(/\/+$/, ''))
    .filter(Boolean);
  if (!origins.includes('*')) {
    return origins;
  }
  if (origins.length > 1) {
    throw new Error('CORS_ORIGIN must be either * or a list of origins, not both.');
  }
  return '*';
}

const AUTH_SETTINGS = {
  publicUrl: 'MCP_PUBLIC_URL',
  accessServiceUrl: 'ADSP_ACCESS_SERVICE_URL',
  directoryServiceUrl: 'ADSP_DIRECTORY_SERVICE_URL',
} as const;

const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost']);

function readUrl(name: string, raw: string): string {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error(`${name} must be an absolute URL, but is "${raw}".`);
  }
  const allowed = url.protocol === 'https:' || (url.protocol === 'http:' && LOOPBACK_HOSTS.has(url.hostname));
  if (!allowed) {
    throw new Error(`${name} must use https (plain http only on 127.0.0.1 or localhost), but is "${raw}".`);
  }
  return raw.replace(/\/+$/, '');
}

function readCoreRealm(env: NodeJS.ProcessEnv): string {
  const realm = env['ADSP_CORE_REALM']?.trim() || 'core';
  if (!REALM_PATTERN.test(realm)) {
    throw new Error(`ADSP_CORE_REALM must be letters, digits, - and _ (up to 64), but is "${realm}".`);
  }
  return realm;
}

const REDIS_SETTINGS = { url: 'REDIS_URL' } as const;

/** Like readUrl, but for Redis: rediss is TLS, so plain redis is only allowed where nothing leaves the host. */
function readRedisUrl(raw: string): string {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error(`REDIS_URL must be an absolute URL, but is "${raw}".`);
  }
  const allowed = url.protocol === 'rediss:' || (url.protocol === 'redis:' && LOOPBACK_HOSTS.has(url.hostname));
  if (!allowed) {
    throw new Error(`REDIS_URL must use rediss (plain redis only on 127.0.0.1 or localhost), but is "${raw}".`);
  }
  return raw;
}

function readSignInStore(env: NodeJS.ProcessEnv): SignInStoreConfig {
  const kind = env['SIGNIN_STORE']?.trim() || 'memory';
  if (kind === 'memory') {
    return { kind: 'memory' };
  }
  if (kind !== 'redis') {
    throw new Error(`SIGNIN_STORE must be memory or redis, but is "${kind}".`);
  }
  const missing = Object.values(REDIS_SETTINGS).filter((name) => !env[name]?.trim());
  if (missing.length > 0) {
    throw new Error(
      `The redis sign-in store needs ${Object.values(REDIS_SETTINGS).join(', ')}; missing ${missing.join(', ')}.`,
    );
  }
  return {
    kind: 'redis',
    url: readRedisUrl((env[REDIS_SETTINGS.url] as string).trim()),
    ...(env['REDIS_PASSWORD']?.trim() ? { password: env['REDIS_PASSWORD'].trim() } : {}),
    ...(env['REDIS_CA_FILE']?.trim() ? { caCertificateFile: env['REDIS_CA_FILE'].trim() } : {}),
    keyPrefix: env['REDIS_KEY_PREFIX']?.trim() || 'mcp:signin:',
  };
}

function readHostedAuth(env: NodeJS.ProcessEnv): HostedAuthConfig {
  const entries = Object.entries(AUTH_SETTINGS).map(([key, name]) => [key, name, env[name]?.trim()] as const);
  const missing = entries.filter(([, , value]) => !value).map(([, name]) => name);
  if (missing.length > 0) {
    throw new Error(
      `HTTP mode needs all of ${Object.values(AUTH_SETTINGS).join(', ')}; missing ${missing.join(', ')}.`,
    );
  }
  const urls = Object.fromEntries(entries.map(([key, name, value]) => [key, readUrl(name, value as string)]));
  return {
    ...(urls as Pick<HostedAuthConfig, keyof typeof AUTH_SETTINGS>),
    coreRealm: readCoreRealm(env) || 'core',
    mcpClientId: env['MCP_CLIENT_ID']?.trim() || 'urn:ads:platform:adsp-mcp',
    serverClientId: env['MCP_SERVER_CLIENT_ID']?.trim() || 'urn:ads:platform:adsp-mcp-server',
    tenantClientId: env['MCP_TENANT_CLIENT_ID']?.trim() || 'urn:ads:platform:adsp-mcp',
    // The directory's host tells environments apart even when no name is set.
    environmentName: env['ADSP_ENVIRONMENT_NAME']?.trim() || new URL(urls['directoryServiceUrl']).hostname,
  };
}

export function readConfig(env: NodeJS.ProcessEnv = runtimeEnv()): McpServerConfig {
  const shutdownDelayMs = readInteger(env, 'MCP_SHUTDOWN_DELAY_MS', 5000, 0);
  const shutdownTimeoutMs = readInteger(env, 'MCP_SHUTDOWN_TIMEOUT_MS', 30000, 1);
  if (shutdownDelayMs >= shutdownTimeoutMs) {
    throw new Error(
      `MCP_SHUTDOWN_DELAY_MS (${shutdownDelayMs}) must be shorter than MCP_SHUTDOWN_TIMEOUT_MS (${shutdownTimeoutMs}).`,
    );
  }

  return {
    maxInFlight: readInteger(env, 'MCP_MAX_IN_FLIGHT', 64, 1),
    inFlightWaitMs: readInteger(env, 'MCP_IN_FLIGHT_WAIT_MS', 1000, 0),
    rateLimitPerMinute: readInteger(env, 'MCP_RATE_LIMIT_PER_MINUTE', 1200, 0),
    liveToolMaxConcurrent: readInteger(env, 'MCP_LIVE_TOOL_MAX_CONCURRENT', 8, 1),
    trustedProxy: readTrustedProxy(env),
    corsOrigins: readCorsOrigins(env),
    shutdownDelayMs,
    shutdownTimeoutMs,
  };
}

function readOfflineMode(env: NodeJS.ProcessEnv, publicUrl: string): boolean {
  const raw = env['MCP_OFFLINE_MODE']?.trim();
  if (!raw || raw === 'false') {
    return false;
  }
  if (raw !== 'true') {
    throw new Error(`MCP_OFFLINE_MODE must be true or false, but is "${raw}".`);
  }
  if (!LOOPBACK_HOSTS.has(new URL(publicUrl).hostname)) {
    throw new Error(`MCP_OFFLINE_MODE is only allowed when MCP_PUBLIC_URL is on 127.0.0.1 or localhost.`);
  }
  return true;
}

/** HTTP mode only: stdio users may set ADSP_ACCESS_SERVICE_URL or ADSP_DIRECTORY_SERVICE_URL as adsp-cli overrides. */
export function readHostedConfig(env: NodeJS.ProcessEnv = runtimeEnv()): HostedMcpServerConfig {
  const auth = readHostedAuth(env);
  return {
    ...readConfig(env),
    auth,
    signInStore: readSignInStore(env),
    offlineMode: readOfflineMode(env, auth.publicUrl),
  };
}
