---
layout: page
title: Tenant metrics gateway
parent: Services
---

# Tenant metrics gateway

The tenant metrics gateway is the only way into tenant Grafana, where tenant users view usage charts of their tenants. It signs users in through the core realm, checks which tenants each user may view, and passes their requests on to Grafana as that user. Tenant applications don't call it; users reach it from a link, such as **Open usage dashboard** on the Reports page of the ADSP Unified Workspace, which opens `/gateway/open?tenant=<tenant>`.

## Client roles

client `urn:ads:platform:tenant-metrics-gateway`

| name                  | description                                                                                                                                                |
| :-------------------- | :--------------------------------------------------------------------------------------------------------------------------------------------------------- |
| tenant-metrics-viewer | Tenant metrics viewer role that allows viewing usage charts of the tenant in tenant Grafana. Included in `tenant-admin`, so tenant administrators have it. |

The role is in each tenant realm. Realms created before it existed get it with `tools/keycloak/backfill-tenant-admin-role.mjs`; see [Add a tenant-admin role to existing realms](tenant-service.md#add-a-tenant-admin-role-to-existing-realms).

## How it works

1. **Sign in.** A user without a session is sent to sign in to the core realm (authorization code flow with PKCE), usually without a prompt because of their GoA session. The session is kept in the gateway's Redis, encrypted. Grafana knows the user as `core:<subject>`, without an email.
2. **Grants.** The gateway reads the user's [tenant memberships](tenant-service.md) with their own core realm token, as `GET /api/tenant/v2/memberships?client=urn:ads:platform:tenant-metrics-gateway`, and grants each tenant where the user has `tenant-metrics-viewer`, including through `tenant-admin`. A member is the user's account in the tenant realm linked to their GoA Single Sign-On account, so a tenant shows up only after the user has signed in to it once.
3. **Grafana.** Requests from a user with at least one grant go to tenant Grafana with the auth proxy headers `X-WEBAUTH-USER`, `X-WEBAUTH-NAME` and `X-WEBAUTH-ROLE` (`Viewer`). Any `X-WEBAUTH-*`, `X-Grafana-*`, `X-Adsp-*`, `Authorization`, `X-Forwarded-User` or `X-Remote-User` header sent by the browser is removed first, for requests and WebSockets alike. Grafana's own sign-out link signs out of the gateway.
4. **Requests from elsewhere.** Requests that change something (`POST`, `PUT`, `PATCH`, `DELETE`) and WebSockets are accepted only from the gateway's own origin, by their `Origin` header (or `Referer` without one). The session cookie is `SameSite=Lax`, which still lets pages on sibling subdomains send requests with it. Sign-in, its callback and sign-out are limited to 100 requests per 5 minutes from one address.

Opening the dashboard for a tenant doesn't grant it. Grafana only shows a tenant's data through the tenant metrics filter, which allows the tenants in the user's grants. A browser refused access gets a no-access page that says to ask a tenant admin for `tenant-metrics-viewer`, with a link to sign out for someone signed in with another account.

### How long access lasts

| Event                                         | Effect                                                                                                                                                                               |
| :-------------------------------------------- | :----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Role removed, or user removed from the tenant | Gone at the next check: the first request after `RECHECK_SECONDS` (5 minutes) since the last check.                                                                                  |
| User stops using Grafana                      | Grants expire after `GRANT_TTL_SECONDS` (10 minutes) without a check.                                                                                                                |
| Sign out                                      | Immediate for tenant metrics: the session and grants are removed. It doesn't sign the user out of GoA or other apps, so opening tenant metrics again signs them in without a prompt. |
| Core realm session ended or user disabled     | The next token refresh fails, the session ends and the grants are removed.                                                                                                           |
| Tenant service or Keycloak unavailable        | Grants already given stay until they expire; the next request checks again. A user without unexpired grants gets a 503 response.                                                     |

Tenant service caches memberships for 5 minutes, except for callers in its `TENANT_MEMBERSHIP_CACHE_SKIP_CLIENTS` setting. Include the gateway's client there; otherwise a removed role can take up to 10 minutes to stop working.

## Endpoints

| Path                                 | Description                                                                                                                                                                                          |
| :----------------------------------- | :--------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /gateway/open?tenant=<tenant>`  | Open tenant Grafana at `DASHBOARD_PATH` for a tenant (ID or URN) the user has a grant for, or for all of them without `tenant`; a dashboard path gets `var-tenant`. Responds 403 for another tenant. |
| `GET /gateway/status`                | The signed-in user and their active grants, with the seconds each has left.                                                                                                                          |
| `GET /gateway/login?returnTo=<path>` | Sign in, then go to the path on the gateway.                                                                                                                                                         |
| `GET /gateway/logout`                | Sign out of tenant metrics only.                                                                                                                                                                     |
| `GET /gateway/health`                | Health check.                                                                                                                                                                                        |
| Any other path                       | Proxied to tenant Grafana for a signed-in user with a grant. Pages redirect to sign in; other requests respond 401, and 403 without a grant.                                                         |

## Grants for the tenant metrics filter

The tenant metrics filter reads the grants from the gateway's Redis for every Grafana query. They are one hash per user at `tmg:grants:<login>`, where the login is the `X-WEBAUTH-USER` value. Each field is a bare tenant ID, the value of the `adsp_tenant_id` metric label, and each value is JSON with `name`, `realm`, `checkedAt` and `expiresAt` (milliseconds since the epoch). A reader must ignore grants past `expiresAt`. Each check replaces the whole hash, and the key expires with the grants.

## Tenant teams and folders

Each tenant has a team and a folder in tenant Grafana, where its users save their own copies of the shared templates (CS-6055). The gateway administers them through Grafana's auth proxy as an organization Admin, `GRAFANA_ADMIN_LOGIN`:

- **Team and folder.** Team `tenant-<tenant ID>` and folder `tenant-<tenant ID>`, titled with the tenant's name. The folder's only permission is the team's Edit, so other tenants' users can't see it, and members can save dashboards there although they are Viewers.
- **New tenants.** Tenant service sets up a new tenant's team and folder before the tenant becomes active, when its `TENANT_METRICS_GATEWAY_URL` is set (see [tenant metrics](tenant-service.md#tenant-metrics)), and answers the tenant's creator with the metrics link. It calls `PUT /gateway/tenants/{tenant ID}` with `{ "name": "<tenant name>" }` and its own service account token; the gateway refuses any other client's token with 403. The call answers `{ tenantId, folderUrl, dashboardUrl }`, or 502 when tenant Grafana couldn't be updated. Setting up a tenant that has its team and folder changes nothing.
- **Members.** After each grant check, the gateway puts the user on the teams of their granted tenants and takes them off any other tenant's team.
- **Reconcile.** Every `TENANT_RECONCILE_SECONDS`, and at startup, one replica (a Redis lock, `tmg:lifecycle:lock`):
  - sets up the team and folder of every active tenant that's missing them: existing tenants, and a new tenant whose set-up failed;
  - removes members whose grants no longer include the tenant: the role was removed, or the user stopped using Grafana and their grants expired. They are added back when they next sign in with the role;
  - removes users' own permissions from the dashboards in tenant folders. Grafana gives a dashboard's creator Admin on it, which would let them keep opening it after leaving the tenant, so the team's folder permission is the only way in;
  - removes the team and folder of a tenant that tenant service no longer has (a 404 from tenant service for that tenant), with the dashboards in the folder. An archived tenant keeps them, and nothing is removed when the tenants can't be read, or when the tenant service address or the gateway's token can't be had.

A failure to update teams is logged and doesn't stop the user's request; the next check or reconcile tries again.

## Configuration

| Setting                                         | Description                                                                                                                                                   |
| :---------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `KEYCLOAK_ROOT_URL`                             | Keycloak root URL, without `/auth`.                                                                                                                           |
| `DIRECTORY_URL`                                 | Directory service URL.                                                                                                                                        |
| `CLIENT_ID`                                     | The gateway's client in the core realm. Default `urn:ads:platform:tenant-metrics-gateway`.                                                                    |
| `CLIENT_SECRET`                                 | Secret of that client.                                                                                                                                        |
| `GATEWAY_URL`                                   | Public URL of the gateway. It must match the address in users' browsers: other origins can't send Grafana's queries.                                          |
| `CORE_IDP_HINT`                                 | Identity provider of the core realm to send users to, such as `goa-ad`, skipping the core realm's sign-in choices. Empty by default, which shows the choices. |
| `GRAFANA_URL`                                   | Tenant Grafana, reachable only from the gateway.                                                                                                              |
| `DASHBOARD_PATH`                                | Where `/gateway/open` lands in tenant Grafana, with `var-tenant` for each tenant. Default `/d/adsp-tenant-usage-overview`, the Tenant Usage Overview.         |
| `SESSION_SECRET`, `STORE_SECRET`, `SECRET_SALT` | Required, at least 16 characters each; the gateway doesn't start without them. Changing one ends current sessions; users sign in again.                       |
| `SESSION_IDLE_SECONDS`                          | A session ends after this long without a request. Default 1800.                                                                                               |
| `RECHECK_SECONDS`                               | Grants are checked again on the first request after this long. Default 300.                                                                                   |
| `GRANT_TTL_SECONDS`                             | Grants expire after this long without a check. Default 600; must be longer than `RECHECK_SECONDS`.                                                            |
| `GRAFANA_ADMIN_LOGIN`                           | The Grafana login the gateway administers tenant teams and folders as, an organization Admin through the auth proxy. Default `adsp:tenant-metrics-gateway`.   |
| `TENANT_RECONCILE_SECONDS`                      | How often tenant teams and folders are reconciled. Default 300; 0 turns the reconcile off.                                                                    |
| `REDIS_HOST`, `REDIS_PORT`, `REDIS_PASSWORD`    | The gateway's Redis.                                                                                                                                          |

### Core realm client

The gateway's client in the core realm, `urn:ads:platform:tenant-metrics-gateway`, is set up once per environment:

- Client authentication on, standard flow on, service accounts on (for the platform service directory); other flows off.
- PKCE code challenge method `S256`.
- Valid redirect URI `<GATEWAY_URL>/gateway/callback`.
- An audience mapper for `urn:ads:platform:tenant-service` in the access token, so tenant service accepts the user's token for memberships.

### Redis

The gateway's Redis holds the sessions and grants. Like other services' Redis, it isn't applied by Delivery CI: apply the `component=database` objects of `.openshift/managed/tenant-metrics-gateway.yml` once per environment, with the network policy `.openshift/network/tenant-metrics-gateway-redis.yml`, so that only the gateway (and the tenant metrics filter) can connect to it. Redis keeps no volume; after a restart users sign in again without a prompt and their grants are checked again.

### Tenant Grafana

Grafana trusts the gateway's headers, so it must accept requests only from the gateway. Its auth proxy uses `X-WEBAUTH-USER` as the user name, with `Name:X-WEBAUTH-NAME Role:X-WEBAUTH-ROLE` as headers, signs users up automatically as Viewers, and has its root URL set to `GATEWAY_URL`. Names are sent as printable ASCII, so accented letters lose their accents.
