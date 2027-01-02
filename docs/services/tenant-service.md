---
layout: page
title: Tenant service
parent: Services
---

# Tenant service

Tenant service provides the infrastructure for multi-tenancy in ADSP. It provides the APIs that allow for operations like creation of new tenants and lookup of tenants.

Tenant users and applications do not need to interact with tenant service directly.

## Client roles

client `urn:ads:platform:tenant-service`

| name                        | description                                                                                                                                                                                   |
| :-------------------------- | :-------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| tenant-admin                | Administrator role for tenant service. This role grants a user access to tenant administration. It is also a composite role that includes roles for configuration of other platform services. |
| platform-service            | Service role for backend services that read tenants.                                                                                                                                          |
| application-registry-reader | Service role for the ADSP Proxy to read all application registrations. It applies only to core service accounts.                                                                              |
| realm-permissions-report-reader | Core role that grants access to the [realm permissions reports](#realm-permissions-monitor) in the platform tenant. The reports list users with their emails. |

Tenant service also checks two core realm roles. They are realm roles of the `core` realm, not client roles, and are not registered by tenant service:

| name                 | description                                                                                                                                                                     |
| :------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| tenant-service-admin | Platform administrator role. Allows creating tenants for any administrator or with an existing realm, renaming tenants, archiving and restoring tenants, and searching tenants by status. |
| tenant-purge         | Allows a `tenant-service-admin` to permanently delete (purge) an archived tenant.                                                                                               |

No API operation checks the `platform-service` role: any authenticated core user or service account can read tenants. Services usually read tenants through the `tenantService` of the [Node.js SDK](../platform/platform-node-sdk.md) instead of calling the API.

## Tenancy

Tenant service manages the tenants themselves, so it doesn't use the `tenantId` query parameter of other services. Which tenants a request can see depends on who makes it:

- **Tenant users and service accounts** (with a token from a tenant realm) only find and retrieve their own tenant. `GET /api/tenant/v2/tenants` returns only their tenant, and `GET /api/tenant/v2/tenants/{id}` responds `403` for any other tenant ID.
- **Core users and service accounts** (with a token from the `core` realm) can find and retrieve any tenant. Creating, renaming, archiving, and restoring tenants require a core user with the roles above; tenant users are rejected even if they hold a role with the same name.
- **Anonymous requests** can search `GET /api/tenant/v2/tenants` by `name` or `realm`. Results don't include the administrator email. This is how applications resolve a tenant name to its realm before a user signs in.
- **Deprecated v1 lookups** (`GET /api/tenant/v1/{id}`, `GET /api/tenant/v1/realm/{realm}`, `POST /api/tenant/v1/email`, `POST /api/tenant/v1/name`) follow the same rule: tenant users only find their own tenant and get `404` for any other. Use the v2 endpoints instead.

Search results only include `active` tenants, unless a `status` filter is given or the user is a core `tenant-service-admin`, who finds tenants of every status without a filter. A tenant that is still `provisioning` can be retrieved by ID, but other users don't find it by search.

`status` takes one or more comma-separated statuses (`provisioning`, `active`, `archived`) and returns tenants with any of them, for example `status=active,provisioning`, or `status=provisioning,active,archived` for all tenants. Whitespace around values is trimmed and duplicates are ignored; an unknown or empty value, or a repeated `status` parameter, responds `400`. Any `status` filter requires a core `tenant-service-admin`. Tenants created before status was stored count as `active`.

## API overview

All endpoints are under `https://tenant-service.adsp.alberta.ca`. See the [API documentation](https://api.adsp.alberta.ca) for request and response schemas. Role checks in this API respond `401`, not `403`, when the user lacks the role.

| Endpoint                                   | Purpose                                                                                                          | Required role                                                                 |
| :----------------------------------------- | :--------------------------------------------------------------------------------------------------------------- | :---------------------------------------------------------------------------- |
| `GET /api/tenant/v2/tenants`               | Search for active tenants by name, realm, or administrator email; a core `tenant-service-admin` finds tenants of every status. `status` finds tenants of one or more comma-separated statuses, e.g. `status=active,provisioning`. | None; anonymous with `name` or `realm`. `status`: core `tenant-service-admin` |
| `POST /api/tenant/v2/tenants`              | Create a tenant.                                                                                                 | Any core user                                                                 |
| `GET /api/tenant/v2/tenants/{id}`          | Retrieve a tenant.                                                                                               | Any authenticated user; tenant users only their own tenant                    |
| `PATCH /api/tenant/v2/tenants/{id}/name`   | Rename a tenant. Rate limited.                                                                                   | core `tenant-service-admin`                                                   |
| `DELETE /api/tenant/v2/tenants/{id}`       | Archive a tenant and disable its realm. With `?purge=true`, permanently delete an archived tenant and its realm. | core `tenant-service-admin`; purge also requires core `tenant-purge`          |
| `POST /api/tenant/v2/tenants/{id}/restore` | Restore an archived tenant and enable its realm.                                                                 | core `tenant-service-admin`                                                   |
| `POST /api/tenant/v2/workspace-registrations` | Register the workspace's token handler client in every active tenant that doesn't have it yet (backfill and repair; new tenants get it when created). Skips registered tenants, so it's safe to repeat. Only when the workspace client and unified workspace registrar are configured. | core `tenant-service-admin` |

The following `/api/tenant/v1` endpoints are deprecated. They are documented in the API documentation so that existing callers can find their replacements:

| Deprecated endpoint                   | Required role               | Replacement                                     |
| :------------------------------------ | :-------------------------- | :---------------------------------------------- |
| `POST /api/tenant/v1`                 | Any core user               | `POST /api/tenant/v2/tenants`                   |
| `GET /api/tenant/v1/{id}`             | Any authenticated user      | `GET /api/tenant/v2/tenants/{id}`               |
| `DELETE /api/tenant/v1?realm={realm}` | core `tenant-service-admin` | `DELETE /api/tenant/v2/tenants/{id}`            |
| `GET /api/tenant/v1/realm/{realm}`    | Any authenticated user      | `GET /api/tenant/v2/tenants?realm={realm}`      |
| `POST /api/tenant/v1/email`           | Any authenticated user      | `GET /api/tenant/v2/tenants?adminEmail={email}` |
| `POST /api/tenant/v1/name`            | Any authenticated user      | `GET /api/tenant/v2/tenants?name={name}`        |
| `GET /api/tenant/v1/realm/roles`      | `tenant-admin`              | None                                            |

These `/api/tenant/v1` endpoints are not deprecated. They are internal endpoints used by the tenant admin app, and are rate limited:

| Endpoint                              | Purpose                                                                | Required role  |
| :------------------------------------ | :--------------------------------------------------------------------- | :------------- |
| `GET /api/tenant/v1/user/id`          | Look up the ID of a user by email in a realm.                          | `tenant-admin` |
| `GET /api/tenant/v1/user/default-idp` | Check if a core realm user is linked to the default identity provider. | `tenant-admin` |
| `DELETE /api/tenant/v1/user/idp`      | Remove the link between a user and an identity provider.               | `tenant-admin` |

## Concepts

### Tenant

A tenant represents a team or program area using ADSP. Its ID is a URN, for example `urn:ads:platform:tenant-service:v2:/tenants/61f2e3a8c9b1d2e3f4a5b6c7`; endpoints that take `{id}` use only the last segment. Other platform services store this ID on their records to isolate tenant data. Each tenant has a unique name (compared ignoring case), an administrator email, and a status:

- `provisioning`: the tenant was created and its realm is still being set up. `POST /api/tenant/v2/tenants` responds `202` with this status. If provisioning fails, the tenant is removed. If it stops part way, for example because the service restarted, a recovery job removes the tenant and any partly created realm once it has been `provisioning` for 30 minutes, so the name can be used again. The same job removes a tenant whose provisioning failed but whose partly created realm couldn't be removed at the time.
- `active`: the tenant and its realm are ready.
- `archived`: the tenant was deleted with `DELETE /api/tenant/v2/tenants/{id}`. Its realm is disabled and it is excluded from searches, unless `status` includes `archived` or the search is by a core `tenant-service-admin`. The tenant is retained until an archived tenant is purged with `DELETE /api/tenant/v2/tenants/{id}?purge=true`, or it can be restored. If the realm can't be deleted during a purge, the tenant stays archived so the purge can be tried again.

A user can create tenants up to the per-user creation limit (`TENANT_CREATION_LIMIT_PER_USER`, three by default), unless they have `tenant-service-admin`.

### Realm

Each tenant has its own Keycloak realm, which signs the access tokens of the tenant's users and service accounts. Platform services read the token issuer to work out which tenant a request is for. A new realm is created when a tenant is created, with the administrator given the `tenant-admin` role and clients for the platform apps and services. A `tenant-service-admin` can instead associate a tenant with an existing realm. Archiving a tenant disables its realm, so users can no longer sign in, but doesn't delete it. A realm is only deleted when its tenant is purged.

The `tenant-admin` role is a composite role. In a new realm it includes the client roles that platform services register as part of it, and the `tenant-metrics-viewer` role of the bearer-only `urn:ads:platform:tenant-metrics-gateway` client, which allows viewing the tenant's usage metrics. A role registered later only reaches realms created after it, so add it to the existing realms with the script below.

#### Add a tenant-admin role to existing realms

`tools/keycloak/backfill-tenant-admin-role.mjs` adds a service's bearer-only client, a client role, and the role's entry in `tenant-admin` to each tenant realm, where they are missing. It never changes or removes existing clients or roles, so it's safe to re-run.

1. **Dry run.** From the repository root:

   ```bash
   node tools/keycloak/backfill-tenant-admin-role.mjs --url <keycloak-root-url> --client-id <admin-client-id> \
     --service urn:ads:platform:tenant-metrics-gateway --role tenant-metrics-viewer \
     --description 'Tenant metrics viewer role that allows viewing usage charts of the tenant in tenant Grafana.'
   ```

   The URL has no `/auth`. Use the description that new realms get, so all realms match. The admin client is a `master` realm client with `view-realm`, `view-clients` and `manage-clients` on every tenant realm; `tenant-realm-admin` doesn't work, because its roles are trimmed. Instead of `--client-secret` you can set `KEYCLOAK_ADMIN_CLIENT_SECRET`. Instead of a client you can set `KEYCLOAK_ADMIN_TOKEN` to an admin access token, such as a tenant administrator's own token, which only works for their realm (`--realms <realm>`). Each realm is reported as would be added or updated, with what it's missing (`client`, `role`, `tenant-admin`), or as already matching. Realms without the `urn:ads:platform:tenant-service` client and its `tenant-admin` role aren't tenant realms and are skipped. `master` and `core` are always skipped; `--exclude` skips more, and `--realms` processes only the realms listed.

2. **Try one realm** with `--realms <realm> --apply`. Sign in to that realm as a tenant administrator and check that the access token lists the role under `resource_access`, for example `resource_access["urn:ads:platform:tenant-metrics-gateway"].roles`.
3. **Apply to every realm** with `--apply`. A failed realm is reported with its reason and the others still run; the exit status is 1 if any failed. Fix the cause and re-run.
4. **Verify.** Run the dry run again. Every realm should be reported as already matching.

#### Security baseline for realms

A new realm is created with user and admin event logging on, event retention of 90 days, and brute-force protection: temporary lockout after 5 failed logins, a wait that grows by 60 seconds per further failure up to 60 minutes, failures forgotten after 24 hours, and no permanent lockout. Admin event details are also on for new realms.

`tools/keycloak/backfill-realm-security.mjs` brings existing tenant realms to the same baseline. It turns on user and admin events, raises event retention only when it is set below 90 days (unset retention is left alone), and turns on brute-force protection with the defaults above only where it is off. Realms that already have brute-force protection keep their thresholds. It is a dry run unless `--apply` is given, so it's safe to repeat.

1. **Set up a client.** Use `realm-security-backfill` with `tools/keycloak/setup-realm-scopes.mjs` (see [Realm permissions monitor](#realm-permissions-monitor) for the flow): a `master` realm client `tenant-realm-security-backfill`, with `kc-admin-api` as a default scope, and one `realm-security-backfill-<realm>` scope per tenant realm holding `view-realm`, `manage-realm` and `view-clients`. Delete the client and scopes once the backfill is done.
2. **Dry run.** Set `KEYCLOAK_ADMIN_CLIENT_SECRET` and run:

   ```bash
   node tools/keycloak/backfill-realm-security.mjs --url <keycloak-root-url> --client-id tenant-realm-security-backfill \
     --scope-prefix realm-security-backfill- --realms <realm-a,realm-b,...>
   ```

   With a per-realm scope, `--realms` is required. Each realm is reported as would update, with the settings that change, or as already matching.
3. **Try one realm** with `--realms <realm> --apply`, then check Realm settings > Security defenses > Brute force detection.
4. **Apply to every realm** with `--apply`. A failed realm is reported with its reason and the others still run; the exit status is 1 if any failed. Keycloak validates the whole realm on save, so a realm whose Client Session Max exceeds its SSO Session Max is rejected until its owner fixes the session settings.

### Tenant metrics

When `TENANT_METRICS_GATEWAY_URL` is set to the [tenant metrics gateway](tenant-metrics-gateway.md), creating a tenant also sets up its team and folder in tenant Grafana, where the tenant's users save their own copies of the shared dashboards. For a new realm this happens after the realm is created and before the tenant becomes `active`; for an existing realm, before the response. The response of `POST /api/tenant/v2/tenants` then includes `metricsUrl`, which opens the tenant's usage metrics once the tenant is `active`.

Tenant service calls `PUT /gateway/tenants/{id}` on the gateway with its own service account token. A failure is logged and doesn't stop the tenant being created; the gateway sets up every active tenant it's missing within minutes. Without the setting, tenants are created as before and the response has no `metricsUrl`.

### Realm permissions monitor

A nightly job, which runs more often in dev and uat, reviews who holds the roles of the `realm-management` client (such as `manage-users`, `manage-realm`, `manage-clients` and `realm-admin`) in every active tenant realm and the `core` realm. The `master` realm isn't reviewed. It finds holders by every route: directly, through a group or parent group, and through composite realm and client roles. It reports:

- **Users**, flagged as external when their email is missing or its domain isn't allowed (`gov.ab.ca` and its subdomains by default).
- **Service accounts**, flagged when they hold a role that isn't on the allow-list for the client and realm.
- **Groups** with a role, with their member counts.
- **The realm default role** (`default-roles-<realm>`), when it reaches a role, since every user inherits it.
- **Composite roles** that reach a role.

The job only reads Keycloak. It logs with the prefix `REALM-PERMISSIONS-MONITOR` and a `key=value` event, so a run can be followed step by step. Every line carries the `runId`, and every realm line also carries the `realm` and its `tenant` name:

| Event | Level | When |
| :---- | :---- | :--- |
| `run-started` | `info` | The run starts, with its `runId` and start time. |
| `run-step` | `info` | A run step completes: `read-rules`, `list-tenants` (active tenants and realms to check) and `check-realms` (checked and failed counts). |
| `realm-started` | `info` | A realm check starts, with its position in the run. |
| `realm-step` | `info` | A realm step completes, with its counts: `sign-in`, `list-clients`, `list-roles`, `read-default-role`, `resolve-roles`, `read-holders` and `evaluate`. |
| `realm-completed` | `info` | A realm check ends, with its status, finding counts by severity and duration. |
| `report-step` | `info` | A report step completes: `find-report-tenant`, `resolve-file-service` (the file service URL from the directory), `check-file-type`, `upload-md` and `upload-json` (each with the file service, tenant, file name, file ID and URN). |
| `report-stored` | `info` | Both report files are stored, with the file service, tenant and file names. |
| `run-completed` | `info` | The run ends, with totals, whether the report was stored and the duration. |
| `realm-excluded`, `realm-truncated` | `info`, `warn` | A realm is skipped by the rules, or has more clients than are scanned. |
| `run-skipped` | `warn` | The schedule fired while the previous run, named by its `runId` and step, was still going. |
| `realm-failed` | `error` | A realm can't be checked. Names the `step` it stopped in and the reason; the run goes on with the next realm. A Keycloak request that takes over 30 seconds fails. |
| `report-not-stored` | `error` | The report can't be stored. Names the `step`, the files already uploaded and the reason. |
| `run-failed` | `error` | The run stops, for example when tenants can't be read. Names the `runId`, the `step` and the reason. |

The job never throws to the scheduler; every failure is logged as one of the `error` events above.

Each finding is logged at `error` (which raises the tenant service error log alert), `warn` or `debug`. Log lines carry the Keycloak user ID and email domain, never the email or username. By default only these findings are errors: external users, service accounts holding a role that isn't allowed and a default role reaching a role. Internal users are listed at `info`, since every realm's administrator holds most of these roles.

Each run stores `realm-permissions-report-<yyyy-mm-dd>-<HHmm>.md`, for people, and `realm-permissions-report-<yyyy-mm-dd>-<HHmm>.json`, named for the run's start in Alberta time, in the tenant whose realm is `REALM_PERMISSIONS_REPORT_TENANT_REALM`, with the file type `realm-permissions-report` (protected B, kept 90 days after last access). Core users with the `realm-permissions-report-reader` role of `urn:ads:platform:tenant-service` can read them, as can file service administrators of that tenant. List them with `GET /file/v1/files?tenantId=<tenant ID>&criteria={"typeEquals":"realm-permissions-report"}`.

#### Rules

The rules are the core configuration `platform:realm-permissions-monitor`, read at the start of every run. Keys it sets override the defaults bundled with the service; `roleSeverity`, `principalSeverity` and `checks` are merged one key at a time. Severities are `error`, `warn`, `info` or `ignore`.

| Key | Default | Effect |
| :-- | :------ | :----- |
| `roleSeverity` | `error` for `realm-admin`, `manage-*` and `impersonation`, `warn` for `create-client` and `manage-events`, `info` for `view-*` and `query-users` | Severity of each `realm-management` role. `ignore` stops monitoring it. |
| `unlistedRoleSeverity` | `info` | Severity of a role not in `roleSeverity`. |
| `principalSeverity` | `externalUser: error`, `internalUser: info`, `serviceAccount: error`, `allowedServiceAccount: info`, `group: warn`, `defaultRole: error`, `compositeRole: warn` | Severity of each kind of finding. Except for external users, it's capped at the highest severity of the roles held. |
| `allowedEmailDomains`, `allowSubdomains` | `["gov.ab.ca"]`, `true` | Email domains of internal users. Domains match whole labels, so `evilgov.ab.ca` isn't allowed. |
| `allowedServiceAccounts` | `adsp-cli-ci` with `manage-clients` and `manage-users` in every realm | `{ clientId, realms, roles }` entries; `realms` can be `["*"]`. Other roles of the client are still reported. |
| `excludedRealms` | `[]` | Realms to skip. They are listed in the report. |
| `maxClientsPerRealm` | `500` | Clients scanned for composite roles per realm; a realm with more is reported as truncated. |
| `builtInClients` | Keycloak's built-in clients | Clients whose roles aren't scanned for composites. |
| `checks` | `defaultRoleAnyManagementRole: warn`, `unverifiedEmail: ignore`, `disabledUser: info` | Severity of the optional checks. |

An invalid configuration is logged as an error and the defaults are used.

#### Set up the monitor

The job runs in the job deployment when `REALM_PERMISSIONS_MONITOR_ENABLED` is `true`, on `REALM_PERMISSIONS_MONITOR_SCHEDULE` in Alberta time. The `managed` template sets it on the job deployment: midnight (`0 0 * * *`) by default, which is prod, every 15 minutes in dev and every 2 hours in uat (`.openshift/environments/<env>/tenant-management-api.env`). It isn't scheduled without `REALM_PERMISSIONS_MONITOR_CLIENT_SECRET`.

1. In the `master` realm, create the confidential client `tenant-realm-permissions-monitor` (`REALM_PERMISSIONS_MONITOR_CLIENT_ID`) with a service account. Turn **Full scope allowed** off and assign its service account the `admin` realm role. Add the `kc-admin-api` client scope as a **Default** scope (required by Keycloak 26.8.2 and later, otherwise the Admin REST API returns 401). Set its secret as `REALM_PERMISSIONS_MONITOR_CLIENT_SECRET`.
   New realms also get `kc-admin-api` as a **Default** scope on the `urn:ads:platform:tenant-admin-app` client when they are created, so the tenant owner's token can call the Admin REST API from the Access page.
2. Create its per-realm scopes, each holding `view-users`, `view-clients` and `view-realm` of one realm. New realms get theirs when they are created. For existing realms and `core`, run a dry run, then add `--apply`:

   ```bash
   node tools/keycloak/setup-realm-scopes.mjs --preset realm-permissions-monitor --url <keycloak-root-url> \
     --client-id tenant-client-secret-rotation-scope-admin
   ```

   A realm without its scope is reported as failed with `invalid_scope`.
3. Set `REALM_PERMISSIONS_REPORT_TENANT_REALM` to the realm of the platform tenant, and assign `realm-permissions-report-reader` to the people who review the reports in `core`. The tenant service account needs its own `platform-service` role to upload the reports.
4. Enable the job in one environment and review the first report. Add legitimate service accounts to `allowedServiceAccounts` before enabling it where alerts page someone.

## Events

Tenant service sends the following domain events under the `tenant-service` namespace. It doesn't consume events.

| Event                 | Description                                                                                                                                   |
| :-------------------- | :-------------------------------------------------------------------------------------------------------------------------------------------- |
| `tenant-created`      | A tenant was created, either with an existing realm or once its new realm was provisioned. The payload includes the `tenant` and `createdBy`. |
| `tenant-deleted`      | A tenant was permanently deleted (purged). The payload includes the `tenant` and `deletedBy`.                                                 |
| `tenant-archived`     | A tenant was archived. The payload includes the `tenant` and `archivedBy`.                                                                    |
| `tenant-restored`     | An archived tenant was restored. The payload includes the `tenant` and `restoredBy`.                                                          |
| `tenant-name-updated` | A tenant was renamed. The payload includes the updated `tenant` and `updatedBy`.                                                              |

## Audit actions

Tenant service records audit events in the `tenant-service` namespace of the [audit service](audit-service.md). Records are written to the affected tenant, with the tenant as the resource (`{ type: 'tenant', id: <tenant URN> }`) and the tenant name and realm in the metadata.

| action          | category       | severity | retention class | recorded when                                                                                                                              |
| :-------------- | :------------- | :------- | :-------------- | :----------------------------------------------------------------------------------------------------------------------------------------- |
| tenant.created  | administrative | info     | compliance      | A tenant is created with an existing realm, or a new realm is provisioned for it. A failed provisioning is recorded with `failure` status. |
| tenant.deleted  | administrative | critical | compliance      | A tenant is permanently deleted (purged).                                                                                                  |
| tenant.archived | administrative | warning  | compliance      | A tenant is archived and its realm disabled.                                                                                               |
| tenant.restored | administrative | warning  | compliance      | An archived tenant is restored and its realm enabled.                                                                                      |
| tenant.updated  | administrative | info     | compliance      | A tenant is renamed. The change set captures the name before and after.                                                                    |

`tenant.created` also records `clientId` in the metadata: the client the caller signed in through (the `azp` of their token). A tenant created through the MCP server has `urn:ads:platform:adsp-mcp-server`, and one created in the tenant admin app has `urn:ads:platform:tenant-admin-app`. A failure recorded by the service itself, such as by the provisioning recovery job, has no `clientId`.

Because the audit service resolves the tenant of each event, `tenant.deleted` is recorded before the realm and tenant are removed. If the removal does not fully succeed, a further `tenant.deleted` event is recorded with `failure` or `error` status; it cannot be stored if the tenant record itself was already removed.

Audit failures are logged by the SDK and do not roll back the tenant operation. The tenant service account requires the `audit-writer` role of `urn:ads:platform:audit-service`. Set `AUDIT_ENABLED=false` on tenant service to turn recording off; see [turn audit recording off](audit-service.md#turn-audit-recording-off).

## Usage metrics

When OpenTelemetry metrics export is configured (`OTEL_EXPORTER_OTLP_ENDPOINT`), tenant service reports this metric with the `tenant-service` meter. It exists so that tenant usage dashboards can show tenant names instead of tenant IDs, by joining it to other services' tenant metrics on `adsp_tenant_id`.

| metric           | type  | labels                               | value                                                                                                       |
| :--------------- | :---- | :----------------------------------- | :---------------------------------------------------------------------------------------------------------- |
| adsp.tenant.info | gauge | `adsp_tenant_id`, `adsp_tenant_name` | 1 for each tenant, including `provisioning` and `archived` tenants. In Prometheus it is `adsp_tenant_info`. |

`adsp_tenant_id` is the bare tenant ID (the last segment of the tenant URN), the same value other services put on their tenant metrics. The tenants are read from a list that each API instance refreshes every 15 minutes, so collecting the metric does not query the database, and a new or renamed tenant can take up to 15 minutes to appear; until then, instances can report both the old and the new name. After a refresh, the earlier series of a renamed or purged tenant is reported as 0 until the instance restarts. Every instance reports the same tenants, so take the maximum across instances, and then the highest value for each tenant with `topk by (adsp_tenant_id) (1, ...)`: it prefers the current name, keeps the last name of a purged tenant, and doesn't fail while instances disagree after a rename. If a refresh fails, the previous list is kept and the error is logged. The `tenant-management-api-job` Deployment, which runs the purge job, doesn't report it.

```promql
sum by (adsp_tenant_id) (max by (adsp_tenant_id, applicant, state) (adsp_form_drafts_outstanding))
  * on (adsp_tenant_id) group_left (adsp_tenant_name)
  topk by (adsp_tenant_id) (1, max by (adsp_tenant_id, adsp_tenant_name) (adsp_tenant_info))
```

In tenant Grafana, queries only return series of the tenants the user is granted, so the names of other tenants are not shown.

## Code examples

### Look up a tenant by name

Anonymous requests can look up a tenant by name, for example to find the realm for signing in. Include a bearer token to also get the administrator email.

```typescript
const tenantServiceUrl = 'https://tenant-service.adsp.alberta.ca';

const response = await fetch(`${tenantServiceUrl}/api/tenant/v2/tenants?name=${encodeURIComponent('My Tenant')}`);
const { results } = await response.json();
const [tenant] = results;
// tenant.id, tenant.realm, tenant.name, tenant.status
```

### Retrieve a tenant by ID

Tenant users can retrieve their own tenant. Core users can retrieve any tenant.

```typescript
const id = tenant.id.split('/').pop();

const response = await fetch(`${tenantServiceUrl}/api/tenant/v2/tenants/${id}`, {
  headers: { Authorization: `Bearer ${accessToken}` },
});
const { name, realm, adminEmail } = await response.json();
```

### Create a tenant

Any core user can create a tenant with a new realm, up to the per-user creation limit, and becomes its administrator. The response is `202` with `status: 'provisioning'`; search by name until the tenant is found, which means it is `active`.

```typescript
const response = await fetch(`${tenantServiceUrl}/api/tenant/v2/tenants`, {
  method: 'POST',
  headers: {
    Authorization: `Bearer ${accessToken}`,
    'Content-Type': 'application/json',
  },
  body: JSON.stringify({ name: 'My Tenant' }),
});
const { id, realm, status } = await response.json();
```
