// clean-code-ignore: RULE-19 — pure factory functions, object construction only, no logic to unit-test
import { AdspId, ServiceRole } from '@abgov/adsp-service-sdk';
import type ClientRepresentation from '@keycloak/keycloak-admin-client/lib/defs/clientRepresentation';
import type ClientScopeRepresentation from '@keycloak/keycloak-admin-client/lib/defs/clientScopeRepresentation';
import type RealmRepresentation from '@keycloak/keycloak-admin-client/lib/defs/realmRepresentation';
import type RoleRepresentation from '@keycloak/keycloak-admin-client/lib/defs/roleRepresentation';
import { v4 as uuidv4 } from 'uuid';
import { environment } from '../environments/environment';
import type { ScopeDefinition } from './realm-scope/types';
import { scopes, ScopeTemplate, setupScope } from './tenant-realm-admin-scopes';

export const createPlatformServiceConfig = (
  serviceId: AdspId,
  ...roles: ServiceRole[]
): { client: ClientRepresentation; clientRoles: RoleRepresentation[] } => {
  const client: ClientRepresentation = {
    id: uuidv4(),
    clientId: serviceId.toString(),
    description: `Bearer client containing roles for access to ${serviceId.service}`,
    bearerOnly: true,
    publicClient: false,
    implicitFlowEnabled: false,
    directAccessGrantsEnabled: false,
    standardFlowEnabled: false,
  };

  const clientRoles: RoleRepresentation[] = roles.map((r) => ({
    name: r.role,
    description: r.description,
  }));

  return {
    client,
    clientRoles,
  };
};

/**
 * Keycloak 26.8.2 and later reject Admin REST API calls with a 401 when the token lacks the audience this client scope
 * adds. The tenant webapp calls the admin API with the signed-in user's token, so its client needs the scope.
 */
export const KC_ADMIN_API_CLIENT_SCOPE_NAME = 'kc-admin-api';

export const createWebappClientConfig = (id: string): ClientRepresentation => {
  const config: ClientRepresentation = {
    id,
    clientId: environment.TENANT_WEB_APP_CLIENT_ID,
    publicClient: true,
    directAccessGrantsEnabled: false,
    redirectUris: [`${environment.TENANT_WEB_APP_HOST}/*`],
    webOrigins: [environment.TENANT_WEB_APP_HOST],
    description: 'Client created by platform team to support the frontend. Please do not delete it',
    protocolMappers: [
      {
        name: 'tenant-service-aud',
        protocol: 'openid-connect',
        protocolMapper: 'oidc-audience-mapper',
        config: {
          'included.client.audience': 'urn:ads:platform:tenant-service',
          'id.token.claim': 'false',
          'access.token.claim': 'true',
        },
      },
    ],
  };

  return config;
};

const audienceMapper = (serviceId: string) => ({
  name: `${serviceId.replace(/^urn:ads:platform:/, '')}-aud`,
  protocol: 'openid-connect',
  protocolMapper: 'oidc-audience-mapper',
  config: {
    'included.client.audience': serviceId,
    'id.token.claim': 'false',
    'access.token.claim': 'true',
  },
});

export const FORM_APP_CLIENT_ID = 'urn:ads:platform:form-app';
export const FORM_APP_AUDIENCES = [
  'urn:ads:platform:form-service',
  'urn:ads:platform:comment-service',
  'urn:ads:platform:push-service',
  'urn:ads:platform:form-gateway',
  'urn:ads:platform:file-service',
];

// Each user who signs in through the Form App can apply, and gets the applicant's form updates.
const FORM_APPLICANT_ROLE_MAPPER = {
  name: 'form-applicant-role',
  protocol: 'openid-connect',
  protocolMapper: 'oidc-hardcoded-role-mapper',
  config: { role: 'urn:ads:platform:form-service.form-applicant' },
};

export const createFormAppPublicClientConfig = (id: string): ClientRepresentation => ({
  id,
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
    'post.logout.redirect.uris': `${environment.FORM_APP_HOST}/*`,
  },
  redirectUris: [`${environment.FORM_APP_HOST}/*`],
  webOrigins: [environment.FORM_APP_HOST],
  description: 'Client created by the platform team for the Form App. Please do not delete it.',
  protocolMappers: [...FORM_APP_AUDIENCES.map(audienceMapper), FORM_APPLICANT_ROLE_MAPPER],
});

export const FORM_ADMIN_APP_CLIENT_ID = 'urn:ads:platform:form-admin-app';
const FORM_ADMIN_APP_AUDIENCES = [
  'urn:ads:platform:form-service',
  'urn:ads:platform:cache-service',
  'urn:ads:platform:directory-service',
  'urn:ads:platform:comment-service',
  'urn:ads:platform:file-service',
  'urn:ads:platform:push-service',
  'urn:ads:platform:export-service',
  'urn:ads:platform:calendar-service',
  'urn:ads:platform:notification-service',
];

export const createFormAdminAppPublicClientConfig = (id: string): ClientRepresentation => ({
  id,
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
    'post.logout.redirect.uris': `${environment.FORM_ADMIN_APP_HOST}/auth/callback*`,
  },
  redirectUris: [
    `${environment.FORM_ADMIN_APP_HOST}/auth/callback*`,
    `${environment.FORM_ADMIN_APP_HOST}/silent-check-sso.html`,
  ],
  webOrigins: [environment.FORM_ADMIN_APP_HOST],
  description: 'Client created by the platform team for the Form Admin App. Please do not delete it.',
  protocolMappers: FORM_ADMIN_APP_AUDIENCES.map(audienceMapper),
});

// The Form App and Form Admin App clients of a new realm. An app whose host setting is empty gets no client.
export const createFormAppClientConfigs = (): { clients: ClientRepresentation[]; missingHosts: string[] } => {
  const apps = [
    { setting: 'FORM_APP_HOST', host: environment.FORM_APP_HOST, create: createFormAppPublicClientConfig },
    {
      setting: 'FORM_ADMIN_APP_HOST',
      host: environment.FORM_ADMIN_APP_HOST,
      create: createFormAdminAppPublicClientConfig,
    },
  ];
  return {
    clients: apps.filter(({ host }) => host).map(({ create }) => create(uuidv4())),
    missingHosts: apps.filter(({ host }) => !host).map(({ setting }) => setting),
  };
};

export const createSubscriberAppPublicClientConfig = (id: string): ClientRepresentation => {
  const config: ClientRepresentation = {
    id,
    clientId: environment.SUBSCRIBER_APP_CLIENT_ID,
    publicClient: true,
    directAccessGrantsEnabled: false,
    redirectUris: [`${environment.SUBSCRIBER_APP_HOST}/*`],
    webOrigins: [environment.SUBSCRIBER_APP_HOST],
    description: 'Client created by platform team to support the subscriber app. Please do not delete it',
  };

  return config;
};

export const createApiAppPublicClientConfig = (id: string): ClientRepresentation => {
  const config: ClientRepresentation = {
    id,
    clientId: 'api-app-client',
    enabled: false,
    publicClient: true,
    directAccessGrantsEnabled: false,
    redirectUris: [`${environment.API_APP_HOST}/*`],
    webOrigins: [environment.API_APP_HOST],
    description:
      'Platform configured client for ADSP API site. Enable for easy authorization via openId (OAuth2, authorization_code) from the ADSP API site',
  };

  return config;
};

export const ADSP_CLI_ADMIN_CLIENT_SCOPE_NAME = 'adsp-cli-admin';

export const createAdspCliPublicClientConfig = (id: string): ClientRepresentation => {
  const config: ClientRepresentation = {
    id,
    clientId: 'adsp-cli',
    enabled: true,
    publicClient: true,
    standardFlowEnabled: true,
    implicitFlowEnabled: false,
    directAccessGrantsEnabled: false,
    serviceAccountsEnabled: false,
    consentRequired: true,
    fullScopeAllowed: false,
    attributes: {
      'pkce.code.challenge.method': 'S256',
    },
    redirectUris: ['http://localhost:3000/callback', 'urn:ietf:wg:oauth:2.0:oob'],
    webOrigins: ['http://localhost:3000'],
    // Keycloak's client `description` column is capped at 255 chars — keep this short; the full rationale
    // lives in ADSP_CLI_CLIENT_SCOPE_MAPPINGS's doc comment and libs/adsp-cli/README.md, not here.
    description:
      'Public client for @abgov/adsp-cli and @abgov/nx-adsp. PKCE-only, consent required. Scope restricted to ' +
      'configuration-admin/agent-user via clientScopeMappings in keycloak.ts; optional adsp-cli-admin scope is ' +
      'for nx-adsp provisioning use only.',
  };

  return config;
};

/**
 * The OIDC scope object itself — assigned to the adsp-cli client as an OPTIONAL scope by keycloak.ts's
 * createAdspCliAdminScope, so it is only included in a token when a login request explicitly asks for it
 * (scope=... adsp-cli-admin), with its own consent-screen line.
 * Requesting it doesn't grant manage-clients/manage-users to a user who doesn't already have them — it only makes
 * an existing grant visible/usable through this client. ClientScopeRepresentation has no field for role scope
 * mappings; that's wired up separately in keycloak.ts's grantAdspCliAdminScopeMapping after realm creation.
 */
export const createAdspCliAdminClientScopeConfig = (): ClientScopeRepresentation => ({
  name: ADSP_CLI_ADMIN_CLIENT_SCOPE_NAME,
  protocol: 'openid-connect',
  // Keycloak attribute values are also length-limited — keep consent.screen.text short (it's shown to end
  // users verbatim), full rationale is in this function's own doc comment above.
  attributes: {
    'display.on.consent.screen': 'true',
    'consent.screen.text':
      'Manage OAuth clients and role assignments in this realm. Used by @abgov/nx-adsp to register new ' +
      "services' Keycloak clients. Only takes effect if you already have Keycloak realm-management rights.",
    'include.in.token.scope': 'true',
  },
});

/**
 * The roles adsp-cli's human users are expected to already have:
 * - configuration-admin, bundled into the tenant-admin composite. ConfigurationEntity.canAccess()
 *   (apps/configuration-service/src/configuration/model/configuration.ts) also accepts configuration-reader/
 *   configured-service (configuration-service's own roles) and directory-service's resource-resolver /
 *   export-service's export-job — but those last four exist for OTHER platform services' own machine/
 *   service-account callers reading configuration for their own purposes, not for a human logging in via
 *   adsp-cli's browser flow. adsp-cli never calls export-service at all, and its one directory-service call
 *   (getServiceUrls) is unauthenticated (no Bearer token, see directory.ts) — so scope-mapping those roles would
 *   grant nothing this client ever uses.
 * - agent-user on agent-service — required by @abgov/nx-adsp's "consult the ADSP agent" generator feature
 *   (apps/agent-service/src/agent/router.ts's onIoConnection socket-connection gate); adsp-cli itself doesn't use
 *   agent-service, this is here for that shared-client consumer.
 * Used as the adsp-cli client's clientScopeMappings in keycloak.ts so its tokens can only ever carry these two
 * roles, never the rest of a user's role set. Also used for the CI client's service account role grants
 * (see createAdspCliCiClientConfig / grantCiClientServiceAccountRoles in keycloak.ts).
 */
export const ADSP_CLI_CLIENT_SCOPE_MAPPINGS = [
  { client: 'urn:ads:platform:configuration-service', roles: ['configuration-admin'] },
  { client: 'urn:ads:platform:agent-service', roles: ['agent-user'] },
  { client: 'urn:ads:platform:directory-service', roles: ['directory-admin'] },
];

export const ADSP_MCP_CLIENT_ID = 'urn:ads:platform:adsp-mcp';

export const createAdspMcpPublicClientConfig = (id: string): ClientRepresentation => ({
  id,
  clientId: ADSP_MCP_CLIENT_ID,
  enabled: true,
  publicClient: true,
  standardFlowEnabled: true,
  implicitFlowEnabled: false,
  directAccessGrantsEnabled: false,
  serviceAccountsEnabled: false,
  consentRequired: true,
  fullScopeAllowed: true,
  attributes: {
    'pkce.code.challenge.method': 'S256',
    // ADSP_MCP_CLIENT_ID configured to expect these lifespans in seconds.
    // instead of using the realm settings
    'access.token.lifespan': '600',
    // The MCP server signs in with offline_access; an offline session unused for 10 hours ends.
    'client.offline.session.idle.timeout': '36000',
  },
  // Only the hosted MCP server signs in here; loopback URIs would let any local process obtain the same token.
  redirectUris: environment.MCP_SERVER_CALLBACK_URLS,
  webOrigins: [],
  description:
    'Public client for the hosted ADSP SDK MCP server signing in to tenant realms. PKCE-only, consent required. ' +
    'Scope restricted to configuration-admin via clientScopeMappings.',
});

// clean-code-ignore: RULE-19 constants only; covered by keycloak.spec.ts and tenant-admin-role-backfill.spec.ts
export const TENANT_METRICS_GATEWAY_CLIENT_ID = 'urn:ads:platform:tenant-metrics-gateway';
export const TENANT_METRICS_VIEWER_ROLE = 'tenant-metrics-viewer';

/**
 * The tenant metrics gateway checks this role, through the memberships endpoint, before it shows a user a tenant's
 * usage charts. The gateway doesn't register itself as a service, so new realms get its client and role from here.
 */
export const TENANT_METRICS_GATEWAY_SERVICE_CLIENT: { serviceId: AdspId; roles: ServiceRole[] } = {
  serviceId: AdspId.parse(TENANT_METRICS_GATEWAY_CLIENT_ID),
  roles: [
    {
      role: TENANT_METRICS_VIEWER_ROLE,
      description: 'Tenant metrics viewer role that allows viewing usage charts of the tenant in tenant Grafana.',
      inTenantAdmin: true,
    },
  ],
};

export const ADSP_CLI_CI_CLIENT_ID = 'adsp-cli-ci';

export const MASTER_REALM = 'master';

// Keycloak has one retention (eventsExpiration, in seconds) for both user and admin events, so it has to cover the
// longer admin event minimum of 90 days (user events need 30).
export const EVENTS_RETENTION_DAYS = 90;
const SECONDS_PER_DAY = 24 * 60 * 60;

/**
 * Security baseline of a new tenant realm: user and admin event logging with minimum retention, and brute force
 * detection with temporary lockout.
 */
export const createRealmSecurityConfig = (): RealmRepresentation => ({
  eventsEnabled: true,
  eventsExpiration: EVENTS_RETENTION_DAYS * SECONDS_PER_DAY,
  adminEventsEnabled: true,
  adminEventsDetailsEnabled: true,
  bruteForceProtected: true,
  permanentLockout: false,
  failureFactor: 5,
  waitIncrementSeconds: 60,
  maxFailureWaitSeconds: 3600,
  maxDeltaTimeSeconds: 86400,
  minimumQuickLoginWaitSeconds: 60,
  quickLoginCheckMilliSeconds: 1000,
});

/**
 * Roles on a tenant realm's `<realm>-realm` client in master that the client secret rotation notice job reads with. A
 * `<prefix><realm>` optional client scope in master holds exactly these, so the job's token for one realm carries
 * them and nothing else: no user, identity provider or realm-settings access. It reads the realm's policy and clients
 * and records the "notice sent" markers on them.
 */
export const ROTATION_NOTICE_JOB_REALM_ROLES = ['view-realm', 'view-clients', 'query-clients', 'manage-clients'];

/**
 * Roles on a tenant realm's `<realm>-realm` client that the membership reader's `<prefix><realm>` scope holds. It reads
 * users and their roles, and looks up a client by its client ID for that client's effective roles. The lookup needs
 * view-clients: Keycloak lists only the clients the caller may view, so with query-clients alone it finds none.
 */
export const MEMBERSHIP_READER_REALM_ROLES = ['view-users', 'view-clients'];

/**
 * Roles on a realm's `<realm>-realm` client that the realm permissions monitor's `<prefix><realm>` scope holds. It
 * reads users, groups and clients, and needs view-realm for the realm roles, their holders and the realm's default role.
 */
export const REALM_PERMISSIONS_MONITOR_REALM_ROLES = ['view-users', 'view-clients', 'view-realm'];

/**
 * Roles on a tenant realm's `<realm>-realm` client that the unified workspace registrar's `<prefix><realm>` scope
 * holds: enough to create an initial access token for registering a client in the realm.
 */
export const WORKSPACE_REGISTRAR_REALM_ROLES = ['manage-clients'];

export const TENANT_REALM_ADMIN_SETUP_SCOPE = setupScope;

const forRealm = (template: string, realm: string) => template.replace(/\{realm\}/g, realm);

const instantiate = (
  { name, clientRoles, realmRoles }: ScopeTemplate,
  realm: string,
  clientId: string,
): ScopeDefinition => ({
  name: forRealm(name, realm),
  attachTo: clientId,
  clientRoles: clientRoles.map(({ client, roles }) => ({ client: forRealm(client, realm), roles })),
  realmRoles,
});

// The named predefined scopes for one realm, so a token carries that realm's roles only.
export const createTenantRealmAdminScopes = (
  scopeNames: string[],
  realm: string,
  clientId: string,
): ScopeDefinition[] =>
  scopeNames.map((scopeName) => {
    const scope = scopes.find(({ name }) => name === scopeName);
    if (!scope) {
      throw new Error(`Scope '${scopeName}' isn't defined.`);
    }
    return instantiate(scope, realm, clientId);
  });

// Every predefined scope of one realm, e.g. to delete them all when the realm is deleted.
export const createAllTenantRealmAdminScopes = (realm: string, clientId: string): ScopeDefinition[] =>
  scopes.map((scope) => instantiate(scope, realm, clientId));

export const createRealmScopeConfig = (name: string) => ({
  name,
  protocol: 'openid-connect',
  attributes: { 'include.in.token.scope': 'false', 'display.on.consent.screen': 'false' },
});

/**
 * Roles granted to the adsp-cli-ci service account. agent-user is intentionally omitted:
 * agent-service is for interactive (human-in-the-loop) use and has no value in a non-interactive
 * CI pipeline. manage-clients and manage-users (from realm-management) are included so the service
 * account can perform automated provisioning workflows (registering Keycloak clients, assigning
 * roles) when the tenant enables this client.
 */
export const ADSP_CLI_CI_CLIENT_SCOPE_MAPPINGS = [
  { client: 'urn:ads:platform:configuration-service', roles: ['configuration-admin'] },
  { client: 'realm-management', roles: ['manage-clients', 'manage-users'] },
];

/**
 * Confidential client for CI environments — client credentials grant only. Bootstrapped disabled
 * so tenants must consciously enable it and set a secret before it can be used. Service account
 * roles (configuration-admin, see ADSP_CLI_CI_CLIENT_SCOPE_MAPPINGS) are granted separately in
 * keycloak.ts's grantCiClientServiceAccountRoles after realm creation.
 */
export const createAdspCliCiClientConfig = (id: string): ClientRepresentation => ({
  id,
  clientId: ADSP_CLI_CI_CLIENT_ID,
  enabled: false,
  publicClient: false,
  standardFlowEnabled: false,
  implicitFlowEnabled: false,
  directAccessGrantsEnabled: false,
  serviceAccountsEnabled: true,
  fullScopeAllowed: false,
  description:
    'Confidential client for @abgov/adsp-cli CI use (client credentials grant). ' +
    'Bootstrapped disabled — enable and configure a secret via the tenant admin console to use.',
});
