#!/usr/bin/env node
// Runs the ADSP Unified Workspace locally against adsp-dev: Token Handler, the AUW service and the AUW app, signed in
// with your own GoA account and showing your dev tenants. The local Token Handler has its own Redis, signs in to the core
// realm with the one client all developers share, registers itself in each tenant, and doesn't publish its clients to
// dev's shared configuration, so nothing here changes dev's behaviour.
//
// Needs Node, Docker or Podman, and `oc login` to adsp-dev. Run with --help for usage.

/* global fetch */
import { Buffer } from 'node:buffer';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { createCipheriv, randomBytes, scryptSync } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { createInterface } from 'node:readline';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath, pathToFileURL, URLSearchParams } from 'node:url';

import { realmsFromClients } from '../keycloak/setup-realm-scopes.mjs';

const NAMESPACE = 'adsp-dev';
const KEYCLOAK_URL = 'https://access.adsp-dev.gov.ab.ca';
const DIRECTORY_URL = 'https://directory-service.adsp-dev.gov.ab.ca';
const TENANT_SERVICE_URL = 'https://tenant-service.adsp-dev.gov.ab.ca';

export const APP_URL = 'http://localhost:4200';
export const TOKEN_HANDLER_PORT = 3600;
export const SERVICE_PORT = 3000;
const TOKEN_HANDLER_URL = `http://localhost:${TOKEN_HANDLER_PORT}`;
const MULTI_TENANT_PATH = '/token-handler/v1/multi-tenant';
const CLIENT_ID = 'unified-workspace';

export const REDIS_CONTAINER = 'auw-local-redis';
const REDIS_VOLUME = 'auw-local-redis-data';
const REDIS_PORT = 6391;

// Holds the core-realm client every developer's local Token Handler shares. A platform admin creates it once in the
// admin console, with the tenant-service audience mapper that self-registered clients can't have.
export const LOCAL_DEV_SECRET = 'token-handler-local-dev';
const CORE_CLIENT_ID_KEY = 'CORE_CLIENT_ID';
const CORE_CLIENT_SECRET_KEY = 'CORE_CLIENT_SECRET';
const REGISTRAR_CLIENT_ID = 'tenant-unified-workspace-registrar';
const REGISTRAR_SCOPE_PREFIX = 'unified-workspace-registrar-';
const SCOPE_ADMIN_CLIENT_ID = 'tenant-client-secret-rotation-scope-admin';
const EXCLUDED_REALMS = ['master', 'core'];

const SETTINGS_FILE = join(homedir(), '.adsp', 'auw-local.json');
const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

const USAGE = `
Runs Token Handler, the AUW service and the AUW app locally against ${NAMESPACE}. Open ${APP_URL} when it says so;
Ctrl+C stops everything.

Usage:
  npm run auw:local                        start, registering the local client in tenants where it's missing
  npm run auw:local -- --stop              stop the local Redis container (registrations are kept)
  npm run auw:local -- --set-core-client   platform admins: store the shared core-realm client's ID and secret
  npm run auw:local -- --help

Needs Node, Docker or Podman, and oc logged in to ${NAMESPACE}.
`;

const log = (message) => console.log(`[auw-local] ${message}`);
const exe = (name) => (process.platform === 'win32' ? `${name}.exe` : name);

export function parseArgs(argv) {
  const known = ['--stop', '--set-core-client', '--help'];
  const unknown = argv.filter((arg) => !known.includes(arg));
  if (unknown.length) {
    throw new Error(`Unknown option ${unknown[0]}.${USAGE}`);
  }
  return {
    stop: argv.includes('--stop'),
    setCoreClient: argv.includes('--set-core-client'),
    help: argv.includes('--help'),
  };
}

function oc(args, input) {
  return execFileSync(exe('oc'), args, { encoding: 'utf8', input, stdio: ['pipe', 'pipe', 'pipe'] }).trim();
}

function readSecret(secret, key, { optional = false } = {}) {
  let value = '';
  try {
    value = oc(['get', 'secret', secret, '-n', NAMESPACE, '-o', `jsonpath={.data.${key}}`]);
  } catch (err) {
    if (!optional) throw new Error(`Couldn't read ${key} from secret ${secret} in ${NAMESPACE}: ${err.stderr || err}`);
  }
  if (!value && !optional) throw new Error(`Secret ${secret} in ${NAMESPACE} has no ${key}.`);
  return value ? Buffer.from(value, 'base64').toString('utf8') : '';
}

function checkOcLogin() {
  try {
    oc(['get', 'secret', 'token-handler', '-n', NAMESPACE, '-o', 'name']);
  } catch {
    throw new Error(`oc can't read secrets in ${NAMESPACE}. Run oc login (and check you have access to ${NAMESPACE}).`);
  }
}

function containerRuntime() {
  for (const name of ['docker', 'podman']) {
    if (spawnSync(exe(name), ['--version'], { stdio: 'ignore' }).status === 0) return exe(name);
  }
  throw new Error('Docker or Podman is needed for the local Redis.');
}

// Local-only secrets that protect the local Redis. They're kept, so stored registrations stay readable.
function localSecrets() {
  if (existsSync(SETTINGS_FILE)) return JSON.parse(readFileSync(SETTINGS_FILE, 'utf8'));
  const secrets = Object.fromEntries(
    ['STORE_SECRET', 'SESSION_SECRET', 'SECRET_SALT'].map((name) => [name, randomBytes(32).toString('hex')]),
  );
  mkdirSync(dirname(SETTINGS_FILE), { recursive: true });
  writeFileSync(SETTINGS_FILE, JSON.stringify(secrets, null, 2), { mode: 0o600 });
  return secrets;
}

function readDevSecrets() {
  return {
    tokenHandlerSecret: readSecret('token-handler', 'CLIENT_SECRET'),
    serviceClientId: readSecret('unified-workspace-service', 'KEYCLOAK_SERVICE_CLIENT_ID'),
    serviceSecret: readSecret('unified-workspace-service', 'KEYCLOAK_SERVICE_CLIENT_SECRET'),
    // tenant-service's service account holds token-handler-admin, which Token Handler's registration endpoints need.
    adminClientId: readSecret('tenant-management-api', 'CLIENT_ID'),
    adminSecret: readSecret('tenant-management-api', 'CLIENT_SECRET'),
    registrarSecret: readSecret('tenant-management-api', 'TENANT_UNIFIED_WORKSPACE_REGISTRAR_CLIENT_SECRET'),
    scopeAdminSecret: readSecret('tenant-management-api', 'CLIENT_SECRET_ROTATION_SCOPE_ADMIN_CLIENT_SECRET'),
    coreClientId: readSecret(LOCAL_DEV_SECRET, CORE_CLIENT_ID_KEY, { optional: true }),
    coreClientSecret: readSecret(LOCAL_DEV_SECRET, CORE_CLIENT_SECRET_KEY, { optional: true }),
  };
}

export function tokenHandlerEnv(local, dev) {
  return {
    PORT: `${TOKEN_HANDLER_PORT}`,
    LOG_LEVEL: 'info',
    KEYCLOAK_ROOT_URL: KEYCLOAK_URL,
    DIRECTORY_URL,
    CLIENT_SECRET: dev.tokenHandlerSecret,
    ...local,
    REDIS_HOST: 'localhost',
    REDIS_PORT: `${REDIS_PORT}`,
    REDIS_PASSWORD: '',
    UNIFIED_WORKSPACE_APP_URL: APP_URL,
    PUBLISH_PLATFORM_CLIENTS: 'false',
    // The core target sends /api to this machine's AUW service instead of dev's.
    DIR_PLATFORM_UNIFIED_WORKSPACE_SERVICE: `http://localhost:${SERVICE_PORT}`,
  };
}

export function serviceEnv(dev) {
  return {
    PORT: `${SERVICE_PORT}`,
    LOG_LEVEL: 'info',
    DIRECTORY_URL,
    KEYCLOAK_ISSUER: `${KEYCLOAK_URL}/auth/realms/core`,
    KEYCLOAK_ROOT_URL: KEYCLOAK_URL,
    // Registering would replace dev's shared audit action catalog with this branch's.
    REGISTER_AUDIT_ACTIONS: 'false',
    KEYCLOAK_SERVICE_CLIENT_ID: dev.serviceClientId,
    KEYCLOAK_SERVICE_CLIENT_SECRET: dev.serviceSecret,
    ENVIRONMENT_NAME: NAMESPACE,
  };
}

function ensureRedis(runtime) {
  const state = spawnSync(runtime, ['inspect', '-f', '{{.State.Running}}', REDIS_CONTAINER], { encoding: 'utf8' });
  if (state.status !== 0) {
    log(`Starting Redis container ${REDIS_CONTAINER} on port ${REDIS_PORT}...`);
    execFileSync(runtime, [
      'run',
      '-d',
      '--name',
      REDIS_CONTAINER,
      '-p',
      `${REDIS_PORT}:6379`,
      '-v',
      `${REDIS_VOLUME}:/data`,
      'redis:7-alpine',
      'redis-server',
      '--appendonly',
      'yes',
    ]);
  } else if (state.stdout.trim() !== 'true') {
    log(`Starting existing Redis container ${REDIS_CONTAINER}...`);
    execFileSync(runtime, ['start', REDIS_CONTAINER]);
  }
}

const redisCli = (runtime, ...args) =>
  execFileSync(runtime, ['exec', REDIS_CONTAINER, 'redis-cli', ...args], { encoding: 'utf8' }).trim();

async function waitForRedis(runtime) {
  for (let attempt = 0; attempt < 30; attempt++) {
    try {
      if (redisCli(runtime, 'PING') === 'PONG') return;
    } catch {
      // Not accepting connections yet.
    }
    await sleep(1000);
  }
  throw new Error(`Redis container ${REDIS_CONTAINER} didn't start.`);
}

// The same format as serializeAndEncrypt in apps/token-handler/src/util.ts, so the local Token Handler can read it.
export function encryptForTokenHandler(data, storeSecret, secretSalt) {
  const key = scryptSync(storeSecret, secretSalt, 32);
  const iv = randomBytes(16);
  const cipher = createCipheriv('aes-256-cbc', key, iv);
  const encrypted = Buffer.concat([cipher.update(JSON.stringify(data), 'utf-8'), cipher.final()]);
  return `${iv.toString('hex')}:${encrypted.toString('hex')}`;
}

// Written on every run, before Token Handler starts, so a replaced shared client reaches everyone. There's no
// registration URL or token, so a local Token Handler can't change or delete the shared client.
function installCoreClient(runtime, local, dev) {
  if (!dev.coreClientId || !dev.coreClientSecret) {
    throw new Error(
      `No shared core client in secret ${LOCAL_DEV_SECRET}. ` +
        'Ask a platform admin to set one up and run npm run auw:local -- --set-core-client.',
    );
  }
  const credentials = {
    realm: 'core',
    clientId: dev.coreClientId,
    clientSecret: dev.coreClientSecret,
    registrationUrl: '',
    registrationToken: '',
  };
  redisCli(
    runtime,
    'SET',
    `reg:core-realm:${CLIENT_ID}`,
    encryptForTokenHandler(credentials, local.STORE_SECRET, local.SECRET_SALT),
  );
}

async function clientCredentials(realm, clientId, clientSecret, scope) {
  const response = await fetch(`${KEYCLOAK_URL}/auth/realms/${realm}/protocol/openid-connect/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'client_credentials',
      client_id: clientId,
      client_secret: clientSecret,
      ...(scope ? { scope } : {}),
    }),
  });
  if (!response.ok) throw new Error(`Couldn't get a token for ${clientId} in ${realm}: HTTP ${response.status}`);
  return (await response.json()).access_token;
}

async function request(url, { token, method = 'GET', body } = {}) {
  const response = await fetch(url, {
    method,
    headers: { Authorization: `Bearer ${token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await response.text();
  if (!response.ok) {
    const error = new Error(`${method} ${url}: HTTP ${response.status} ${text.slice(0, 200)}`);
    error.status = response.status;
    throw error;
  }
  return text ? JSON.parse(text) : null;
}

async function tenantRealms(dev) {
  const token = await clientCredentials('master', SCOPE_ADMIN_CLIENT_ID, dev.scopeAdminSecret);
  const clients = [];
  for (let first = 0; ; first += 100) {
    const page = await request(`${KEYCLOAK_URL}/auth/admin/realms/master/clients?first=${first}&max=100`, { token });
    clients.push(...page);
    if (page.length < 100) break;
  }
  return realmsFromClients(clients).filter((realm) => !EXCLUDED_REALMS.includes(realm));
}

async function registerTenants(dev, adminToken) {
  const registrations = `${TOKEN_HANDLER_URL}${MULTI_TENANT_PATH}/clients/${CLIENT_ID}/registrations`;
  let registered = 0;
  const failed = [];
  for (const realm of await tenantRealms(dev)) {
    try {
      const { results } = await request(`${TENANT_SERVICE_URL}/api/tenant/v2/tenants?realm=${realm}`, {
        token: adminToken,
      });
      const tenant = results?.[0];
      if (!tenant || tenant.status !== 'active') continue;

      const tenantId = encodeURIComponent(tenant.id);
      if ((await request(`${registrations}?tenantId=${tenantId}`, { token: adminToken })).registered) continue;

      const registrar = await clientCredentials(
        'master',
        REGISTRAR_CLIENT_ID,
        dev.registrarSecret,
        `${REGISTRAR_SCOPE_PREFIX}${realm}`,
      );
      const { token: registrationToken } = await request(
        `${KEYCLOAK_URL}/auth/admin/realms/${realm}/clients-initial-access`,
        { token: registrar, method: 'POST', body: { count: 1, expiration: 300 } },
      );
      await request(`${registrations}?tenantId=${tenantId}`, {
        token: adminToken,
        method: 'POST',
        body: { registrationToken },
      });
      registered++;
    } catch (err) {
      failed.push(`${realm}: ${err.message}`);
    }
  }
  log(`Tenants: ${registered} newly registered${failed.length ? `, ${failed.length} failed` : ''}.`);
  failed.forEach((failure) => log(`  ${failure}`));
}

async function waitFor(url, what, timeoutMs = 5 * 60 * 1000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      if ((await fetch(url)).status < 500) return;
    } catch {
      // Not listening yet.
    }
    await sleep(2000);
  }
  throw new Error(`${what} didn't start within ${timeoutMs / 60000} minutes.`);
}

const children = [];
let stopping = false;

function stopAll(code) {
  if (stopping) return;
  stopping = true;
  for (const child of children) {
    if (process.platform === 'win32') {
      spawnSync('taskkill', ['/pid', `${child.pid}`, '/T', '/F'], { stdio: 'ignore' });
    } else {
      try {
        process.kill(-child.pid, 'SIGTERM');
      } catch {
        // Already stopped.
      }
    }
  }
  process.exit(code);
}

function start(name, command, env) {
  const child = spawn(command, {
    cwd: REPO_ROOT,
    env: { ...process.env, ...env },
    shell: true,
    detached: process.platform !== 'win32',
  });
  for (const stream of [child.stdout, child.stderr]) {
    createInterface({ input: stream }).on('line', (line) => console.log(`[${name}] ${line}`));
  }
  child.on('exit', (code) => {
    if (!stopping) {
      log(`${name} stopped (exit code ${code}); stopping everything.`);
      stopAll(1);
    }
  });
  children.push(child);
}

async function run() {
  checkOcLogin();
  const runtime = containerRuntime();
  const dev = readDevSecrets();
  const local = localSecrets();
  ensureRedis(runtime);
  await waitForRedis(runtime);
  installCoreClient(runtime, local, dev);

  log(`Starting Token Handler on ${TOKEN_HANDLER_URL}...`);
  start('token-handler', 'npx nx serve token-handler', tokenHandlerEnv(local, dev));
  await waitFor(`${TOKEN_HANDLER_URL}/health`, 'Token Handler');

  log('Starting the AUW service and app...');
  start('service', 'npx nx serve unified-workspace-service', serviceEnv(dev));
  start('app', 'npx nx serve unified-workspace-app', {});

  const adminToken = await clientCredentials('core', dev.adminClientId, dev.adminSecret);
  await registerTenants(dev, adminToken);

  await waitFor(APP_URL, 'The AUW app');
  log(`Ready: open ${APP_URL} and sign in with your GoA account. Ctrl+C stops everything.`);
}

function ask(question, { hidden = false } = {}) {
  return new Promise((resolve) => {
    const prompt = createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    prompt.question(question, (answer) => {
      prompt.close();
      if (hidden) console.log();
      resolve(answer.trim());
    });
    if (hidden) prompt._writeToOutput = () => undefined;
  });
}

// Token introspection authenticates the client itself: 200 for a valid ID and secret, 401 otherwise. Unlike a token
// request, it doesn't need a service account, so the shared client can be checked without signing anyone in.
export function checkClientCredentialsResponse(status) {
  if (status === 401) throw new Error("Keycloak doesn't accept that client ID and secret in the core realm.");
  if (status !== 200) throw new Error(`Keycloak couldn't check the client (HTTP ${status}).`);
}

async function setCoreClient() {
  checkOcLogin();
  console.log(
    `Enter the shared local development client from the ${NAMESPACE} core realm (see the AUW local development\n` +
      'runbook): its Client ID, then its secret from the Credentials tab. The secret is not shown.',
  );
  const clientId = await ask('Client ID: ');
  const clientSecret = await ask('Client secret: ', { hidden: true });
  if (!clientId || !clientSecret) throw new Error('Both the client ID and secret are needed.');

  const response = await fetch(`${KEYCLOAK_URL}/auth/realms/core/protocol/openid-connect/token/introspect`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: clientId, client_secret: clientSecret, token: 'credentials-check' }),
  });
  checkClientCredentialsResponse(response.status);

  const secret = {
    apiVersion: 'v1',
    kind: 'Secret',
    type: 'Opaque',
    metadata: { name: LOCAL_DEV_SECRET, namespace: NAMESPACE, labels: { app: 'auw-local-development' } },
    data: {
      [CORE_CLIENT_ID_KEY]: Buffer.from(clientId).toString('base64'),
      [CORE_CLIENT_SECRET_KEY]: Buffer.from(clientSecret).toString('base64'),
    },
  };
  oc(['apply', '-n', NAMESPACE, '-f', '-'], JSON.stringify(secret));
  log(`Stored client ${clientId} in secret ${LOCAL_DEV_SECRET} in ${NAMESPACE}. Developers get it on their next run.`);
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    console.log(USAGE);
  } else if (options.stop) {
    execFileSync(containerRuntime(), ['stop', REDIS_CONTAINER], { stdio: 'inherit' });
  } else if (options.setCoreClient) {
    await setCoreClient();
  } else {
    process.on('SIGINT', () => stopAll(0));
    await run();
  }
}

// Only run when executed directly, so the helpers can be imported.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err) => {
    console.error(`[auw-local] ${err.message}`);
    // Exiting straight after the hidden prompt closes trips a libuv assertion on Windows, so exit only to stop a stack.
    if (children.length) stopAll(1);
    else process.exitCode = 1;
  });
}
