import * as dotenv from 'dotenv';
import * as envalid from 'envalid';
import * as util from 'util';

dotenv.config();

// An app host becomes redirect URIs (<host>/*) and a web origin, so a trailing slash would break both.
const appHost = envalid.makeValidator<string>((value) => value.trim().replace(/\/+$/, ''));

// Keycloak redirect URIs must be exact; plain http is only allowed for a server run on localhost.
const callbackUrls = envalid.makeValidator<string[]>((value) => {
  const urls = value
    .split(',')
    .map((url) => url.trim())
    .filter(Boolean);
  for (const url of urls) {
    const { protocol, hostname } = new URL(url);
    if (url.includes('*') || !(protocol === 'https:' || (protocol === 'http:' && hostname === 'localhost'))) {
      throw new envalid.EnvError(`Invalid MCP server callback URL: ${url}`);
    }
  }
  return urls;
});

const wholeNumber = envalid.makeValidator<number>((value) => {
  const number = Number(value);
  if (value.trim() === '' || !Number.isInteger(number) || number < 0) {
    throw new envalid.EnvError(`Expected a whole number of 0 or more: ${value}`);
  }
  return number;
});

export const environment = envalid.cleanEnv(
  process.env,
  {
    ALLOW_SWAGGER_UI: envalid.bool({ default: false }),
    LOG_LEVEL: envalid.str({ default: 'debug' }),
    OTEL_EXPORTER_OTLP_ENDPOINT: envalid.str({ default: '' }),
    MONGO_USER: envalid.str({ default: '' }),
    MONGO_PASSWORD: envalid.str({ default: '' }),
    MONGO_URI: envalid.str({ default: 'mongodb://localhost:27017' }),
    MONGO_DB: envalid.str({ default: 'tenantDb' }),
    MONGO_TLS: envalid.bool({ default: false }),
    PORT: envalid.num({ default: 3333 }),
    KEYCLOAK_ROOT_URL: envalid.str({ default: 'https://access.adsp-dev.gov.ab.ca' }),
    KEYCLOAK_TENANT_REALM_ADMIN_CLIENT_ID: envalid.str({ default: 'tenant-realm-admin' }),
    KEYCLOAK_TENANT_REALM_ADMIN_CLIENT_SECRET: envalid.str({ default: '' }),
    // Request per-realm scopes for the tenant realm admin, so its tokens don't grow with every realm. Needs the setup
    // scope and the realm scopes in master before "Full scope allowed" is turned off on the client.
    KEYCLOAK_TENANT_REALM_ADMIN_SCOPED_ENABLED: envalid.bool({ default: false }),
    TENANT_WEB_APP_CLIENT_ID: envalid.str({ default: 'urn:ads:platform:tenant-admin-app' }),
    SUBSCRIBER_APP_CLIENT_ID: envalid.str({ default: 'urn:ads:platform:subscriber-app' }),
    TENANT_WEB_APP_HOST: envalid.str({ default: 'http://localhost:4200' }),
    SUBSCRIBER_APP_HOST: envalid.str({ default: 'http://localhost:4200' }),
    // Hosts of the Form App and Form Admin App, for the redirect URIs of their clients in new tenant realms. Without a
    // host, a new realm gets no client for that app, because a default host would let another site get its tokens.
    FORM_APP_HOST: appHost({ default: '', devDefault: 'http://localhost:4200' }),
    FORM_ADMIN_APP_HOST: appHost({ default: '', devDefault: 'http://localhost:4200' }),
    API_APP_HOST: envalid.str({ default: 'http://localhost:4200' }),
    // Comma separated. Production: only https://<public-url>/oauth/callback; dev and UAT also add the localhost one.
    // Deployed images set NODE_ENV=production, so there an unset value gives no redirect URIs, never a localhost one.
    MCP_SERVER_CALLBACK_URLS: callbackUrls({
      default: [],
      devDefault: ['http://localhost:3000/oauth/callback', 'http://localhost:3970/oauth/callback'],
    }),
    CLIENT_ID: envalid.str({ default: 'urn:ads:platform:tenant-service' }),
    CLIENT_SECRET: envalid.str({ default: '' }),
    APP_ENVIRONMENT: envalid.str({ default: 'dev' }),
    TRUSTED_PROXY: envalid.str({ default: 'uniquelocal' }),
    DIRECTORY_URL: envalid.str({ default: 'https://directory-service.adsp-dev.gov.ab.ca' }),
    TENANT_RETENTION_DAYS: envalid.num({ default: 30 }),
    // Tenants a user without tenant-service-admin may administer before self-service creation is refused; 0 turns it off.
    TENANT_CREATION_LIMIT_PER_USER: wholeNumber({ default: 3 }),
    // Link to the rotation runbook shown in notifications; set to an empty value to omit it from emails.
    CLIENT_SECRET_ROTATION_RUNBOOK_URL: envalid.str({
      default:
        'https://goa-dio.atlassian.net/wiki/spaces/ADSPA/pages/5230921156/Runbook+Client+secret+rotation+in+Keycloak+manual+steps',
    }),
    TENANT_PURGE_ENABLED: envalid.bool({ default: false }),
    TENANT_PURGE_SCHEDULE: envalid.str({ default: '0 2 * * *' }),
    TENANT_PROVISIONING_RECOVERY_ENABLED: envalid.bool({ default: false }),
    TENANT_PROVISIONING_RECOVERY_SCHEDULE: envalid.str({ default: '*/5 * * * *' }),
    // Longer than any provisioning takes, so the recovery job never removes a tenant that is still being set up.
    TENANT_PROVISIONING_STALE_MINUTES: envalid.num({ default: 30 }),
    // Under the pod's 30 s termination grace period, so shutdown finishes before the pod is killed.
    TENANT_PROVISIONING_SHUTDOWN_TIMEOUT_MS: envalid.num({ default: 20000 }),
    // Runs on one replica only. The service account holds only the rotation roles in the tenant realms.
    CLIENT_SECRET_ROTATION_NOTICE_JOB_ENABLED: envalid.bool({ default: false }),
    CLIENT_SECRET_ROTATION_NOTICE_JOB_SCHEDULE: envalid.str({ default: '0 15 * * *' }),
    CLIENT_SECRET_ROTATION_NOTICE_JOB_CLIENT_ID: envalid.str({ default: 'tenant-client-secret-rotation-notifier' }),
    CLIENT_SECRET_ROTATION_NOTICE_JOB_CLIENT_SECRET: envalid.str({ default: '' }),
    CLIENT_SECRET_ROTATION_NOTICE_JOB_SCOPE_PREFIX: envalid.str({ default: 'rotation-notice-' }),
    BROKER_SECRET_ROTATION_JOB_ENABLED: envalid.bool({ default: false }),
    // Daily at 05:00 Alberta time (America/Edmonton).
    BROKER_SECRET_ROTATION_JOB_SCHEDULE: envalid.str({ default: '0 5 * * *' }),
    // A broker secret this many days old or older is rotated; 0 rotates on every run.
    BROKER_SECRET_ROTATION_MAX_AGE_DAYS: wholeNumber({ default: 180 }),
    // Master client with "Full scope allowed" off that rotates the broker secrets. Its per-realm scopes are created by
    // the scope admin client below.
    SECRET_ROTATION_CLIENT_ID: envalid.str({ default: 'client-secret-rotation' }),
    SECRET_ROTATION_CLIENT_SECRET: envalid.str({ default: '' }),
    // Small master client (manage-clients and view-clients on master-realm) that only creates per-realm scopes: the
    // rotation notice, membership reader, workspace registrar and realm permissions monitor scopes of a new realm, and
    // the broker secret rotation scope when missing.
    CLIENT_SECRET_ROTATION_SCOPE_ADMIN_CLIENT_ID: envalid.str({ default: 'tenant-client-secret-rotation-scope-admin' }),
    CLIENT_SECRET_ROTATION_SCOPE_ADMIN_CLIENT_SECRET: envalid.str({ default: '' }),
    // Master client with full scope off that reads tenant memberships through per-realm view-users and view-clients
    // scopes. Without a secret, GET /api/tenant/v2/memberships isn't served.
    TENANT_MEMBERSHIP_READER_CLIENT_ID: envalid.str({ default: 'tenant-membership-reader' }),
    TENANT_MEMBERSHIP_READER_CLIENT_SECRET: envalid.str({ default: '' }),
    TENANT_MEMBERSHIP_READER_SCOPE_PREFIX: envalid.str({ default: 'membership-reader-' }),
    // Comma separated client IDs whose callers get fresh memberships instead of the 5-minute cached result, matched on
    // the token's azp. For callers that check access with it, such as the tenant metrics gateway.
    TENANT_MEMBERSHIP_CACHE_SKIP_CLIENTS: envalid.str({ default: '' }),
    // ID of the workspace's client in token handler's core configuration. With the registrar's secret, it's registered
    // in new tenant realms and by the workspace registrations backfill.
    TOKEN_HANDLER_UNIFIED_WORKSPACE_CLIENT_ID: envalid.str({ default: '' }),
    // Master realm service account that creates the initial access tokens for registering the workspace client.
    TENANT_UNIFIED_WORKSPACE_REGISTRAR_CLIENT_ID: envalid.str({ default: 'tenant-unified-workspace-registrar' }),
    TENANT_UNIFIED_WORKSPACE_REGISTRAR_CLIENT_SECRET: envalid.str({ default: '' }),
    TENANT_UNIFIED_WORKSPACE_REGISTRAR_SCOPE_PREFIX: envalid.str({ default: 'unified-workspace-registrar-' }),
    // The tenant metrics gateway. When set, a new tenant's team and folder in tenant Grafana are set up before it's
    // ready, and creating a tenant answers with its metrics link (metricsUrl).
    TENANT_METRICS_GATEWAY_URL: envalid.str({ default: '' }),
    // Nightly review of realm-management roles in the tenant realms and core. Runs on one replica only (the job pod).
    REALM_PERMISSIONS_MONITOR_ENABLED: envalid.bool({ default: false }),
    // Alberta time (America/Edmonton). Set per environment in OpenShift: every 15 minutes in dev, every 2 hours in uat,
    // midnight in prod.
    REALM_PERMISSIONS_MONITOR_SCHEDULE: envalid.str({ default: '0 0 * * *' }),
    // Master client with "Full scope allowed" off that reads each realm through its per-realm view-users, view-clients
    // and view-realm scope. Without a secret the job isn't scheduled.
    REALM_PERMISSIONS_MONITOR_CLIENT_ID: envalid.str({ default: 'tenant-realm-permissions-monitor' }),
    REALM_PERMISSIONS_MONITOR_CLIENT_SECRET: envalid.str({ default: '' }),
    REALM_PERMISSIONS_MONITOR_SCOPE_PREFIX: envalid.str({ default: 'realm-permissions-monitor-' }),
    // Realm of the tenant (the platform tenant) that stores the reports. Empty means reports are not stored.
    REALM_PERMISSIONS_REPORT_TENANT_REALM: envalid.str({ default: '' }),
  },
  {
    reporter: ({ errors }) => {
      if (Object.keys(errors).length !== 0) {
        console.error(`Invalidated env vars: ${util.inspect(errors)}`);
      }
    },
  },
);
