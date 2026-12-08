#!/usr/bin/env node
// Adds a service client role that tenant-admin includes to every existing tenant realm (CS-6050).
//
// New realms get such roles from createRealm, either from a registered service or a built-in one such as the tenant
// metrics gateway. Registering a role later doesn't reach realms that already exist; this script does. For each tenant
// realm it:
//   - adds the service's bearer-only client where it is missing,
//   - adds the role to that client where it is missing,
//   - adds the role to the tenant-admin composite role where it isn't included yet.
// It never changes or removes existing clients or roles. A realm that already matches is left untouched, so the
// script is safe to re-run after a partial failure.
//
// The client definition is duplicated from createPlatformServiceConfig in
// apps/tenant-management-api/src/keycloak/configuration.ts.
//
// Run with --help for usage. Dry run unless --apply is passed.

/* global fetch */
import { pathToFileURL, URLSearchParams } from 'node:url';

const DEFAULT_EXCLUDED = ['master', 'core'];
export const TENANT_SERVICE_CLIENT_ID = 'urn:ads:platform:tenant-service';
export const TENANT_ADMIN_ROLE = 'tenant-admin';

const USAGE = `
Adds a service client role that tenant-admin includes to every existing tenant realm.

Usage:
  node tools/keycloak/backfill-tenant-admin-role.mjs --url <url> --client-id <id> \\
    --service <urn> --role <name> --description <text> [options]

Required arguments:
  --url <url>              Keycloak root URL, without /auth (e.g. https://access-uat.alberta.ca)
  --client-id <id>         master realm client used to call the admin API. Not needed with KEYCLOAK_ADMIN_TOKEN.
  --client-secret <secret> secret of that client. If omitted, KEYCLOAK_ADMIN_CLIENT_SECRET is used, which keeps the
                           secret out of shell history and the process list.
  --service <urn>          service client that holds the role, e.g. urn:ads:platform:tenant-metrics-gateway
  --role <name>            client role to add, e.g. tenant-metrics-viewer
  --description <text>     role description, the same as new realms get

Options:
  --realms <a,b>           only process these realms (default: every realm except master and core)
  --exclude <a,b>          extra realms to skip. master and core are always skipped.
  --apply                  make the changes. Without it the script is a dry run and modifies nothing.
  -h, --help               show this help

Behaviour:
  Best effort: a failure on one realm is reported and the next realm is still processed. Exits with status 1 if any
  realm failed. Realms without the '${TENANT_SERVICE_CLIENT_ID}' client and its '${TENANT_ADMIN_ROLE}' role aren't
  tenant realms; they are listed at the end and not changed.

Credentials:
  --client-id needs rights on every tenant realm: view-realm, view-clients, manage-clients. Do not use
  tenant-realm-admin, whose roles are trimmed. To bypass the router:
    oc port-forward svc/access-service 8080:8080 -n adsp-uat     (then --url http://localhost:8080)
  Instead of a client, KEYCLOAK_ADMIN_TOKEN can hold an admin API access token, such as your own account's. A tenant
  administrator's token from their tenant realm only works for that realm, so pass it with --realms <realm>.

Examples:
  # See what would change for the tenant metrics viewer role in one realm
  KEYCLOAK_ADMIN_CLIENT_SECRET=... node tools/keycloak/backfill-tenant-admin-role.mjs \\
    --url http://localhost:8080 --client-id my-admin-client \\
    --service urn:ads:platform:tenant-metrics-gateway --role tenant-metrics-viewer \\
    --description 'Tenant metrics viewer role that allows viewing usage charts of the tenant in tenant Grafana.' \\
    --realms my-tenant

  # Then apply to that realm
  ... --realms my-tenant --apply
`;

const VALUE_ARGS = {
  '--url': 'url',
  '--client-id': 'clientId',
  '--client-secret': 'clientSecret',
  '--service': 'service',
  '--role': 'role',
  '--description': 'description',
  '--realms': 'realms',
  '--exclude': 'exclude',
};
const REQUIRED = ['url', 'service', 'role', 'description'];
const CLIENT_REQUIRED = ['clientId', 'clientSecret'];
// The memberships endpoint only returns roles of urn:ads: clients.
const SERVICE_ID_PATTERN = /^urn:ads:[a-z0-9-]+:([a-z0-9-]+)$/;

export function parseArgs(argv, env = process.env) {
  const args = { apply: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') {
      args.help = true;
    } else if (arg === '--apply') {
      args.apply = true;
    } else if (VALUE_ARGS[arg]) {
      const value = argv[++i];
      if (!value || value.startsWith('--')) {
        throw new Error(`Argument ${arg} requires a value.`);
      }
      args[VALUE_ARGS[arg]] = value;
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }

  if (args.help) {
    return args;
  }

  args.clientSecret ??= env.KEYCLOAK_ADMIN_CLIENT_SECRET;
  args.token = env.KEYCLOAK_ADMIN_TOKEN;
  for (const key of args.token ? REQUIRED : [...REQUIRED, ...CLIENT_REQUIRED]) {
    if (!args[key]) {
      const flag = Object.keys(VALUE_ARGS).find((f) => VALUE_ARGS[f] === key);
      throw new Error(`Argument ${flag} is required.`);
    }
  }
  if (!SERVICE_ID_PATTERN.test(args.service)) {
    throw new Error(`Argument --service must be a service URN like urn:ads:platform:my-service: ${args.service}`);
  }

  const split = (value) =>
    (value ?? '')
      .split(',')
      .map((v) => v.trim())
      .filter(Boolean);
  args.realms = split(args.realms);
  args.exclude = split(args.exclude);
  return args;
}

/** The bearer-only client that holds the service's roles. Mirrors createPlatformServiceConfig. */
export function createServiceClient(service) {
  const [, serviceName] = SERVICE_ID_PATTERN.exec(service);
  return {
    clientId: service,
    description: `Bearer client containing roles for access to ${serviceName}`,
    bearerOnly: true,
    publicClient: false,
    implicitFlowEnabled: false,
    directAccessGrantsEnabled: false,
    standardFlowEnabled: false,
  };
}

/**
 * What a tenant realm is missing.
 * @returns {{action: 'add'|'update'|'match', changes: string[]}}
 */
export function planRealm({ client, role, inTenantAdmin }) {
  const changes = [!client && 'client', !role && 'role', !inTenantAdmin && TENANT_ADMIN_ROLE].filter(Boolean);
  return { action: changes.length === 0 ? 'match' : client ? 'update' : 'add', changes };
}

async function main() {
  const argv = process.argv.slice(2);
  if (argv.length === 0) {
    console.log(USAGE);
    return 0;
  }

  const options = parseArgs(argv);
  if (options.help) {
    console.log(USAGE);
    return 0;
  }
  const { apply, url, clientId, clientSecret, service, role: roleName, description } = options;
  const rootUrl = url.replace(/\/+$/, '');
  const excluded = new Set([...DEFAULT_EXCLUDED, ...options.exclude]);
  const prefix = apply ? '' : '[dry run] ';

  async function clientToken() {
    const tokenResponse = await fetch(`${rootUrl}/auth/realms/master/protocol/openid-connect/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'client_credentials', client_id: clientId, client_secret: clientSecret }),
    });
    if (!tokenResponse.ok) {
      throw new Error(`Failed to get access token: ${tokenResponse.status} ${await tokenResponse.text()}`);
    }
    return (await tokenResponse.json()).access_token;
  }
  const accessToken = options.token ?? (await clientToken());

  // Returns the response so callers can treat 404 as an answer rather than an error.
  async function call(method, path, body) {
    return fetch(`${rootUrl}/auth/admin${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${accessToken}`,
        ...(body ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
  }

  async function request(method, path, body) {
    const response = await call(method, path, body);
    if (!response.ok) {
      throw new Error(`${method} ${path} failed: ${response.status} ${await response.text()}`);
    }
    return response.status === 204 || response.status === 201 ? null : response.json();
  }

  const findClient = async (base, id) =>
    (await request('GET', `${base}/clients?clientId=${encodeURIComponent(id)}`)).find((c) => c.clientId === id);

  async function findRole(base, clientUuid, name) {
    const path = `${base}/clients/${clientUuid}/roles/${encodeURIComponent(name)}`;
    const response = await call('GET', path);
    if (response.status === 404) {
      return null;
    }
    if (!response.ok) {
      throw new Error(`GET ${path} failed: ${response.status} ${await response.text()}`);
    }
    return response.json();
  }

  const desiredClient = createServiceClient(service);
  const tenantAdminPath = (base, tenantService) =>
    `${base}/clients/${tenantService.id}/roles/${encodeURIComponent(TENANT_ADMIN_ROLE)}/composites`;

  async function processRealm(realm) {
    const base = `/realms/${encodeURIComponent(realm)}`;
    const tenantService = await findClient(base, TENANT_SERVICE_CLIENT_ID);
    if (!tenantService || !(await findRole(base, tenantService.id, TENANT_ADMIN_ROLE))) {
      return { action: 'not-tenant', changes: [] };
    }

    const client = await findClient(base, service);
    let role = client && (await findRole(base, client.id, roleName));
    const inTenantAdmin =
      !!role &&
      (await request('GET', `${tenantAdminPath(base, tenantService)}/clients/${client.id}`)).some(
        ({ name }) => name === roleName,
      );
    const plan = planRealm({ client, role, inTenantAdmin });

    if (apply && plan.action !== 'match') {
      let clientUuid = client?.id;
      if (!client) {
        await request('POST', `${base}/clients`, desiredClient);
        clientUuid = (await findClient(base, service)).id;
      }
      if (!role) {
        await request('POST', `${base}/clients/${clientUuid}/roles`, { name: roleName, description });
        role = await findRole(base, clientUuid, roleName);
      }
      if (!inTenantAdmin) {
        await request('POST', tenantAdminPath(base, tenantService), [{ id: role.id, name: role.name }]);
      }
    }

    return plan;
  }

  let realms = options.realms;
  if (realms.length === 0) {
    realms = (await request('GET', '/realms')).map((r) => r.realm);
  }
  realms = realms.filter((realm) => !excluded.has(realm)).sort();

  const counts = { add: 0, update: 0, match: 0 };
  const notTenant = [];
  const failures = [];

  for (const realm of realms) {
    // Best effort: a problem with one realm is reported and the next realm is still processed.
    try {
      const result = await processRealm(realm);
      if (result.action === 'not-tenant') {
        notTenant.push(realm);
        console.log(`${realm}: skipped, not a tenant realm`);
        continue;
      }
      counts[result.action]++;
      const label = { add: 'added', update: 'updated', match: 'already matching' }[result.action];
      const detail = result.changes.length > 0 ? ` [${result.changes.join(', ')}]` : '';
      const outcome = prefix && result.action !== 'match' ? `would be ${label}` : label;
      console.log(`${prefix}${realm}: ${outcome}${detail}`);
    } catch (err) {
      failures.push(realm);
      console.error(`! ${realm}: failed: ${err.message}`);
    }
  }

  console.log(
    `${apply ? 'Applied' : 'Dry run'} for ${service} ${roleName}: ${realms.length} realms, ${counts.add} added, ` +
      `${counts.update} updated, ${counts.match} already matching, ${notTenant.length} not tenant realms, ` +
      `${failures.length} failed. Skipped: ${[...excluded].join(', ')}.`,
  );
  if (failures.length > 0) {
    console.error(`${failures.length} realm(s) failed: ${failures.join(', ')}. See the errors above.`);
  }
  if (!apply && counts.add + counts.update > 0) {
    console.log('Re-run with --apply to make these changes.');
  }

  return failures.length > 0 ? 1 : 0;
}

// Only run when executed directly, so the plan functions can be imported by tests.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main()
    .then((exitCode) => {
      process.exitCode = exitCode;
    })
    .catch((err) => {
      console.error(err.message);
      if (/^(Unknown )?[Aa]rgument/.test(err.message)) {
        console.error('Run with --help for usage.');
      }
      process.exitCode = 1;
    });
}
