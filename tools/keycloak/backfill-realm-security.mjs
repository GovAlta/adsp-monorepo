#!/usr/bin/env node
// Applies the security baseline of new tenant realms to every existing tenant realm (CS-6175).
//
// New realms get this from createRealm. For each tenant realm this script:
//   - turns on user and admin event logging (admin event details are left as they are; only new realms get them on),
//   - raises event retention to the minimum of 90 days when it is set lower (an unset retention is left alone),
//   - turns on brute force detection, with the default lockout thresholds when it was off.
// It never lowers retention or changes the thresholds of a realm that already has brute force detection on, and it
// doesn't change any role mapping. A realm that already matches is left untouched, so the script is safe to re-run.
//
// The values are duplicated from createRealmSecurityConfig in
// apps/tenant-management-api/src/keycloak/configuration.ts.
//
// Run with --help for usage. Dry run unless --apply is passed.

/* global fetch */
import { pathToFileURL, URLSearchParams } from 'node:url';

const DEFAULT_EXCLUDED = ['master', 'core'];
export const TENANT_SERVICE_CLIENT_ID = 'urn:ads:platform:tenant-service';
export const EVENTS_EXPIRATION_SECONDS = 90 * 24 * 60 * 60;
export const BRUTE_FORCE_DEFAULTS = {
  permanentLockout: false,
  failureFactor: 5,
  waitIncrementSeconds: 60,
  maxFailureWaitSeconds: 900,
  maxDeltaTimeSeconds: 43200,
  minimumQuickLoginWaitSeconds: 60,
  quickLoginCheckMilliSeconds: 1000,
};

const USAGE = `
Applies the security baseline of new tenant realms to every existing tenant realm: user and admin event logging with
90 day retention, and brute force detection.

Usage:
  node tools/keycloak/backfill-realm-security.mjs --url <url> --client-id <id> [options]

Required arguments:
  --url <url>              Keycloak root URL, without /auth (e.g. https://access-uat.alberta.ca)
  --client-id <id>         master realm client used to call the admin API. Not needed with KEYCLOAK_ADMIN_TOKEN.
  --client-secret <secret> secret of that client. If omitted, KEYCLOAK_ADMIN_CLIENT_SECRET is used, which keeps the
                           secret out of shell history and the process list.

Options:
  --realms <a,b>           only process these realms (default: every realm except master and core)
  --exclude <a,b>          extra realms to skip. master and core are always skipped.
  --realm-scoped           request a token scoped to each realm (realm-<realm>-all) instead of one master token
  --scope-prefix <prefix>  like --realm-scoped, but request the scope <prefix><realm>, e.g. rotation-notice- for the
                           notifier client. Its roles decide what can be read or changed.
  --apply                  make the changes. Without it the script is a dry run and modifies nothing.
  -h, --help               show this help

Behaviour:
  Retention is only raised when it is set below 90 days; an unset retention is left alone, and it is never lowered. Lockout thresholds are only set when brute force detection was off. Best
  effort: a failure on one realm is reported and the next realm is still processed. Exits with status 1 if any realm
  failed. Realms without the '${TENANT_SERVICE_CLIENT_ID}' client aren't tenant realms and are skipped.

Credentials:
  --client-id needs manage-realm on every tenant realm. Do not use tenant-realm-admin, whose roles are trimmed. To
  bypass the router:
    oc port-forward svc/access-service 8080:8080 -n adsp-uat     (then --url http://localhost:8080)
  Instead of a client, KEYCLOAK_ADMIN_TOKEN can hold an admin API access token, such as your own account's.

Examples:
  # See what would change in one realm
  KEYCLOAK_ADMIN_CLIENT_SECRET=... node tools/keycloak/backfill-realm-security.mjs \\
    --url http://localhost:8080 --client-id my-admin-client --realms my-tenant

  # Then apply to that realm
  ... --realms my-tenant --apply
`;

const VALUE_ARGS = {
  '--url': 'url',
  '--client-id': 'clientId',
  '--client-secret': 'clientSecret',
  '--realms': 'realms',
  '--exclude': 'exclude',
  '--scope-prefix': 'scopePrefix',
};
const FLAG_ARGS = { '--apply': 'apply', '--realm-scoped': 'realmScoped' };

export function parseArgs(argv, env = process.env) {
  const args = { apply: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') {
      args.help = true;
    } else if (FLAG_ARGS[arg]) {
      args[FLAG_ARGS[arg]] = true;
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
  for (const key of args.token ? ['url'] : ['url', 'clientId', 'clientSecret']) {
    if (!args[key]) {
      const flag = Object.keys(VALUE_ARGS).find((f) => VALUE_ARGS[f] === key);
      throw new Error(`Argument ${flag} is required.`);
    }
  }

  args.realmScoped ||= Boolean(args.scopePrefix);
  const split = (value) =>
    (value ?? '')
      .split(',')
      .map((v) => v.trim())
      .filter(Boolean);
  args.realms = split(args.realms);
  args.exclude = split(args.exclude);
  return args;
}

/**
 * The realm settings that need changing. Retention is only raised, and thresholds are only set when brute force
 * detection is switched on, so a realm tuned by its owner keeps its values.
 * @param {object} realm the realm representation
 * @returns {object} partial realm representation; empty when the realm already matches
 */
export function planRealmSettings(realm) {
  const changes = {};
  for (const key of ['eventsEnabled', 'adminEventsEnabled']) {
    if (realm[key] !== true) {
      changes[key] = true;
    }
  }
  if (realm.eventsExpiration > 0 && realm.eventsExpiration < EVENTS_EXPIRATION_SECONDS) {
    changes.eventsExpiration = EVENTS_EXPIRATION_SECONDS;
  }
  if (realm.bruteForceProtected !== true) {
    Object.assign(changes, { bruteForceProtected: true, ...BRUTE_FORCE_DEFAULTS });
  }
  return changes;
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
  const { apply, url, clientId, clientSecret } = options;
  const rootUrl = url.replace(/\/+$/, '');
  const excluded = new Set([...DEFAULT_EXCLUDED, ...options.exclude]);
  const prefix = apply ? '' : '[dry run] ';

  async function clientToken(scope) {
    const tokenResponse = await fetch(`${rootUrl}/auth/realms/master/protocol/openid-connect/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'client_credentials',
        client_id: clientId,
        client_secret: clientSecret,
        ...(scope ? { scope } : {}),
      }),
    });
    if (!tokenResponse.ok) {
      throw new Error(`Failed to get access token: ${tokenResponse.status} ${await tokenResponse.text()}`);
    }
    return (await tokenResponse.json()).access_token;
  }
  const accessToken = options.token ?? (options.realmScoped ? null : await clientToken());
  let realmToken = accessToken;

  async function request(method, path, body) {
    const response = await fetch(`${rootUrl}/auth/admin${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${realmToken}`,
        ...(body ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (!response.ok) {
      throw new Error(`${method} ${path} failed: ${response.status} ${await response.text()}`);
    }
    return response.status === 204 ? null : response.json();
  }

  async function processRealm(realmName) {
    const base = `/realms/${encodeURIComponent(realmName)}`;
    if (options.realmScoped && !options.token) {
      realmToken = await clientToken(options.scopePrefix ? `${options.scopePrefix}${realmName}` : `realm-${realmName}-all`);
    }
    const tenantService = (
      await request('GET', `${base}/clients?clientId=${encodeURIComponent(TENANT_SERVICE_CLIENT_ID)}`)
    ).find((c) => c.clientId === TENANT_SERVICE_CLIENT_ID);
    if (!tenantService) {
      return null;
    }

    const settings = planRealmSettings(await request('GET', base));
    if (apply && Object.keys(settings).length > 0) {
      await request('PUT', base, settings);
    }
    return Object.keys(settings);
  }

  let realms = options.realms;
  if (realms.length === 0) {
    if (options.realmScoped && !options.token) {
      throw new Error('Argument --realm-scoped cannot list realms; pass --realms <a,b,...>.');
    }
    realms = (await request('GET', '/realms')).map((r) => r.realm);
  }
  realms = realms.filter((realm) => !excluded.has(realm)).sort();

  let changed = 0;
  const notTenant = [];
  const failures = [];

  for (const realm of realms) {
    // Best effort: a problem with one realm is reported and the next realm is still processed.
    try {
      const settings = await processRealm(realm);
      if (!settings) {
        notTenant.push(realm);
        console.log(`${realm}: skipped, not a tenant realm`);
        continue;
      }
      if (settings.length > 0) {
        changed++;
      }
      const outcome = settings.length === 0 ? 'already matching' : `${apply ? 'updated' : 'would update'} [${settings.join(', ')}]`;
      console.log(`${prefix}${realm}: ${outcome}`);
    } catch (err) {
      failures.push(realm);
      console.error(`! ${realm}: failed: ${err.message}`);
    }
  }

  console.log(
    `${apply ? 'Applied' : 'Dry run'}: ${realms.length} realms, ${changed} needing changes, ` +
      `${notTenant.length} not tenant realms, ${failures.length} failed. Skipped: ${[...excluded].join(', ')}.`,
  );
  if (failures.length > 0) {
    console.error(`${failures.length} realm(s) failed: ${failures.join(', ')}. See the errors above.`);
  }
  if (!apply && changed > 0) {
    console.log('Re-run with --apply to make these changes.');
  }

  return failures.length > 0 ? 1 : 0;
}

// Only run when executed directly, so planRealmSettings can be imported by tests.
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
