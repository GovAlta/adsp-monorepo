---
layout: page
title: ADSP Proxy
parent: Services
---

# ADSP Proxy

The ADSP Proxy is in front of ADSP services. It forwards each request to its service. For a registered application, it also authorizes the request from the user's application roles and the [permission catalogue](access-service.md#permission-catalogue). The users of a registered application then do not need the service roles of each service that the application calls.

Applications do not call the proxy directly. They call the service URLs as before, and the proxy receives the requests for the services that are behind it.

## Registered applications

A tenant admin registers an application on the **Application registrations** tab of the Access service page. See [Application registration](access-service.md#application-registration). The registration maps the client roles of the application's Keycloak client to permissions of the catalogue.

For a request with an access token from a tenant realm, the proxy does these steps:

1. It finds the tenant from the realm of the token's issuer.
2. It finds the registration of the token's client (the `azp` claim) for that tenant. When the client has no registration, the proxy forwards the request, and the service does its usual checks.
3. It verifies the token.
4. It finds the permission of the endpoint (the method and the path) in the catalogue.
5. When one of the user's roles of the client (`resource_access[azp].roles`) maps to that permission, it forwards the request. Otherwise, it rejects the request.

A registration that is off counts as no registration in the tenants of its scope. Outside its scope, a core registration that is off still causes 403. See [Core registrations](#core-registrations).

The proxy forwards these requests as before, with no authorization of its own:

- Requests with no token.
- Requests with a token from the core realm, or from an issuer that is not ADSP.
- WebSocket upgrades.

The proxy rejects a request with a JSON body: `{ "errorMessage": "..." }`.

| status | the proxy uses it when                                                                                                          |
| :----- | :------------------------------------------------------------------------------------------------------------------------------ |
| 401    | The token of a registered application is not valid, for example because it expired.                                             |
| 403    | No role of the user grants the endpoint's permission, the endpoint is not in the catalogue, or the registration does not apply. |
| 503    | The proxy cannot read its configuration, or cannot verify the token now. Try again later.                                       |

### Core registrations

A core registration applies in the tenants of its scope, to the client with the same client ID in each tenant realm. This includes a client that a tenant admin created by hand with that ID. Core registrations take only reserved platform client IDs, such as `urn:ads:platform:form-app`, and tenant registrations cannot use these IDs. The tenant service applies this rule when it saves a registration. So nobody can create a core registration and a tenant registration of the same client ID.

In a tenant that is not in the scope, the proxy rejects the client's requests with 403. A new core registration has no tenants in its scope. So until a core admin sets the scope, the proxy rejects the client's requests in every tenant realm.

One case is different: the tenant has its own registration of the client, and the core registration's scope does not include the tenant. Then the proxy uses the tenant's registration.

The on/off switch does not change the 403 outside the scope. A core registration that is off also causes it.

## For service developers

When the proxy authorizes a request, it adds the header `X-ADSP-Authorization-Mode: registered` to the request that it forwards. It removes this header from every request that it receives, so a caller cannot send it. Node services can use the constants `AUTHORIZATION_MODE_HEADER` and `REGISTERED_AUTHORIZATION_MODE` from `@core-services/core-common`.

A service can trust the header only when the proxy is the only path to the service's pods. No service acts on the header yet.

## Modes

The platform team sets the authorization mode of each environment:

| mode      | behaviour                                                                                                                          |
| :-------- | :--------------------------------------------------------------------------------------------------------------------------------- |
| `off`     | The proxy forwards every request with no authorization of its own. Services do their usual checks.                                 |
| `observe` | The proxy decides each request and logs the decision, but forwards every request as in `off`. Use it to check a setup before `on`. |
| `on`      | The proxy authorizes the requests of registered applications as this page describes.                                               |

## Configuration

The proxy reads the application registry, the tenant list and the active permission catalogue with its service account. It looks for changes every 5 seconds, and keeps the last good configuration when a read fails or the data is not valid. In `on` mode, when it has not confirmed the configuration for 5 minutes, it rejects with 503 every request with a tenant-realm token. This includes the requests of applications that have no registration, because without the configuration the proxy cannot tell if a registration applies. The proxy still forwards the requests in the list under [Registered applications](#registered-applications), such as requests with no token or with a core-realm token.

The service account is the client `urn:ads:platform:adsp-proxy` in the core realm. It needs these roles:

| client                                   | role                          |
| :--------------------------------------- | :---------------------------- |
| `urn:ads:platform:tenant-service`        | `application-registry-reader` |
| `urn:ads:platform:configuration-service` | `configuration-reader`        |

See [Deployment](../platform/deployment.md) for the core realm setup. The proxy's setup steps, settings and runbook are in `apps/adsp-proxy/README.md` in the repository.
