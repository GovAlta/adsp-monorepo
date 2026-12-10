---
layout: page
title: Token handler
parent: Services
---

# Token handler
ADSP Token Handler provides the token handler pattern as a service. In the token handler pattern, a backend component acts as a confidential client (relying party) to authenticate end users, stores tokens in sessions, and adds the access token to API requests. This keeps tokens out of the frontend, but requires session management and secure use of cookies.

Token handlers are often implemented in Backend for Frontends (BFFs), but the ADSP implementation provides the capability generically so that light frontend applications can be delivered without a dedicated BFF.

## Client roles
client `urn:ads:platform:token-handler`

| name | description |
|:-|:-|
| token-handler-admin | Administrator role for token handler allowed to register clients. |

## Tenancy

- **Administration endpoints.** The client endpoints that take a bearer token act on the tenant of the token, and need the `token-handler-admin` role in that tenant. Only tokens from tenant realms are accepted; core (platform) tokens respond 401, and there is no `tenantId` parameter.
- **Sign in.** The sign in endpoint is anonymous, so the tenant is given by the `X-ADSP-TENANT` header (for example set by the app's reverse proxy) or the `tenant` query parameter, as a tenant name or tenant URN. The header is used if both are set. The tenant is kept in the session, so the callback uses the tenant that sign in was started with, unless the header is set. Without a tenant, sign in responds 400, and an unknown tenant responds 404.
- **Sessions and targets.** After sign in, the session belongs to the tenant of the client that the user signed in with. Session information, logout, and target requests use that session; they take no tenant parameter.
- **Platform and tenant clients.** A tenant has its own clients and the clients of the core configuration. When both have a client with the same ID, the core client is used, so a tenant cannot change or replace it. Each tenant registers core clients separately, in its own realm. See [Core (platform) clients](#core-platform-clients).
- **Isolation.** A client ID that is not configured for the tenant or in the core configuration responds 404. A target ID that is not a target of the session's client responds 404.

## API overview

The API is under `/token-handler/v1` on the token handler host; the examples use `https://token-handler.example.ca` as a placeholder for it. Frontend applications call the browser endpoints through a reverse proxy on their own site (see [Reverse proxy](#reverse-proxy)), not at this URL. See the [API documentation](https://api.adsp.alberta.ca) for request and response schemas.

| Endpoint | Purpose | Access |
| :- | :- | :- |
| `GET /token-handler/v1/clients` | List the clients of the tenant and the core configuration, with their registration status. | `token-handler-admin` |
| `GET /token-handler/v1/clients/{clientId}` | Get a client and its registration. | `token-handler-admin` |
| `POST /token-handler/v1/clients/{clientId}` | Register a client in access service. | `token-handler-admin` |
| `PUT /token-handler/v1/clients/{clientId}` | Update the redirect URIs of a registered client. | `token-handler-admin` |
| `GET /token-handler/v1/clients/{clientId}/auth` | Start sign in; redirects (302) to access service. | Anonymous (browser) |
| `GET /token-handler/v1/clients/{clientId}/callback` | Complete sign in; starts the session and redirects (302) to the client's success or failure URL. | Anonymous (browser) |
| `GET /token-handler/v1/clients/{clientId}/logout` | End the session; redirects (302) to the site root or access service. | Signed in user (session cookie) |
| `GET /token-handler/v1/sessions` | Get the session of the signed in user. | Signed in user (session cookie) |
| `GET`, `POST`, `PUT`, `PATCH`, `DELETE /token-handler/v1/targets/{targetId}/*` | Proxy a request to the upstream of a target, with the user's access token. | Signed in user (session cookie), plus the `X-XSRF-TOKEN` header for requests other than `GET` |

The sign in, callback, and logout endpoints are rate limited to 100 requests per 5 minutes per client IP address, and respond 429 above it. Responses of target requests are the responses of the upstream; the token handler only adds 400 (invalid CSRF token, path, or upstream), 401 (no session), and 404 (unknown target). The OpenAPI documentation shows target paths as a single `{targetPath}` parameter, because OpenAPI cannot express a path with any number of segments.

Clients and targets are configured in the [configuration service](configuration-service.md); token handler has no endpoints of its own for changing them.

## Concepts

### Clients
Clients correspond to OAuth clients (OIDC relying party) in [access service](access-service.md). The token handler requires configuration of clients to support client registration in access service. Registration creates confidential clients (with client ID and secret) which are used to authenticate users.

Clients are configured in the [configuration service](configuration-service.md) under the `platform:token-handler` namespace and name. The frontend application passes the OIDC callback URL at auth initiation time via the `?callbackUrl=` query parameter on the sign in endpoint (e.g. `https://myapp.example.ca/token-handler/clients/my-client/auth?callbackUrl=https://myapp.example.ca/token-handler/clients/my-client/callback`; see [Reverse proxy](#reverse-proxy)). This means no callback URL needs to be stored in the token handler configuration, and the same configuration works across all environments including local development. Redirect URI validation is handled by access service; the `callbackUrl` provided must be registered in the Keycloak client's *Valid Redirect URIs*.

> **Deprecated fallback:** Existing configurations with `authCallbackUrl` set will continue to work — the token handler extracts the path from `authCallbackUrl` and combines it with the incoming request's host and protocol when no `?callbackUrl=` query parameter is provided.

### Core (platform) clients
Clients defined in the core configuration (the platform's own `platform:token-handler` configuration) are available to every tenant, in addition to the tenant's own clients. This allows a platform application, such as the preview in the builder app, to use the token handler without each tenant defining the client. Core clients can include `description` and `redirectUris`, and a tenant cannot change or replace them: when a tenant client has the same ID as a core client, the core client is used. The tenant administrator app prevents adding a client with the ID of a core client, so a collision can only occur for a tenant client that was added before the core client.

Each tenant still has its own registration of a core client, because registration creates a Keycloak client in the tenant's realm and the client secret is stored per tenant. A tenant administrator registers the client once from the token handler tab (core clients are listed there as platform clients, with their targets and registration status), or by calling the register endpoint. The `redirectUris` of the client configuration are applied as the *Valid Redirect URIs* of the Keycloak client at registration, together with the `callbackUrl` if one is passed. Changing `redirectUris` later does not change clients that are already registered; those are updated in the Keycloak admin console or with the update endpoint.

The builder app's preview uses a core client, `builder-preview`, that token handler registers in the core configuration on startup when the `BUILDER_APP_URL` environment variable (the public URL of the builder app) is set. Its redirect URI is on the builder app's origin (`<BUILDER_APP_URL>/token-handler/clients/builder-preview/callback`), so each environment sets its own value. The client is written on every startup, so changes to it are made in the token handler rather than in the core configuration.

Administrators can list the clients available to their tenant, core and tenant clients together with their registration status, with `GET /token-handler/v1/clients`. The `core` property of each client indicates whether it is from the core configuration, and `?core=true` returns only core clients.

### Targets
Targets represent upstream services or APIs that the token handler can proxy requests to. For requests from the frontend to the configured targets, token handler will retrieve a valid access token based on the current user session and include it as a bearer token for the upstream request. Target upstream is configured as an ADSP service or API URN, and the URN must have an entry in the [directory service](directory-service.md). Targets are configured as part of clients in the configuration service under the `platform:token-handler` namespace and name.

The upstream request only carries the user's access token for authentication. Token handler does not pass on the session cookie, CSRF token or tenant headers of the incoming request, and cookies set by the upstream are not passed back to the frontend. Request paths must stay within the target's base path; paths with dot segments (`.` or `..`) or encoded path separators are rejected as invalid, and the query string is passed through unchanged.

Target upstreams are resolved from the directory, where tenant administrators can register entries for their own namespace. The operator of token handler can restrict the hosts that target upstreams may use by setting the `UPSTREAM_ALLOWED_DOMAINS` environment variable to a comma-separated list of host names (e.g. `form-service,api.example.ca`) and wildcards for subdomains (e.g. `*.apps.example.ca`, which does not include `apps.example.ca` itself). An entry can include a port (e.g. `form-service:3333`), in which case the upstream must use that port (the default port for the scheme if the URL has none); an entry without a port allows any port on the host, so list the ports of internal services. When it is set, requests to a target whose upstream does not resolve to an allowed host are rejected. Upstreams in the platform namespace (`urn:ads:platform:...`) are not checked, because only platform administrators can register entries in it, so platform services can use cluster internal URLs without listing them; every other namespace is checked, so tenant entries cannot target internal hosts. Only http and https URLs without credentials are accepted, the scheme is not otherwise restricted, and IPv4 addresses must be listed explicitly. Avoid wildcards for public suffixes (e.g. `*.co.uk`), which allow any domain under them. Host names are matched as they appear in the URL and are not resolved. A wildcard matches subdomains at any depth, so `*.example.ca` allows `www.example.ca` and `a.b.example.ca` but not `example.ca`. When the value is set in a YAML file, such as a ConfigMap, quote it if it starts with `*`, e.g. `'*.example.ca,*.example.org'`. When it is not set, upstreams are not restricted and token handler logs a warning on startup. The setting is not part of the tenant configuration, so tenant administrators cannot change it.

### Builder app preview
The builder app uses the token handler so that the app in its preview can make platform API requests as the signed in user, without holding a token. This is the pattern for a dedicated deployment of an app as well: a static frontend, a `/token-handler` proxy on the app's own origin, a client and its targets.

- **Client:** token handler registers the `builder-preview` core client when `BUILDER_APP_URL` is set. Its targets are `form-service` and `file-service`, so those are the services that previewed apps can call. A tenant administrator registers the client once for the tenant in the token handler tab of the tenant management app; until then the builder shows a message that it is required.
- **Proxy:** the builder's web server proxies `/token-handler/` to the token handler on the builder's origin, so the session cookie is set for the builder's site and the preview, which is served from the builder's origin, gets it.
- **Sign in:** when the builder loads without a token handler session it redirects to the client's sign in, which returns straight back because the user is already signed in to access service. The preview code does not sign in or handle tokens.
- **Requests:** `/token-handler/targets/<target>/<service path>`, for example `/token-handler/targets/file-service/file/v1/files`. The React template's `apiFetch` adds the CSRF header that requests other than GET need.
- **Local development:** the builder's dev server proxies `/token-handler` to the dev token handler and removes the `Secure` flag from its cookies, because Safari does not store `Secure` cookies for `http://localhost`. `http://localhost:4200/token-handler/clients/builder-preview/callback` must be in the client's valid redirect URIs in the tenant's realm.
- **Limits:** the preview runs on the builder's origin, so the app code shares the origin, and the user's builder session, with the builder. Requests run as the builder's user, limited by the roles that user has. Adding a target to `builder-preview` makes that service available to every previewed app.

### Logout
Frontend applications log users out by navigating the browser to `GET /token-handler/v1/clients/{clientId}/logout`, which can be a plain link. This ends the user's session in token handler, discarding the stored tokens, and redirects to the root of the site. By default this does not end the user's session in [access service](access-service.md), so signing in again from the same browser can complete without entering credentials.

Set `keycloakLogout` to `true` on the client to also end the user's single sign on session in access service, so that tokens issued for the session can no longer be refreshed. Logout then redirects the browser to the access service end session endpoint, which returns the browser to the root of the site that the user logged in from (the root of the host of the `callbackUrl` used at login). The client in access service must have that URL (e.g. `https://myapp.example.ca/`) in its *Valid post logout redirect URIs*; otherwise access service shows an error page and the user is not logged out of access service. For this reason it is off by default, and should be enabled once the post logout redirect URI is configured. Sessions that were started before the ID token and site were kept in the session are logged out of token handler only. Requests that another site caused the browser to make (`Sec-Fetch-Site: cross-site`) only end the token handler session, so another site cannot sign users out of access service.

### Cross-site request forgery (CSRF)
The token handler uses sessions and cookies which can be vulnerable to CSRF attacks. A Cookie-to-header token is used as CSRF protection. Frontend applications need to read the value of the `XSRF-TOKEN` cookie and include it as the value of the `X-XSRF-TOKEN` header in requests to *targets*; this behavior is built into [Angular](https://angular.io/guide/http-security-xsrf-protection).

### Reverse proxy
Frontend applications must use a reverse proxy to proxy requests to the token handler from the frontend site domain. The token handler sets a session cookie without the domain attribute, and browsers will associate the cookie with the domain of the authorization callback request. Consequently the cookie will only be included on subsequent requests to the site if that callback request is to the same domain as the rest of the site.

All routes of the token handler are under the `/token-handler/v1` path of its URL, so a single proxy location is enough. The frontend can use any path for it; the examples use `/token-handler`. The frontend then uses these paths:

- Sign in: `/token-handler/clients/${clientId}/auth?tenant=<tenant name>&callbackUrl=<callback URL>`
- Sign in callback: `/token-handler/clients/${clientId}/callback`; the callback URL passed when signing in is this path on the frontend site.
- Sign out: `/token-handler/clients/${clientId}/logout`
- Session information: `/token-handler/sessions`
- Targets: `/token-handler/targets/${targetId}/...`

The sign in endpoint needs to know the tenant, which is the `tenant` query parameter or the `X-ADSP-TENANT` header. The frontend can hardcode the name of its tenant for the parameter, since the name is the same in every environment (a tenant URN is not). The tenant is kept in the session, so the callback endpoint does not need it. The reverse proxy can set the header to restrict the frontend domain to one tenant, and the header is used instead of the query parameter if both are provided. The value is the name of the tenant (as it is, ignoring case, or in the kebab-case form that has hyphens in place of spaces, e.g. `my-tenant-name`) or a full tenant URN.

The proxy should also set the `X-Forwarded-For` and `X-Forwarded-Proto` headers, which the token handler uses for rate limiting and to mark cookies as secure. The `Host` header of the original request is not needed (except by clients that still use the deprecated `authCallbackUrl` fallback).

#### Nginx configuration example

```
location /token-handler/ {
  proxy_pass <token handler URL>/token-handler/v1/;
  proxy_ssl_server_name on;
  proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
  proxy_set_header X-Forwarded-Proto $http_x_forwarded_proto;
}
```

`proxy_ssl_server_name` is needed when the token handler URL is HTTPS. Use `$scheme` for `X-Forwarded-Proto` if nginx terminates TLS itself. To restrict the frontend domain to one tenant, also add `proxy_set_header X-Adsp-Tenant "<tenant name>";` to the location. The client page in tenant management shows this configuration with the values of the client.

### Local development
There are some special considerations for local development workflows when using the token handler.

- Webpack DevServer proxy can be used to proxy requests to the token handler. The frontend passes the `tenant` query parameter when it signs in, or the proxy can inject the `X-ADSP-TENANT` header; the tenant name can be used instead of the full URN.
- The frontend passes `?callbackUrl=http://localhost:<port>/token-handler/clients/<clientId>/callback` when redirecting to the sign in path for local development. Add this URL to the Keycloak client's *Valid Redirect URIs* directly in the access service admin console — no token handler configuration change is required.
- The token handler can only proxy requests to upstream services and APIs that are registered in directory service. A deployed token handler can't reach backends running on a developer's machine, so local development of a full stack application's frontend against a deployed token handler needs a deployed instance of the backend. A token handler run locally can reach local backends: a `DIR_<NAMESPACE>_<SERVICE>` environment variable overrides the directory entry, for example `DIR_PLATFORM_UNIFIED_WORKSPACE_SERVICE=http://localhost:3000`.
- A token handler run locally against a shared environment should set `PUBLISH_PLATFORM_CLIENTS=false`, so it doesn't publish its platform clients, such as `unified-workspace` with its local app URL, to that environment's core configuration. Each instance uses its own platform clients rather than the published ones, so a published local copy doesn't change how deployed instances sign in or register clients, but it misleads anyone reading the configuration. The ADSP Unified Workspace's `npm run auw:local` sets this up; see `apps/unified-workspace-app/README.md`.

#### Webpack DevServer proxy configuration example

```json
{
  "/token-handler": {
    "target": "<token handler URL>",
    "secure": true,
    "changeOrigin": true,
    "pathRewrite": { "^/token-handler": "/token-handler/v1" }
  }
}
```

## Multi-tenant sessions

The endpoints under `/token-handler/v1/multi-tenant` keep the tokens of several tenants in one session for one person, for platform applications whose users work across their tenants. They are separate from the endpoints above, which are unchanged: they have their own session cookie (`adsp_tk_mt_session`), so the two kinds of session never share data. They use the same clients, client registrations and targets.

| Endpoint | Purpose | Access |
| :- | :- | :- |
| `GET /token-handler/v1/multi-tenant/clients/{clientId}/auth?tenant=<tenant>&callbackUrl=<URL>` | Start sign in to a tenant, or to the core realm with `tenant=core`; redirects (302) to access service. | Anonymous (browser) |
| `GET /token-handler/v1/multi-tenant/clients/{clientId}/callback` | Complete sign in; adds the tenant's tokens to the session and redirects (302) to the client's success or failure URL. | Anonymous (browser) |
| `POST /token-handler/v1/multi-tenant/clients/{clientId}/core-registration` | Register a client of the core configuration in the core realm, once per environment. | Core realm user with `token-handler-admin` |
| `GET /token-handler/v1/multi-tenant/clients/{clientId}/registrations?tenantId=<tenant URN>` | Check whether a core configuration client is registered in a tenant's realm, so it's only registered where missing. | Core realm user with `token-handler-admin` |
| `POST /token-handler/v1/multi-tenant/clients/{clientId}/registrations?tenantId=<tenant URN>` | Register a client of the core configuration in a tenant's realm, for platform services that set up a platform application for every tenant. Sends `token-handler:client-registered`. | Core realm user with `token-handler-admin` |
| `GET /token-handler/v1/multi-tenant/session` | Get the signed in user and the tenants on the session. | Signed in user (session cookie) |
| `GET /token-handler/v1/multi-tenant/logout` | End the session, with the tokens of every tenant; redirects (302) to the site root. | Signed in user (session cookie) |
| `GET`, `POST`, `PUT`, `PATCH`, `DELETE /token-handler/v1/multi-tenant/tenants/{tenant}/targets/{targetId}/*` | Proxy a request to the upstream of a target with the user's access token in the tenant (name or URN). | Signed in user who has signed in to the tenant on the session, plus the `X-XSRF-TOKEN` header for requests other than `GET` |

- **Signing in to tenants.** Signing in to a tenant adds its tokens to the session and keeps the tokens of the tenants the user signed in to before. The session gets a new ID and a CSRF token with its first tenant. When the user is already signed in to access service, signing in to another tenant completes without a prompt, so an application can sign in to several tenants in a hidden frame that returns to a minimal page. Sign in to one tenant at a time on a session: concurrent sign-ins on the same session overwrite each other's session data.
- **Core realm sign in.** With `tenant=core`, the user signs in to the core realm with a client of the core configuration that is registered there (`core-registration`, once per environment by a core realm `token-handler-admin`; registering again replaces the client in access service). The session then lasts as long as the core realm's tokens. For the membership check, the registered client needs an audience mapper for `urn:ads:platform:tenant-service` in access service.
- **Membership check.** After a core realm sign in, signing in to a tenant first checks that the user is a member of it, using the tenant-service memberships of the user (kept on the session for 5 minutes). It is checked before the user is sent to access service, so a refused sign in never creates the user in the tenant's realm. A refused sign in redirects to the client's failure URL with an `error` query parameter: `not_member`, `membership_unavailable` (the session is kept, so the user can try again), or `session_expired` (the core realm's tokens couldn't be refreshed, and the session is ended). When the sign in completes, the tenant's account must be the core user's linked account in the tenant; otherwise the tenant isn't added and the failure URL has `error=account_mismatch`. Sessions without a core realm sign in aren't checked.
- **Requests.** The tenant in the path selects the tokens; `core` selects the core realm's tokens and the targets of the core realm client. A tenant that the user hasn't signed in to on the session responds 401. If the core realm's tokens can't be refreshed, the whole session ends. Path checks, header handling and allowed upstream domains are those of the other target endpoints.
- **Refresh.** Tokens are refreshed per tenant. If a tenant's tokens can't be refreshed, only that tenant is removed from the session and the request responds 401; the other tenants keep working.
- **Reverse proxy.** As for the other endpoints, the frontend site proxies `/token-handler/` to the token handler, so the session cookie is set for the frontend's site.
- **ADSP Unified Workspace.** The workspace's client, `unified-workspace`, is added to the core configuration when `UNIFIED_WORKSPACE_APP_URL` is set. Its targets are the workspace's own service, used with the core realm's tokens, and the platform services it reads in each tenant.

## Events

| Event | Description |
| :- | :- |
| `token-handler:client-registered` | Sent when a client is registered (`POST /token-handler/v1/clients/{clientId}`), when its redirect URIs are updated (`PUT /token-handler/v1/clients/{clientId}`), and when a core realm admin registers a core configuration client for the tenant (`POST /token-handler/v1/multi-tenant/clients/{clientId}/registrations`). The payload has the `client` (`id`, `name`, `clientId`, `authCallbackUrl`) and `registeredBy` (`id`, `name`). |

Token handler does not consume domain events of its own, but it receives configuration updates from the [configuration service](configuration-service.md) to invalidate its cached configuration, so changes to clients and targets take effect without a restart.

## Code examples

### Register a client
Registering a client creates a confidential client in access service and securely stores the associated client ID and secret in token handler. It is required before token handler can authenticate users using the client. The optional `authCallbackUrl` provided here is registered with access service as a valid redirect URI and is not stored in the token handler configuration. If it is not provided, the client is registered without redirect URIs, which must then be added to the client in access service (Keycloak) before users can sign in. Registering a client that is already registered replaces its registration: the previously registered client in access service is deleted, including any redirect URIs configured on it.

```typescript
  const response = await fetch(
    `https://token-handler.example.ca/token-handler/v1/clients/${clientId}`,
    {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        registrationToken,
        authCallbackUrl: 'https://myapp.example.ca/token-handler/clients/my-client/callback',
      }),
    }
  );

  const {
    registered
  } = await response.json();
```

### Update client registration
Updating a client's registration allows changing the registered redirect URIs in access service without creating a new client or invalidating existing sessions. This uses the management token stored from the original registration, so no external token is required.

```typescript
  const response = await fetch(
    `https://token-handler.example.ca/token-handler/v1/clients/${clientId}`,
    {
      method: 'PUT',
      headers: {
        'Authorization': `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        redirectUris: [
          'https://myapp.example.ca/token-handler/clients/my-client/callback',
          'http://localhost:4200/token-handler/clients/my-client/callback',
        ],
      }),
    }
  );

  const {
    updated
  } = await response.json();
```

### Retrieving session information
Frontend applications can find out if the user is signed in, and who they are, with the sessions endpoint through their reverse proxy. The session cookie is sent by the browser. The endpoint responds 401 when no user is signed in.

```typescript
  const response = await fetch('/token-handler/sessions');

  if (response.status === 401) {
    // Not signed in; navigate to sign in.
    window.location.href =
      `/token-handler/clients/${clientId}/auth?tenant=my-tenant&callbackUrl=${encodeURIComponent(callbackUrl)}`;
  } else {
    const [{ id, name, email, roles, expiry }] = await response.json();
  }
```

### Making a request to a target
Frontend applications make API requests to a target through their reverse proxy. The token handler adds the user's access token. Requests other than `GET` need the value of the `XSRF-TOKEN` cookie in the `X-XSRF-TOKEN` header.

```typescript
  const csrfToken = document.cookie
    .split('; ')
    .find((cookie) => cookie.startsWith('XSRF-TOKEN='))
    ?.split('=')[1];

  const response = await fetch('/token-handler/targets/form-service/form/v1/forms', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-XSRF-TOKEN': csrfToken,
    },
    body: JSON.stringify({ definitionId: 'my-form-definition' }),
  });

  const { id, status } = await response.json();
```
