#!/usr/bin/env node
// Adds the `urn:ads:platform:form-app` and `urn:ads:platform:form-admin-app` clients to every existing realm that
// does not have them (CS-6107). New tenant realms get them from createRealm.
//
// A core registration of a platform app applies to the app's client in each tenant realm of its scope, and core
// admins register the client of the core realm. So the script includes the core realm and skips only master.
// It never changes or deletes a client that exists: tenant admins created many of these clients by hand, and their
// mappers stay as they are.
//
// The client definitions are copied from createFormAppPublicClientConfig and createFormAdminAppPublicClientConfig in
// apps/tenant-management-api/src/keycloak/configuration.ts. form-app-clients-backfill.spec.ts checks that they match.
//
// Run with --help for usage. Dry run unless --apply is passed.

/* global fetch */
import { pathToFileURL, URL, URLSearchParams } from 'node:url';

export const FORM_APP_CLIENT_ID = 'urn:ads:platform:form-app';
export const FORM_ADMIN_APP_CLIENT_ID = 'urn:ads:platform:form-admin-app';
const CLIENT_IDS = [FORM_APP_CLIENT_ID, FORM_ADMIN_APP_CLIENT_ID];
const DEFAULT_EXCLUDED = ['master'];

const USAGE = `
Adds the Form App and Form Admin App clients to every existing realm that does not have them.

Usage:
  node tools/keycloak/backfill-form-app-clients.mjs --url <url> --client-id <id> --form-app-host <url>
    --form-admin-app-host <url> [options]

Required arguments:
  --url <url>                  Keycloak root URL, without /auth (e.g. https://access-uat.alberta.ca)
  --client-id <id>             master realm client used to call the admin API
  --client-secret <secret>     secret of that client. If omitted, KEYCLOAK_ADMIN_CLIENT_SECRET is used, which keeps
                               the secret out of shell history and the process list.
  --form-app-host <url>        Form App host of this environment (e.g. https://form.adsp-uat.alberta.ca)
  --form-admin-app-host <url>  Form Admin App host of this environment (e.g. https://form-admin.adsp-uat.alberta.ca)

Options:
  --realms <names>         comma separated realms to process, in place of every realm
  --exclude <names>        comma separated realms to skip, in addition to master
  --apply                  add the clients. Without it the script is a dry run and changes nothing.
  -h, --help               show this help

Behaviour:
  For each realm, the script adds each of the 2 clients that is missing. It never changes or deletes a client that
  exists. A failure on one realm is reported and the next realm is still processed. Exits with status 1 if any realm
  failed.

Credentials:
  --client-id needs view-realm, view-clients and manage-clients on every realm. To bypass the router:
    oc port-forward svc/access-service 8080:8080 -n adsp-uat     (then --url http://localhost:8080)

Examples:
  # See what would change in UAT
  KEYCLOAK_ADMIN_CLIENT_SECRET=... node tools/keycloak/backfill-form-app-clients.mjs \\
    --url http://localhost:8080 --client-id my-admin-client \\
    --form-app-host https://form.adsp-uat.alberta.ca --form-admin-app-host https://form-admin.adsp-uat.alberta.ca

  # Apply to a single realm
  ... --realms my-tenant --apply
`;

const VALUE_ARGS = {
  '--url': 'url',
  '--client-id': 'clientId',
  '--client-secret': 'clientSecret',
  '--form-app-host': 'formAppHost',
  '--form-admin-app-host': 'formAdminAppHost',
  '--realms': 'realms',
  '--exclude': 'exclude',
};
const REQUIRED = ['url', 'clientId', 'clientSecret', 'formAppHost', 'formAdminAppHost'];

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

  const split = (value) =>
    (value ?? '')
      .split(',')
      .map((v) => v.trim())
      .filter(Boolean);
  args.realms = split(args.realms);
  args.exclude = split(args.exclude);
  args.formAppHost = validateHost(args.formAppHost, '--form-app-host');
  args.formAdminAppHost = validateHost(args.formAdminAppHost, '--form-admin-app-host');
  return args;
}

// The host becomes the client's redirect URIs and web origin, so it must be an exact origin. Plain http is only
// allowed for an app run on localhost.
export function validateHost(value, flag) {
  const invalid = () =>
    new Error(`Argument ${flag} must be an https origin with no path, such as https://form.adsp-uat.alberta.ca.`);
  let url;
  try {
    url = new URL(value);
  } catch {
    throw invalid();
  }
  const local = url.hostname === 'localhost' || url.hostname === '127.0.0.1';
  const secure = url.protocol === 'https:' || (url.protocol === 'http:' && local);
  if (!secure || value.includes('*') || url.pathname !== '/' || url.search || url.hash || url.username) {
    throw invalid();
  }
  return url.origin;
}

export function describeClient({ clientId, redirectUris, webOrigins }) {
  return `${clientId}: redirect URIs ${redirectUris.join(', ')}, web origins ${webOrigins.join(', ')}`;
}

const audienceMapper = (serviceId) => ({
  name: `${serviceId.replace(/^urn:ads:platform:/, '')}-aud`,
  protocol: 'openid-connect',
  protocolMapper: 'oidc-audience-mapper',
  config: {
    'included.client.audience': serviceId,
    'id.token.claim': 'false',
    'access.token.claim': 'true',
  },
});

export function createFormAppClient(host) {
  return {
    clientId: FORM_APP_CLIENT_ID,
    name: 'ADSP Form App',
    enabled: true,
    publicClient: true,
    standardFlowEnabled: true,
    implicitFlowEnabled: false,
    directAccessGrantsEnabled: false,
    serviceAccountsEnabled: false,
    attributes: {
      'pkce.code.challenge.method': 'S256',
      'post.logout.redirect.uris': `${host}/*`,
    },
    redirectUris: [`${host}/*`],
    webOrigins: [host],
    description: 'Client created by the platform team for the Form App. Please do not delete it.',
    protocolMappers: [
      'urn:ads:platform:form-service',
      'urn:ads:platform:comment-service',
      'urn:ads:platform:push-service',
      'urn:ads:platform:form-gateway',
      'urn:ads:platform:file-service',
    ]
      .map(audienceMapper)
      .concat({
        name: 'form-applicant-role',
        protocol: 'openid-connect',
        protocolMapper: 'oidc-hardcoded-role-mapper',
        config: { role: 'urn:ads:platform:form-service.form-applicant' },
      }),
  };
}

export function createFormAdminAppClient(host) {
  return {
    clientId: FORM_ADMIN_APP_CLIENT_ID,
    name: 'ADSP Form Admin App',
    enabled: true,
    publicClient: true,
    standardFlowEnabled: true,
    implicitFlowEnabled: false,
    directAccessGrantsEnabled: false,
    serviceAccountsEnabled: false,
    attributes: {
      'pkce.code.challenge.method': 'S256',
      'post.logout.redirect.uris': `${host}/auth/callback*`,
    },
    redirectUris: [`${host}/auth/callback*`, `${host}/silent-check-sso.html`],
    webOrigins: [host],
    description: 'Client created by the platform team for the Form Admin App. Please do not delete it.',
    protocolMappers: [
      'urn:ads:platform:form-service',
      'urn:ads:platform:cache-service',
      'urn:ads:platform:directory-service',
      'urn:ads:platform:comment-service',
      'urn:ads:platform:file-service',
      'urn:ads:platform:push-service',
      'urn:ads:platform:export-service',
      'urn:ads:platform:calendar-service',
      'urn:ads:platform:notification-service',
    ].map(audienceMapper),
  };
}

export function planRealm(existingClientIds) {
  return {
    add: CLIENT_IDS.filter((id) => !existingClientIds.includes(id)),
    present: CLIENT_IDS.filter((id) => existingClientIds.includes(id)),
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
  const { apply, url, clientId, clientSecret, formAppHost, formAdminAppHost } = options;
  const rootUrl = url.replace(/\/+$/, '');
  const excluded = new Set([...DEFAULT_EXCLUDED, ...options.exclude]);
  const prefix = apply ? '' : '[dry run] ';
  const desired = {
    [FORM_APP_CLIENT_ID]: createFormAppClient(formAppHost),
    [FORM_ADMIN_APP_CLIENT_ID]: createFormAdminAppClient(formAdminAppHost),
  };

  for (const client of Object.values(desired)) {
    console.log(`${prefix}${describeClient(client)}`);
  }

  const tokenResponse = await fetch(`${rootUrl}/auth/realms/master/protocol/openid-connect/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'client_credentials', client_id: clientId, client_secret: clientSecret }),
  });
  if (!tokenResponse.ok) {
    throw new Error(`Failed to get access token: ${tokenResponse.status} ${await tokenResponse.text()}`);
  }
  const { access_token: accessToken } = await tokenResponse.json();

  async function request(method, path, body) {
    const response = await fetch(`${rootUrl}/auth/admin${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${accessToken}`,
        ...(body ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (!response.ok) {
      throw new Error(`${method} ${path} failed: ${response.status} ${await response.text()}`);
    }
    return response.status === 204 || response.status === 201 ? null : response.json();
  }

  async function existingClientIds(base) {
    const found = [];
    for (const id of CLIENT_IDS) {
      const clients = await request('GET', `${base}/clients?clientId=${encodeURIComponent(id)}`);
      if (clients.some((client) => client.clientId === id)) {
        found.push(id);
      }
    }
    return found;
  }

  let realms = options.realms;
  if (realms.length === 0) {
    realms = (await request('GET', '/realms')).map((r) => r.realm);
  }
  realms = realms.filter((realm) => !excluded.has(realm)).sort();

  const counts = { added: 0, present: 0 };
  const failures = [];

  for (const realm of realms) {
    // Best effort: a problem with one realm is reported and the next realm is still processed.
    try {
      const base = `/realms/${encodeURIComponent(realm)}`;
      const plan = planRealm(await existingClientIds(base));
      for (const id of plan.present) {
        counts.present++;
        console.log(`${prefix}${realm}: ${id} present`);
      }
      for (const id of plan.add) {
        if (apply) {
          await request('POST', `${base}/clients`, desired[id]);
        }
        counts.added++;
        console.log(`${prefix}${realm}: ${id} ${apply ? 'added' : 'would add'}`);
      }
    } catch (err) {
      failures.push(realm);
      console.error(`! ${realm}: failed: ${err.message}`);
    }
  }

  console.log(
    `${apply ? 'Applied' : 'Dry run'}: ${realms.length} realms, ${counts.added} clients ${
      apply ? 'added' : 'to add'
    }, ${counts.present} present, ${failures.length} realms failed. Skipped: ${[...excluded].join(', ')}.`,
  );
  if (failures.length > 0) {
    console.error(`${failures.length} realm(s) failed: ${failures.join(', ')}. See the errors above.`);
  }
  if (!apply && counts.added > 0) {
    console.log('Re-run with --apply to add these clients.');
  }

  return failures.length > 0 ? 1 : 0;
}

// Only run when executed directly, so the functions can be imported by tests.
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
