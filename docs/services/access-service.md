---
layout: page
title: Access service
parent: Services
---

# Access service

<!-- tags: [keycloak] -->
Access service is a deployment of [Keycloak](https://www.keycloak.org/). It provides _Realms_ (tenancy in Keycloak) to tenants and serves as the basis for tenant access management.

Access tokens issued by tenant realms are recognized by platform services and serve to identify the associated tenant of each request. Tenant administrators control the user and service accounts that have access to platform capabilities by adding or removing platform service client roles from accounts.

## Client roles

<!-- tags: [keycloak] -->
Access service roles are defined by Keycloak. Realm management related roles can be found under the `realm-management` client. Refer to keycloak documentation for specifics.

## Audit actions

Security-sensitive changes in a tenant realm and failed logins are recorded in the `access-service` namespace of the [audit service](audit-service.md), in the tenant of the realm. Keycloak is not modified: the `adsp-event-listener` forwards Keycloak events as `access-service` domain events, and [event service](event-service.md) records the audited ones. All actions are version 1, in the `security` category and the `security` retention class (365 days by default).

| action | severity | resource type | recorded when |
|:-|:-|:-|:-|
| user.created | info | user | A user is created. |
| user.updated | info | user | A user is updated. |
| user.deleted | critical | user | A user is deleted. |
| user.role-assigned | warning | user | Client or realm roles are assigned to a user. |
| user.role-removed | warning | user | Client or realm roles are removed from a user. |
| service-account.created | warning | service-account | A client is created. |
| service-account.credential-rotated | critical | service-account | The secret of a client is regenerated. |
| service-account.deleted | critical | service-account | A client is deleted. |
| realm.configuration-changed | critical | realm | The realm settings, including its event settings, are updated. |
| user.login-failed | warning | user, when known | A login attempt fails (`LOGIN_ERROR`, `IDENTITY_PROVIDER_LOGIN_ERROR`, `IDENTITY_PROVIDER_RESPONSE_ERROR`). Recorded with `failure` status; brokered failures add the `identityProvider` alias. |
| user.group-added | warning | user | A user is added to a group. |
| user.group-removed | warning | user | A user is removed from a group. |
| group.created | info | group | A group is created. |
| group.updated | warning | group | A group is updated. |
| group.deleted | warning | group | A group is deleted. |
| role.created | info | role | A realm or client role is created. |
| role.updated | warning | role | A realm or client role is updated. |
| role.deleted | warning | role | A realm or client role is deleted. |
| service-account.updated | warning | service-account | The settings of a client are updated. |
| identity-provider.created | warning | identity-provider | An identity provider is added. |
| identity-provider.updated | critical | identity-provider | An identity provider is updated. |
| identity-provider.deleted | critical | identity-provider | An identity provider is removed. |
| authentication.configuration-changed | warning | realm | An authentication flow, execution or authenticator configuration is changed. |
| client-scope.changed | warning | client-scope | A client scope or one of its protocol mappers is created, updated or deleted; the operation is in `metadata.operationType`. |
| user.login | info | user | A user signs in (`LOGIN`, including brokered logins). |
| user.logout | info | user | A user signs out (`LOGOUT`). |
| user.locked-out-temporarily | warning | user | A user is temporarily disabled by brute force protection (`USER_DISABLED_BY_TEMPORARY_LOCKOUT`). |
| user.locked-out-permanently | warning | user | A user is permanently disabled by brute force protection (`USER_DISABLED_BY_PERMANENT_LOCKOUT`). |
| user.impersonated | warning | user | An administrator impersonates a user (`IMPERSONATE`). The impersonator is recorded by username as the actor name, with actor ID `unknown`, because Keycloak does not record its ID. |
| user.password-changed | warning | user | A user updates or resets their own password (`UPDATE_PASSWORD`, `RESET_PASSWORD`). |
| user.password-reset | warning | user | An administrator resets the password of a user. |
| service-account.login-failed | warning | none | A client fails to authenticate (`CLIENT_LOGIN_ERROR`). Recorded with `failure` status. |
| user.registered | info | user | A user self-registers (REGISTER). |
| user.identity-linked | warning | user | A user links an identity provider account (FEDERATED_IDENTITY_LINK). The identityProvider alias is in the metadata. |
| user.identity-unlinked | warning | user | A user unlinks an identity provider account (REMOVE_FEDERATED_IDENTITY). The identityProvider alias is in the metadata. |
| user.identity-link-added | warning | user | An administrator links an identity provider account to a user. The identityProvider alias is in the metadata. |
| user.identity-link-removed | warning | user | An administrator unlinks an identity provider account from a user. The identityProvider alias is in the metadata. |
| user.credential-removed | warning | user | A user removes one of their credentials (REMOVE_CREDENTIAL). |
| user.credential-deleted | warning | user | An administrator deletes a credential of a user; the credentialId is in the metadata. |
| user.email-changed | warning | user | A user changes their email address through the Update Email action (UPDATE_EMAIL), which needs the Keycloak `update-email` feature and the Update Email required action. Editing the email in the account console's personal info is recorded as `user.profile-updated`. |
| user.account-deleted | critical | user | A user deletes their own account (DELETE_ACCOUNT). |
| user.password-change-failed | warning | user, when known | A user fails to update their password (UPDATE_PASSWORD_ERROR). Recorded with `failure` status. |
| user.password-reset-failed | warning | user | A user fails to reset their password (RESET_PASSWORD_ERROR). Recorded with `failure` status, and only when Keycloak knows the user, so stale or invalid reset links are not audited. |
| user.lockout-cleared | warning | user | An administrator clears the brute force lockout of one user through the attack-detection API. The admin console unlock switch updates the user instead and is recorded as `user.updated`. |
| realm.lockouts-cleared | warning | realm | An administrator clears the brute force lockouts of all users. |
| component.created | critical | component | A realm component, such as a key provider, user federation or client registration policy, is created. Only the component name is read. |
| component.updated | critical | component | A realm component is updated. Only the component name is read. |
| component.deleted | critical | component | A realm component is deleted. |
| client-initial-access.created | warning | client-initial-access | A client registration token is created. The token is never read. |
| client-initial-access.deleted | warning | client-initial-access | A client registration token is deleted. |
| user.credential-updated | warning | user | A user adds or updates one of their credentials (UPDATE_CREDENTIAL). |
| user.identity-link-overridden | critical | user | An existing identity provider link of a user is overridden (FEDERATED_IDENTITY_OVERRIDE_LINK). The identityProvider alias is in the metadata. |
| user.identity-first-login | info | user | A user signs in through an identity provider for the first time (IDENTITY_PROVIDER_FIRST_LOGIN). |
| user.identity-account-linked | warning | user | An identity provider account is linked to an existing user while signing in (IDENTITY_PROVIDER_LINK_ACCOUNT). |
| user.impersonation-failed | warning | user | An impersonation attempt fails (IMPERSONATE_ERROR). Recorded with `failure` status, and only when the user is known. |
| user.logout-failed | warning | user | A sign out attempt fails (LOGOUT_ERROR). Recorded with `failure` status, and only when the user is known. |
| user.token-exchanged | warning | user | A token is exchanged on behalf of a user (TOKEN_EXCHANGE). |
| user.token-exchange-failed | warning | user | A token exchange fails (TOKEN_EXCHANGE_ERROR). Recorded with `failure` status, and only when the user is known. |
| service-account.registered | warning | service-account | A client is registered through dynamic client registration (CLIENT_REGISTER). The resource ID is the client ID. |
| service-account.registration-updated | warning | service-account | A client is updated through dynamic client registration (CLIENT_UPDATE). |
| service-account.registration-deleted | critical | service-account | A client is deleted through dynamic client registration (CLIENT_DELETE). |
| user.profile-updated | info | user | A user updates their profile (UPDATE_PROFILE). |
| user.email-verified | info | user | A user verifies their email address (VERIFY_EMAIL). |
| user.profile-verified | info | user | A user verifies their profile (VERIFY_PROFILE). |
| user.password-reset-requested | info | user | A user requests a password reset email through the forgot password flow (SEND_RESET_PASSWORD). An administrator's credential reset email is user.actions-email-sent. |
| user.required-actions-executed | info | user | A user completes the required actions of an action email (EXECUTE_ACTIONS). |
| user.consent-granted | info | user | A user grants consent to a client (GRANT_CONSENT). |
| user.consent-updated | info | user | A user updates their consent to a client (UPDATE_CONSENT). |
| user.consent-revoked | warning | user | A user revokes their consent to a client (REVOKE_GRANT). |
| user.session-deleted | info | user | A user session expires and is removed by Keycloak (USER_SESSION_DELETED). A sign-out does not emit it. |
| user.organization-invitation-accepted | info | user | A user accepts an invitation to an organization (INVITE_ORG). |
| session.deleted | warning | session | An administrator deletes a user session (admin USER_SESSION delete). |
| user.sessions-terminated | warning | user | An administrator signs a user out of all their sessions (admin logout action on a user). |
| user.actions-email-sent | info | user | An administrator sends a user an email to complete required actions, such as a credential reset (admin execute-actions-email action on a user). |
| realm.sessions-terminated | critical | realm | An administrator signs all users out of the realm (admin logout-all action). |
Every client is recorded as a `service-account` resource, since a deleted client cannot be told apart from other clients. Resources are identified by their Keycloak ID: users are named by username and created clients by client ID when available. Realm resources use the realm ID of the event.

The actor of an admin action is the administrator's Keycloak user ID. Its metadata includes `realm`, `operationType`, `resourcePath` and `actorRealm` (the administrator's realm); role changes add the `roles` names and the `clientId` (Keycloak client ID) of the roles. The actor of a failed login is the user. When Keycloak does not know the user, the actor ID is `unknown` and the attempted username, truncated to 255 characters, is the actor name. Its metadata includes `realm`, `clientId` (also truncated to 255 characters) and the Keycloak error as `reason`.

Records never include the Keycloak representation itself, regenerated client secrets, IP addresses, or login details other than the username.

### Prerequisites

- The `adsp-event-listener` is enabled in the tenant realm, with **Save admin events** and **Include representation** turned on, and `LOGIN_ERROR` in the enabled event types.
- The Core `urn:ads:platform:event-service` service account has the `audit-writer` role of `urn:ads:platform:audit-service`.

### Limits and exclusions

Login failures (user and client) are limited to 60 records per tenant per minute (event service `ACCESS_AUDIT_LOGIN_FAILURES_PER_MINUTE`). Further failures in that minute are dropped, and event service logs a warning with the number dropped. Other actions are not limited.

Successful client (service-account) logins, token issuance, group and identity provider mappers, assignment of scopes to clients are not recorded. Audit records of user events are written only when the matching Keycloak event types (`LOGIN`, `LOGIN_ERROR`, `LOGOUT`, `LOGOUT_ERROR`, `REGISTER`, `IMPERSONATE`, `UPDATE_PASSWORD`, `UPDATE_PASSWORD_ERROR`, `RESET_PASSWORD`, `RESET_PASSWORD_ERROR`, `UPDATE_EMAIL`, `DELETE_ACCOUNT`, `REMOVE_CREDENTIAL`, `FEDERATED_IDENTITY_LINK`, `REMOVE_FEDERATED_IDENTITY`, `UPDATE_CREDENTIAL`, `FEDERATED_IDENTITY_OVERRIDE_LINK`, `IDENTITY_PROVIDER_FIRST_LOGIN`, `IDENTITY_PROVIDER_LINK_ACCOUNT`, `IMPERSONATE_ERROR`, `TOKEN_EXCHANGE`, `TOKEN_EXCHANGE_ERROR`, `CLIENT_REGISTER`, `CLIENT_UPDATE`, `CLIENT_DELETE`, `UPDATE_PROFILE`, `VERIFY_EMAIL`, `VERIFY_PROFILE`, `SEND_RESET_PASSWORD`, `EXECUTE_ACTIONS`, `GRANT_CONSENT`, `UPDATE_CONSENT`, `REVOKE_GRANT`, `USER_SESSION_DELETED`, `INVITE_ORG`, `CLIENT_LOGIN_ERROR`, `IDENTITY_PROVIDER_LOGIN_ERROR`, `IDENTITY_PROVIDER_RESPONSE_ERROR`) reach the event service. The `adsp-event-listener` forwards every admin event and the user event types that Keycloak saves by default. Keycloak does not save `USER_SESSION_DELETED`, `IDENTITY_PROVIDER_RESPONSE_ERROR`, `IDENTITY_PROVIDER_RETRIEVE_TOKEN_ERROR` and the lockout `_ERROR` types by default, so the listener forwards them explicitly. A new event type that is not saved by default must be added to the listener before it can be audited.

Open items, not audited yet:

* EXECUTE_ACTION_TOKEN itself is never emitted by Keycloak (only its _ERROR), so the action-token success is audited through the specific events, such as VERIFY_EMAIL and EXECUTE_ACTIONS.
* REGISTER_ERROR needs a rate limit, since the registration endpoint is unauthenticated and anyone can trigger it.
* The _ERROR variants of the failure events above are recorded only when the user is known. Unauthenticated failures, such as CLIENT_UPDATE_ERROR, CLIENT_REGISTER_ERROR, FEDERATED_IDENTITY_LINK_ERROR, UPDATE_CREDENTIAL_ERROR and EXECUTE_ACTION_TOKEN_ERROR, need a rate limit first.
* High volume events: CODE_TO_TOKEN, CLIENT_LOGIN and PERMISSION_TOKEN are saved by default, so the listener already forwards them and the event service ignores them. REFRESH_TOKEN, INTROSPECT_TOKEN and USER_INFO_REQUEST are not saved by default and are not forwarded. Auditing any of them needs sampling or rate limiting.
* Flows that ADSP does not use: OAuth2 device (OAUTH2_DEVICE_*), CIBA (AUTHREQID_TO_TOKEN), pushed authorization requests, OAUTH2_EXTENSION_GRANT, JWT_AUTHORIZATION_GRANT, verifiable credentials (VERIFIABLE_CREDENTIAL_*), node registration, and RESTART_AUTHENTICATION, CUSTOM_REQUIRED_ACTION, INVALID_SIGNATURE, CLIENT_INFO, SEND_VERIFY_EMAIL, SEND_IDENTITY_PROVIDER_LINK and IDENTITY_PROVIDER_POST_LOGIN/RETRIEVE_TOKEN/RESPONSE.
* Audit gaps in tenant-management-api: saving the permission catalogue, workspace bulk registration and removing an identity provider link.

Recording is controlled by the event service `ACCESS_AUDIT_ENABLED` environment variable. When it is unset, recording follows `AUDIT_ENABLED` and is on by default. Set `ACCESS_AUDIT_ENABLED=false` (or `0`) to turn recording off, or `true` to force it on even when `AUDIT_ENABLED=false`. When recording is off, access events are still consumed and acknowledged, so the queue does not back up, but no audit records are written. The action catalog is still registered, so turning recording back on needs only a restart. See [turn audit recording off](audit-service.md#turn-audit-recording-off).

## Concepts

<!-- tags: [keycloak] -->
This captures some key concepts and their specific relevance to ADSP. For the complete documentation, refer to Keycloak documentation.

### Clients

<!-- tags: [keycloak] -->
Clients represents applications that request authentication for users or applications that verify access via bearer tokens. In ADSP, tenant realms are created with a `urn:ads:platform:tenant-admin-app` client that is used by the tenant administration application to authenticate users, as well as platform service bearer-only clients that include _client roles_.

### Clients roles

<!-- tags: [keycloak] -->
Client roles are roles associated with a specific client. For example, Keycloak realm administration console roles are client roles of a `realm-management` client. If an access token is requested for an account with a client role, the _Audience Resolve_ protocol mapper included in the _roles_ scope will include the client in the `aud` field of the returned access token.

To access to ADSP services, a few ADSP clients in the format of `urn:ads:<service-name>` are created as default. Mostly, client roles within those clients provide the fine-grained access control to a specific ADSP service. One exception is the `tenant-admin` role in the `urn:ads:platform:tenant-service` client. The `tenant-admin` is created as a composite role and contains other client roles. The `tenant-admin` shall be only assigned to the ADSP tenant admin.

The ADSP clients and related roles are maintained by the ADSP team. Please contact the ADSP team directly if they are misconfigured.

### Add team member as a tenant admin

<!-- tags: [keycloak] -->
The steps of settping up a tenant admin are described as follows:

- Request the team memeber to login to the keycloak tenant realm once.
- Add all of the roles in the `realm-management` client to the team member.
- Add the `tenant-admin` role in the `urn:ads:platform:tenant-service` client to the team member.

From keycloak point view, the tenant root admin who created the tenant is identical to other admins. However, the login URL to the tenant admin web application between the tenant root admin and other admins are different. Unlike the tenant root admin, the rest of the admins can only access to tenant admin web application through the tenant specific login URL. The login URL can be found in the right column of Dashbord page in the tenant admin webapp.

### Permission catalogue

The permission catalogue lists the permissions that registered applications can grant to their roles. Each permission is a business capability, for example `file.upload`, and allows one or more service endpoints. An endpoint belongs to no more than one permission. The [ADSP Proxy](adsp-proxy.md) uses the catalogue to authorize requests from registered applications.

The catalogue is platform configuration (`platform:permission-catalogue`) that the Access service owns. ADSP admins edit it on the **Permission Catalogue** tab of the Access service page in the tenant admin web application. Only a user in the core realm with the `adsp-admin` realm role can see the tab and save changes. A role of the same name in a tenant realm gives no access.

Each save makes a new configuration revision and makes it the active revision. If another admin saved a change after you loaded the catalogue, the save fails, and you must reload the catalogue first.

A save cannot delete a permission that an application registration grants. This includes a registration that an admin turned off, because it uses the permission again when an admin turns it on. The save fails and lists the client ID and tenant of each registration that grants the permission. Remove the permission from those registrations first. If the API cannot read the registration registry, a save that deletes a permission fails.

The tenant service hosts the API of the catalogue:

| Method and path                                   | Description                                                      |
| ------------------------------------------------- | ---------------------------------------------------------------- |
| `GET /api/permission-catalogue/v1/catalogue`      | Retrieve the latest revision of the catalogue.                   |
| `PUT /api/permission-catalogue/v1/catalogue`      | Save the catalogue as a new active revision.                     |

### Application registration

An application registration lets the [ADSP Proxy](adsp-proxy.md) authorize the users of an application by their application roles. They then do not need the service roles of the services that the application calls. A registration is for one Keycloak client in the realm of the tenant that created it. It maps each client role of that client to permissions from the active catalogue. The proxy identifies the application by the `azp` claim of the token, and reads the user's roles of that client. Realm roles and roles of other clients cannot be mapped.

Tenant admins manage registrations on the **Application registrations** tab of the Access service page in the tenant admin web application. The user needs the `tenant-admin` role in the `urn:ads:platform:tenant-service` client, and the `view-clients` role of the `realm-management` client in the tenant's realm. The API lists the clients of the realm with the user's own token, so Keycloak must let the user read them. A user can see and change only the registrations that their own tenant created.

Core admins manage the core registrations of ADSP platform applications, such as the tenant admin web application. In the core realm, the user needs the `adsp-admin` realm role and the `view-clients` role of the `realm-management` client. On the **Application registrations** tab, a user who is also a tenant admin chooses **Core (ADSP platform apps)** in **Registrations of**. Core admins cannot see or change the registrations of a tenant.

Each registration has a tenant scope: the tenants where it applies. A tenant registration applies in its tenant only. A core admin sets the scope of a core registration: all tenants, or selected tenants. A core registration without a scope applies in no tenant. A tenant admin can name only the own tenant as the scope, and each tenant of a core scope must exist. Two registrations of the same client from different tenants cannot apply in the same tenant, because the proxy cannot choose between them. A save that would cause this fails.

**Set the scope when you create a core registration.** In each tenant that is not in the scope, the ADSP Proxy rejects the client's requests with 403. It does this also while the registration is off. A new core registration has no tenants in its scope, so the client's requests fail in every tenant realm until you set it. See [Core registrations](adsp-proxy.md#core-registrations).

Rules:

- Create the client and its roles in Keycloak first. Only roles that exist on the client can be mapped.
- Only clients that sign users in with the standard flow or the implicit flow can be registered. These clients cannot be registered:
  - Clients that have a service account.
  - Bearer-only clients.
  - Clients that do not use OpenID Connect.
  - Keycloak's built-in clients.
  - In a tenant realm, the clients that ADSP creates in every realm. Only a core registration covers them.
  - In the core realm, the clients whose ID is not reserved. A reserved ID starts with `urn:ads:platform:`, or is `api-app-client`, `adsp-cli`, `adsp-cli-ci`, or the client ID of the tenant admin web application or the subscriber app. So a core registration and a tenant registration cannot have the same client ID.
- A new registration is off. While it is off, the proxy treats the application as unregistered, and its users keep their current authorization. Turn it on when the users have their application roles.
- A registration can be on only when at least one role has a permission.
- If another admin saved the registration after you opened it, the save fails, and you must reload the registration first.

All registrations are in one core configuration document (`platform:application-registry`). Each save makes a new revision. If another save wrote the document first, the API reads it again and repeats the save. The tenant service hosts the API:

| Method and path                                                     | Description                                                            |
| ------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| `GET /api/application-registration/v1/catalogue`                    | Retrieve the active catalogue.                                         |
| `GET /api/application-registration/v1/clients`                      | Retrieve the clients that can be registered, with their client roles. |
| `GET /api/application-registration/v1/registrations`                | Retrieve the registrations that the tenant created.                   |
| `GET /api/application-registration/v1/registrations/{clientId}`     | Retrieve one registration.                                             |
| `POST /api/application-registration/v1/registrations`               | Create a registration. It is off when created.                         |
| `PUT /api/application-registration/v1/registrations/{clientId}`     | Replace the role mappings and the on/off state of a registration.      |
| `DELETE /api/application-registration/v1/registrations/{clientId}`  | Delete a registration.                                                 |
| `GET /api/application-registration/v1/registry`                     | Retrieve every registration of every tenant, for the ADSP Proxy.       |

The ADSP Proxy reads the registry from `GET /api/application-registration/v1/registry` with its service account. The account needs the `application-registry-reader` role of the `urn:ads:platform:tenant-service` client. Tenant service does not create this role in the core realm. In the core realm, create the role on the `urn:ads:platform:tenant-service` client, then grant it to the service account of the proxy's client. The role is read-only: it gives no right to manage registrations. An unchanged registry gets 304 when the request sends the last ETag in `If-None-Match`.

Each change is recorded in the `tenant-service` namespace of the [audit service](audit-service.md), with the admin who made it. The audit service keeps each event in one tenant, so a change to a core registration is not in the audit service. The tenant service logs it, with the admin, the roles and the scope. All actions are version 1, in the `administrative` category and the `compliance` retention class.

| action                              | severity | recorded when                                                     |
| :---------------------------------- | :------- | :---------------------------------------------------------------- |
| application-registration.created    | info     | A registration is created.                                        |
| application-registration.updated    | info     | The mappings or the on/off state change. The change set is kept.  |
| application-registration.enabled    | info     | A registration is turned on.                                      |
| application-registration.disabled   | warning  | A registration is turned off.                                     |
| application-registration.deleted    | warning  | A registration is deleted.                                        |

## Code examples

### Authenticate user

TODO: Add example here

See [Angular Example](https://github.com/abgov/dio-keycloak-angular-sample)

See [React Example](https://github.com/abgov/nx-tools-example/tree/actions-pipeline/apps/react-dotnet-example-app)

### Request a service account access token

Platform capabilities are often access via their API under a service account. Retrieve an access token for your client using the `client_credentials` grant.

```typescript
const response = await fetch(`https://access.alberta.ca/auth/realms/${realm}/protocol/openid-connect/token`, {
  method: 'POST',
  body: new URLSearchParams({
    grant_type: 'client_credentials',
    client_id: clientId,
    client_secret: clientSecret,
  }),
});

const { access_token, expires_in } = await response.json();
```
