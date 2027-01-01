#!/usr/bin/env node
// Creates the per-realm client scopes of tenant-management-api's master realm service accounts that work one realm at a
// time: the tenant membership reader (CS-5975), the unified workspace registrar (CS-6046) and the realm permissions
// monitor.
//
// Each service account holds the master `admin` role with "Full scope allowed" turned off. It asks for the scopes of the
// realms it works on (`<prefix><realm>`), and each scope holds only the preset's roles on the realm's `<realm>-realm`
// client, so a token never carries more than those roles for the realms requested and doesn't grow with the number of
// realms. New realms get their scopes from createRealm (createMembershipScope and createWorkspaceRegistrarScope in
// apps/tenant-management-api/src/keycloak/keycloak.ts); this script covers the realms that already exist and repairs a
// missed one. Only what is missing is added, so it is safe to re-run.
//
// Run with --help for usage. Dry run unless --apply is passed.

/* global fetch */
import { pathToFileURL, URLSearchParams } from 'node:url';

export const MASTER_REALM = 'master';
const DEFAULT_EXCLUDED = ['master', 'core'];
// Roles duplicated from MEMBERSHIP_READER_REALM_ROLES, WORKSPACE_REGISTRAR_REALM_ROLES and
// REALM_PERMISSIONS_MONITOR_REALM_ROLES in apps/tenant-management-api/src/keycloak/configuration.ts.
export const PRESETS = {
  'membership-reader': {
    scopeClientId: 'tenant-membership-reader',
    scopePrefix: 'membership-reader-',
    roles: ['view-users', 'view-clients'],
    excluded: DEFAULT_EXCLUDED,
  },
  'unified-workspace-registrar': {
    scopeClientId: 'tenant-unified-workspace-registrar',
    scopePrefix: 'unified-workspace-registrar-',
    roles: ['manage-clients'],
    excluded: DEFAULT_EXCLUDED,
  },
  // The monitor also reviews the core realm, so only master is skipped.
  'realm-permissions-monitor': {
    scopeClientId: 'tenant-realm-permissions-monitor',
    scopePrefix: 'realm-permissions-monitor-',
    roles: ['view-users', 'view-clients', 'view-realm'],
    excluded: [MASTER_REALM],
  },
  // One-off client for tools/keycloak/backfill-realm-security.mjs (CS-6175). Not used by tenant-management-api, so new
  // realms don't get its scope. Delete the client and its scopes once the backfill is done.
  'realm-security-backfill': {
    scopeClientId: 'tenant-realm-security-backfill',
    scopePrefix: 'realm-security-backfill-',
    roles: ['view-realm', 'manage-realm', 'view-clients'],
    excluded: DEFAULT_EXCLUDED,
  },
};
const REALM_CLIENT_SUFFIX = '-realm';
const PAGE_SIZE = 100;

const USAGE = `
Creates a <prefix><realm> optional client scope in master for every tenant realm, holding the preset's roles of that
realm's <realm>-realm client, and attaches it to the preset's service account client.

Usage:
  node tools/keycloak/setup-realm-scopes.mjs --preset <preset> --url <url> --client-id <id> [options]

Presets:
${Object.entries(PRESETS)
  .map(
    ([name, { scopeClientId, scopePrefix, roles, excluded }]) =>
      `  ${name.padEnd(28)} client ${scopeClientId}, scopes ${scopePrefix}<realm>, roles ${roles.join(', ')}, ` +
      `skips ${excluded.join(' and ')}`,
  )
  .join('\n')}

Required arguments:
  --preset <preset>        which service account's scopes to create (see Presets)
  --url <url>              Keycloak root URL, without /auth (e.g. https://access-uat.alberta.ca)
  --client-id <id>         master realm client used to call the admin API: the scope admin client, which holds only
                             manage-clients and view-clients on master-realm
  --client-secret <secret> secret of that client. If omitted, KEYCLOAK_ADMIN_CLIENT_SECRET is used.

Options:
  --scope-client-id <id>   the service account's master realm client (default: the preset's)
  --scope-prefix <prefix>  scope name prefix (default: the preset's). Must match the prefix tenant-management-api uses.
  --realms <a,b>           only process these realms (default: every realm except the ones the preset skips)
  --exclude <a,b>          extra realms to skip. The realms the preset skips are always skipped.
  --apply                  make the changes. Without it the script is a dry run and modifies nothing.
  -h, --help               show this help

One-time setup of the service account's client in the master realm admin console:
  1. Create it as a confidential client with a service account.
  2. Clients > <client> > Client scopes > <client>-dedicated > Scope: turn "Full scope allowed" off.
  3. Service account roles: assign the master realm role admin.
  4. Clients > <client> > Client scopes > Add client scope: add kc-admin-api as Default. Keycloak 26.8.2 and later
     answer 401 to Admin REST API calls without it. Do the same for the --client-id client.

Credentials:
  --client-id needs manage-clients and view-clients on the master realm. Do not use tenant-realm-admin, whose roles
  are trimmed.
`;

const VALUE_ARGS = {
  '--preset': 'preset',
  '--url': 'url',
  '--client-id': 'clientId',
  '--client-secret': 'clientSecret',
  '--scope-client-id': 'scopeClientId',
  '--scope-prefix': 'scopePrefix',
  '--realms': 'realms',
  '--exclude': 'exclude',
};
const REQUIRED = ['preset', 'url', 'clientId', 'clientSecret'];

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
  for (const key of REQUIRED) {
    if (!args[key]) {
      const flag = Object.keys(VALUE_ARGS).find((f) => VALUE_ARGS[f] === key);
      throw new Error(`Argument ${flag} is required.`);
    }
  }

  const preset = PRESETS[args.preset];
  if (!preset) {
    throw new Error(`Argument --preset must be one of: ${Object.keys(PRESETS).join(', ')}.`);
  }
  args.scopeClientId ??= preset.scopeClientId;
  args.scopePrefix ??= preset.scopePrefix;
  args.roles = preset.roles;
  args.presetExcluded = preset.excluded;

  const split = (value) =>
    (value ?? '')
      .split(',')
      .map((v) => v.trim())
      .filter(Boolean);
  args.realms = split(args.realms);
  args.exclude = split(args.exclude);
  return args;
}

/** The realms that have a `<realm>-realm` client in master; the scope admin client can't list realms directly. */
export function realmsFromClients(clients) {
  return clients
    .map(({ clientId }) => clientId)
    .filter((clientId) => clientId.endsWith(REALM_CLIENT_SUFFIX))
    .map((clientId) => clientId.slice(0, -REALM_CLIENT_SUFFIX.length));
}

/** What is missing for one realm: the scope, its role mappings, and its link to the service account's client. */
export function planRealmScope({
  scope,
  roles,
  mappedRoleNames = [],
  realmClientRoles = [],
  attachedScopeIds = new Set(),
}) {
  const mapped = new Set(mappedRoleNames);
  return {
    createScope: !scope,
    addRoles: realmClientRoles.filter((role) => roles.includes(role.name) && !mapped.has(role.name)),
    attach: !scope || !attachedScopeIds.has(scope.id),
  };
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
  const { apply, url, clientId, clientSecret, scopeClientId, scopePrefix, roles } = options;
  const rootUrl = url.replace(/\/+$/, '');
  const excluded = new Set([...options.presetExcluded, ...options.exclude]);
  const prefix = apply ? '' : '[dry run] ';

  let accessToken;
  let expiresAt = 0;
  // Master access tokens are short-lived and a run over many realms can outlast one, so renew shortly before expiry.
  async function currentToken() {
    if (Date.now() < expiresAt - 30_000) {
      return accessToken;
    }
    const tokenResponse = await fetch(`${rootUrl}/auth/realms/master/protocol/openid-connect/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'client_credentials', client_id: clientId, client_secret: clientSecret }),
    });
    if (!tokenResponse.ok) {
      throw new Error(`Failed to get access token: ${tokenResponse.status} ${await tokenResponse.text()}`);
    }
    const token = await tokenResponse.json();
    accessToken = token.access_token;
    expiresAt = Date.now() + token.expires_in * 1000;
    return accessToken;
  }

  async function request(method, path, body) {
    const response = await fetch(`${rootUrl}/auth/admin${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${await currentToken()}`,
        ...(body ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (!response.ok) {
      throw new Error(`${method} ${path} failed: ${response.status} ${await response.text()}`);
    }
    return response;
  }
  const get = async (path) => (await request('GET', path)).json();

  const master = `/realms/${MASTER_REALM}`;
  const clients = [];
  for (let first = 0; ; first += PAGE_SIZE) {
    const page = await get(`${master}/clients?first=${first}&max=${PAGE_SIZE}`);
    clients.push(...page);
    if (page.length < PAGE_SIZE) {
      break;
    }
  }

  const scopeClient = clients.find((client) => client.clientId === scopeClientId);
  if (!scopeClient) {
    throw new Error(`Client '${scopeClientId}' not found in the master realm. Create it first (see --help).`);
  }
  if (scopeClient.fullScopeAllowed !== false) {
    console.error(
      `Warning: '${scopeClientId}' has "Full scope allowed" on, so its tokens still carry every role and the ` +
        'scopes have no effect.',
    );
  }

  const realms = (options.realms.length > 0 ? options.realms : realmsFromClients(clients))
    .filter((realm) => !excluded.has(realm))
    .sort();

  const scopesByName = new Map((await get(`${master}/client-scopes`)).map((scope) => [scope.name, scope]));
  const attachedScopeIds = new Set(
    (await get(`${master}/clients/${scopeClient.id}/optional-client-scopes`)).map((scope) => scope.id),
  );

  let changed = 0;
  const failures = [];
  for (const realm of realms) {
    const scopeName = `${scopePrefix}${realm}`;
    // Best effort: a problem with one realm is reported and the next realm is still processed.
    try {
      const realmClient = clients.find((client) => client.clientId === `${realm}${REALM_CLIENT_SUFFIX}`);
      if (!realmClient) {
        throw new Error(`client '${realm}${REALM_CLIENT_SUFFIX}' not found in master`);
      }

      let scope = scopesByName.get(scopeName);
      const mappedRoleNames = scope
        ? (await get(`${master}/client-scopes/${scope.id}/scope-mappings/clients/${realmClient.id}`)).map(
            (role) => role.name,
          )
        : [];
      const realmClientRoles = await get(`${master}/clients/${realmClient.id}/roles`);
      const plan = planRealmScope({ scope, roles, mappedRoleNames, realmClientRoles, attachedScopeIds });
      if (!plan.createScope && plan.addRoles.length === 0 && !plan.attach) {
        console.log(`${prefix}${scopeName}: already set up`);
        continue;
      }

      changed++;
      console.log(
        `${prefix}${scopeName}: ${apply ? '' : 'would '}` +
          [
            plan.createScope && 'create',
            plan.addRoles.length > 0 && `map [${plan.addRoles.map((role) => role.name).join(', ')}]`,
            plan.attach && `attach to ${scopeClientId}`,
          ]
            .filter(Boolean)
            .join(', '),
      );
      if (!apply) {
        continue;
      }

      if (plan.createScope) {
        const created = await request('POST', `${master}/client-scopes`, {
          name: scopeName,
          protocol: 'openid-connect',
          attributes: { 'include.in.token.scope': 'false', 'display.on.consent.screen': 'false' },
        });
        scope = { id: created.headers.get('location').split('/').pop(), name: scopeName };
      }
      if (plan.addRoles.length > 0) {
        await request(
          'POST',
          `${master}/client-scopes/${scope.id}/scope-mappings/clients/${realmClient.id}`,
          plan.addRoles.map(({ id, name }) => ({ id, name })),
        );
      }
      if (plan.attach) {
        await request('PUT', `${master}/clients/${scopeClient.id}/optional-client-scopes/${scope.id}`);
      }
    } catch (err) {
      failures.push(realm);
      console.error(`! ${realm}: failed: ${err.message}`);
    }
  }

  console.log(
    `${apply ? 'Applied' : 'Dry run'}: ${realms.length} realms, ${changed} ${apply ? 'changed' : 'to change'}, ` +
      `${failures.length} failed. Skipped: ${[...excluded].join(', ')}.`,
  );
  if (failures.length > 0) {
    console.error(`${failures.length} realm(s) failed: ${failures.join(', ')}. See the errors above.`);
  }
  if (!apply && changed > 0) {
    console.log('Re-run with --apply to make these changes.');
  }
  return failures.length > 0 ? 1 : 0;
}

// Only run when executed directly, so the helpers can be imported by tests.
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
