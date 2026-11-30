# Identity and Authorization Model

**Parent:** ADSP Unified Workspace  ·  **Area:** Identity & Auth  ·  **Status:** DRAFT

# Overview

ADSP's multi-tenancy is implemented through Keycloak: each tenant has its own **realm** with its own token issuer, roles and user base. The Unified Workspace sits *above* all tenant realms: it authenticates users through GoA's shared identity provider (IDIR, mySelf, or Azure AD B2C) and derives cross-tenant access from the claims in the resulting token.

The key design constraint: **there is no single super-token** that grants access to all tenants' data. Instead, the workspace derives what a user *can see* from their GoA identity and the roles they hold across tenant Keycloak realms. The backend service uses a privileged platform service account only for specific, explicitly listed read operations.

## Authentication Flow

```text

User → GoA OIDC (IDIR / mySelf / Azure AD B2C)
     ↓ authorization code
GoA OIDC → workspace-service Keycloak client (platform realm)
     ↓ access token (issued by platform realm)
workspace-service receives token:
  - sub: GoA user UUID (consistent across realms via federated identity)
  - email: user's GoA email
  - realm_access.roles: roles in platform realm (e.g. platform:operator)
  - resource_access: per-client roles in platform realm

workspace-service calls tenant-service (platform service account):
  GET /tenant/v2/tenants?userId={sub}
  Returns: [{tenantId, name, realm, roles: [...]}] per accessible tenant
```

## Canonical Role Model

A minimal set of **platform-level roles** (defined in the workspace Keycloak client, not in tenant realms) governs access to the workspace:

| Role Name | Level | Can Access | Cannot Access |
| --- | --- | --- | --- |
| `platform:admin` | System | All tenants, all data, platform configuration, all metrics, all audit events | n/a |
| `platform:operator` | Platform | All tenant metadata, cross-tenant audit log, support-scoped service status | Tenant application data, form submissions, file contents |
| `platform:metrics-reader` | Platform | Cross-tenant service usage metrics (aggregate counts only) | Individual submission content, user PII, file contents |
| `platform:audit-reader` | Platform | Cross-tenant audit log (event metadata, actor, type, timestamp) | Submission payload content, file contents |
| `platform:feedback-reader` | Platform | Feedback submissions across tenants | Tenant application data beyond feedback |
| (no platform role) | Tenant | Own tenants as returned by tenant-service: services, subscriptions, own audit events | Other tenants' data; platform-level metrics |

## Tenant Role Mapping

When a user has access to a tenant, their role *within that tenant's realm* determines what workspace surfaces they can reach for that tenant:

| Tenant Role (Keycloak) | Workspace Display | Accessible Sections |
| --- | --- | --- |
| `tenant-admin` | Admin badge on tenant card | Services, Subscriptions, Tenant Audit Log, Tenant Reports, Applications |
| `tenant-service-admin` | Service Admin badge | Services (for their service), Subscriptions |
| (any authenticated role) | Member badge | Tenant card visible; Applications list; own subscriptions |
| No role (unauthenticated) | Not shown | n/a — tenant not in list |

## Cross-Realm SSO (Drill-Down Links)

When a user clicks "Open Tenant" or navigates to a tenant's application, the workspace generates a Keycloak SSO URL that routes them to the correct realm without requiring them to sign in again:

```typescript

// workspace-service: generate SSO drill-down URL for a tenant
function getTenantOpenUrl(tenant: Tenant, redirectPath: string): string {
  const kcBase = process.env.KEYCLOAK_ROOT_URL;
  const clientId = 'tenant-management-webapp';
  const redirectUri = `${tenant.adminUrl}${redirectPath}`;
  
  return `${kcBase}/auth/realms/${tenant.realm}/protocol/openid-connect/auth` +
    `?client_id=${encodeURIComponent(clientId)}` +
    `&redirect_uri=${encodeURIComponent(redirectUri)}` +
    `&response_type=code` +
    `&scope=openid` +
    `&kc_idp_hint=idir`; // hint to use existing GoA identity session
}
```

## Service Account Design

The `unified-workspace-service` service account is used for backend-to-backend calls where user-scoped tokens are insufficient (e.g. querying all tenants, cross-tenant metrics):

| Call | Service Account Role Needed | Status |
| --- | --- | --- |
| `GET /tenant/v2/tenants` (all) | `platform:tenant-service-admin` | Pattern exists; new client needed |
| Value Service metrics (all tenants) | `platform:metrics-reader` | New role to be created |
| Event service audit log (all tenants) | `platform:audit-reader` | New role to be created |
| Notification service subscriptions | `platform:notification-reader` | New role to be created |
| Feedback / form service feedback | `platform:feedback-reader` | New role to be created |

**Security requirement:** The service account token must *never* be forwarded to the frontend. It is used only for server-to-server calls within the workspace-service backend. The frontend always sends the user's own token; the backend decides when to supplement with the service account for authorized aggregate queries.

## Data Classification Matrix

| Data Class | Examples | Who Can Access | Implementation Gate |
| --- | --- | --- | --- |
| **Public** | Service catalogue, platform uptime, feature list | Anyone (unauthenticated) | No auth required on endpoint |
| **GoA-Internal** | Tenant count, service adoption % (without names) | Any GoA authenticated user | Valid GoA OIDC token |
| **Tenant-Scoped** | Tenant services, applications, own subscriptions | Users with any role in that tenant | token sub in tenant-service response |
| **Operator** | All-tenant list with names, cross-tenant audit log | `platform:operator` role | Role claim validation in middleware |
| **Metrics** | Service usage counts, adoption rates per tenant | `platform:metrics-reader` | Role claim + service account for query |
| **Restricted** | Tenant form submissions, file content, personal data | **Not in scope for Unified Workspace** | Not exposed through workspace APIs |

## Suggested Stories

| Story | Points | Notes |
| --- | --- | --- |
| Define and provision canonical platform-level Keycloak roles in GoA IDIR realm | 3 | Requires identity team involvement (Jason Dust) |
| Create unified-workspace-service Keycloak client with appropriate scopes | 2 | Standard ADSP client setup pattern |
| Implement `platform:operator` middleware (role validation on protected endpoints) | 3 |  |
| Implement `platform:metrics-reader` middleware and service-account token exchange | 3 |  |
| Spike: Validate cross-realm SSO flow with Keycloak kc\_idp\_hint | 2 | May need identity team input; output: confirmed flow or fallback decision |
| Implement `/api/session` endpoint: resolve tenants + roles from token | 5 | Core of the workspace auth layer |
| Write integration tests: confirm correct 401/403 responses when role is absent (all endpoints) | 3 | Critical for security review pass |
