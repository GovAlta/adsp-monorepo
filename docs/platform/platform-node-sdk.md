---
layout: page
title: Service SDK (Node.js)
parent: Platform development
---

<details open markdown="block">
  <summary>
    Table of contents
  </summary>
  {: .text-delta }
1. TOC
{:toc}
</details>

# ADSP service SDK (Node.js)
Platform services integrate into the foundational capabilities via a Software Development Kit (SDK). The SDK includes interfaces and utilities for handling tenancy, configurations, and registration. The same SDK can be used for development of tenant services.

Note that the SDK provides friendly interfaces on top of APIs. It is intended to speed up service development but is not the only way to access platform capabilities.

```bash
npm i @abgov/adsp-service-sdk
```

## Generating service
The ADSP project includes a workspace generator (in `tools/workspace-plugin`) for creating new express based backend services. The base template includes usages of SDK capabilities and is a good starting point for understanding the SDK.

Generate a new service by running:
```bash
npx nx g workspace-plugin:adsp-service
```

The generate output includes sub-project structure and initial files under `/apps` as well as deployment manifests under `.openshift/managed` and `.openshift/configuration`.

## Setting up a service account
<!-- tags: [keycloak] -->
The SDK requires credentials for a service account and uses this account for accessing platform capabilities. Fine grained configuration is possible and principle of least privilege should be applied.

In order to create the service account.
1. Create a confidential Client with a client ID in the format: `urn:ads:{tenant}:{service}` . The SDK does not authenticate end users and so all authentication grant types can be disabled.
2. Enable service account for the client.
3. In Service Account Roles, add the appropriate Client Roles for the capabilities that will be accessed:
   1. Client `urn:ads:platform:tenant-service ` role `platform-service` is required.
   2. Client `urn:ads:platform:configuration-service` role `configured-service` is needed for registration and accessing service specific configuration
   3. Client `urn:ads:platform:event-service` role `event-sender` is needed for sending domain events.
4. Additional audiences in the service account access token are required for some capabilities:
   1. Client `urn:ads:platform:push-service` needs to be include via an audience mapper for socket based configuration cache invalidation.

## Initializing the SDK
SDK capabilities are access via either the `initializePlatform` or the `initializeService` function. It takes service metadata as inputs and returns an object with the initialized platform interfaces and utilities.

```typescript
  import { AdspId, initializePlatform } from '@abgov/adsp-service-sdk';

  const serviceId = AdspId.parse(environment.CLIENT_ID);
  const {
    coreStrategy,
    tenantStrategy,
    ...sdkCapabilities,
  } = await initializePlatform(
    {
      displayName: 'My platform service',
      description: 'Example of a platform service.',
      serviceId,
      accessServiceUrl: new URL(environment.KEYCLOAK_ROOT_URL),
      clientSecret: environment.CLIENT_SECRET,
      directoryUrl: new URL(environment.DIRECTORY_URL),
      configurationSchema,
      events: [],
      roles: [],
      notifications: [],
    },
    { logger }
  );
```

## Authorizing requests
The SDK provides [Passport](https://www.passportjs.org/) strategies for verifying JWT bearer tokens in tenant and core realm requests.

Verify tenant bearer token:
```typescript
  const {
      tenantStrategy,
      ...sdkCapabilities,
    } = await initializePlatform(parameters);

  passport.use('tenant', tenantStrategy);
  const authenticateHandler = passport.authenticate(['tenant'], { session: false });
```

### Using the core strategy
Core requests are used by platform services making requests to other platform services under a service account. However, users may have core accounts as well. Services should only use the core strategy when requests from a core context is expected, and should enforce role-based access controls on operations.

```typescript
  const {
      coreStrategy,
      ...sdkCapabilities,
    } = await initializePlatform(parameters);

  passport.use('core', coreStrategy);
  const authenticateHandler = passport.authenticate(['core'], { session: false });
```

### Service specific user roles
<!-- tags: [keycloak] -->
Keycloak issued tokens contain realm roles under `realm_access` and client roles nested under `resource_access`. Both tenant and core strategies flatten service specific roles from the token and qualifies roles related to other service clients with the client ID..

For example:
```json
  {
    "realm_access": { "roles": ["user"] },
    "resource_access": {
      "my-service": { "roles": ["my-user"] },
      "other-service": { "roles": ["other-user"] }
    }
  }
```

For my-service, the roles are mapped to roles:
- user
- my-user
- my-service:my-user
- other-service:other-user

## Determining tenancy
Requests to platform services are in the context of a specific tenant with few exceptions. The context is implicit when a request is made with a tenant bearer token. It can be explicit in cases where an endpoint allows anonymous access or when a platform service makes a request to another platform service under a core service account.

The SDK provides a request handler that resolves implicit from user tenancy and explicit from a `tenantId` query parameter. Resolved tenant is set on the request object; no value is set if tenancy cannot be resolved.

Getting tenancy using the tenant request handler:
```typescript
  const {
    tenantHandler,
    ...sdkCapabilities
  } = await initializePlatform(parameters);

  app.use(
    '/my-resource',
    authenticateHandler,
    tenantHandler,
    (req, res) => { res.send(req.tenant) }
  );
```

The handler uses the tenant service client to retrieve tenant information. This is also available from the SDK for direct use.

Getting tenant information using the tenant service:
```typescript
  const {
    tenantService,
    ...sdkCapabilities
  } = await initializePlatform(parameters);

  app.use(
    '/my-resource',
    authenticateHandler,
    async (req, res) => {
      const tenant = await tenantService.getTenant(req.user.tenantId);
      res.send(tenant);
    }
  );
```

## Finding services
Service discovery in ADSP is handled using client side service discovery with a directory of services providing a register of available services.

Getting a service URL from the directory:
```typescript
  const {
    directory,
    ...sdkCapabilities,
  } = await initializePlatform(parameters);

  const serviceUrl = await directory.getServiceUrl(adspId`urn:ads:platform:event-service`);
```

## Handling configuration
Platform services can make use of a common configuration service for managing configuration. The SDK allows services to define their configuration schema and access configuration.

Defining the configuration json schema:
```typescript
  const {
    configurationHandler,
    configurationService,
    ...sdkCapabilities,
  } = await initializePlatform({
      configurationSchema: {
        type: 'object',
        properties: {
          types: {
            type: 'object',
            additionalProperties: {
              type: 'object',
              properties: {
                name: { type: 'string' },
                description: { type: 'string' }
              },
              required: ['name'],
            }
          }
        }
      },
      ...parameters,
  });
```

Each service can have core configuration that applies across tenants and configuration specific to each tenant. The SDK provides a configuration request handler that will retrieve configuration in the request tenant context.

Getting configuration via the request:
```typescript
  const {
    configurationHandler,
    ...sdkCapabilities,
  } = await initializePlatform(parameters);

  app.use(
    '/my-resource',
    authenticateHandler,
    tenantHandler,
    configurationHandler,
    async (req, res) => {
      const [tenantConfig, coreConfig] = await req.getConfiguration<MyServiceConfiguration>();
      res.send(tenantConfig);
    }
  );
```
The tenant context is based on `req.tenant` set by the tenant request handler when available and falls back to `req.user.tenantId`.

The handler uses configuration service client to retrieve configuration. This is also available from the SDK for direct use.

Getting configuration using the configuration service:
```typescript
  const {
    configurationService,
    ...sdkCapabilities,
  } = await initializePlatform(parameters);

  app.use(
    '/my-resource',
    authenticateHandler,
    tenantHandler,
    async (req, res) => {
      const [tenantConfig, coreConfig] = await configurationService.getConfiguration<MyServiceConfiguration>(
        serviceId,
        accessToken,
        tenantId,
      );
      res.send(tenantConfig);
    }
  );
```

### Converting configuration
Services may want to apply transformations on the retrieved configuration. The SDK allows services to provide functions for converting and combining core and tenant configuration. For example, services can use these to generate effective configuration when tenant overrides parts of core configuration.

Provide conversion functions:
```typescript
  const {
    configurationHandler,
    configurationService,
    ...sdkCapabilities,
  } = await initializePlatform({
      configurationSchema,
      configurationConverter: (config, tenantId) => new MyConfigurationEntity(config, tenantId),
      combineConfiguration: (
        tenantConfig: MyConfigurationEntity,
        coreConfig: MyConfigurationEntity,
        tenantId
      ) => tenantConfig.merge(coreConfig),
      ...parameters,
  });

  app.use(
    '/my-resource',
    authenticateHandler,
    tenantHandler,
    configurationHandler,
    async (req, res) => {
      const effectiveConfig = await req.getConfiguration<MyServiceConfiguration, MyConfigurationEntity>();
      res.send(effectiveConfig);
    }
  );
```
`configurationConverter` is called for both core and tenant configuration then the results are input into `combineConfiguration`.

## Registering event definitions, notification types, etc.
The SDK allows services to register configuration for some platform services.

- `roles` defines the client roles of the service. New tenant realms are created with a client that includes the roles specified here.
- `events` defines the domain events of the service.
- `notifications` defines the notification types of the service.

Defining configuration for other platform services:
```typescript
  const {
    ...sdkCapabilities,
  } = await initializePlatform({
    roles: [{
      role: 'my-service-admin',
      description: 'Administrator role for my-service.',
      inTenantAdmin: true,
    }],
    events: [{
      name: 'intake-submitted',
      description: 'Signalled when an intake is submitted',
      payloadSchema: {
        type: 'object',
        properties: {
          submitter: {
            type: 'string'
          }
        }
      }
    }],
    notifications: [{
      name: 'intake-updates',
      description: 'Provides updates on intake application.',
      publicSubscribe: false,
      subscriberRoles: [],
      channels: [Channel.email],
      events: [{
        namespace: 'my-service',
        name: 'intake-submitted',
        templates: {
          [Channel.email]: {
            subject: 'Intake submitted',
            body: 'Hi {{ event.payload.submitter }}, Your intake was submitted.',
          }
        }
      }],
    }],
    ...parameters,
  });
```

## Additional utilities
The SDK provides several other useful utilities.

### ADSP ID
Utilities for handling ADSP URNs.

Parse and convert urns:
```typescript
  import { adspId, AdspId } from '@abgov/adsp-service-sdk';

  const dynamicAdspId = AdspId.parse(dynamicId);
  const staticAdspId = adspId`urn:ads:platform:task-service`;
```

### Role-based authorization
The SDK provides an `authorize` middleware factory for enforcing role-based access control on Express routes. It uses the roles resolved from the JWT bearer token by the Passport strategies, so role names match what is configured in the Keycloak client.

Protecting a route with a required role:
```typescript
  import { authorize } from '@abgov/adsp-service-sdk';

  app.post(
    '/my-resource',
    authenticateHandler,
    tenantHandler,
    authorize('my-service-admin'),
    (req, res) => { res.send('OK') }
  );
```

When the authenticated user lacks the required role, `authorize` passes an `UnauthorizedUserError` to Express's `next()`, which `createErrorHandler` maps to a 403 response automatically.

Multiple roles can be specified; the user must have at least one:
```typescript
  app.delete(
    '/my-resource/:id',
    authenticateHandler,
    authorize('my-service-admin', 'my-service-editor'),
    deleteHandler,
  );
```

### Error handling
The SDK provides a `createErrorHandler` factory that normalizes error responses across GoA services. It recognizes `GoAError` subclasses (including `UnauthorizedUserError`) and maps their `statusCode` to the HTTP response status. Internal server errors (5xx) have their message masked in production to prevent information disclosure.

Mount `createErrorHandler` last in the Express middleware chain:
```typescript
  import { createErrorHandler } from '@abgov/adsp-service-sdk';

  const {
    logger,
    ...sdkCapabilities,
  } = await initializePlatform(parameters);

  // ... routes and other middleware ...

  app.use(createErrorHandler(logger));
```

When a logger is provided, errors are logged with the HTTP status code, request path and method, and correlation ID from the `x-correlation-id` request header.

The response body is `{ error, traceId }`. `traceId` is the trace ID of the request, when it has one. A caller can quote it to support, who look it up as described in [Trace IDs for callers](#trace-ids-for-callers). Platform services use the error handler of `@core-services/core-common`, which responds `{ errorMessage, traceId }`.

Throwing a typed error from a route handler:
```typescript
  import { GoAError } from '@abgov/adsp-service-sdk';

  app.get('/my-resource/:id', authenticateHandler, authorize('my-service-user'), async (req, res) => {
    const resource = await findResource(req.params.id);
    if (!resource) {
      throw new GoAError('Resource not found', { statusCode: 404 });
    }
    res.json(resource);
  });
```

### Platform health check
Include platform service checks in the service health check endpoint:
```typescript
  const {
    healthCheck,
    ...sdkCapabilities,
  } = await initializePlatform(parameters);

   app.get('/health', async (_req, res) => {
    const platform = await healthCheck();
    res.json(platform);
  });
```

### Logging
Use the SDK logger and mount the trace handler before authentication and routes:
```typescript
  const { logger, traceHandler } = await initializePlatform(parameters, { logLevel: 'info' });
  app.use(traceHandler);
```

The SDK and Core Common loggers write one JSON object per line with `timestamp`, `level`, `message`
and `service`. `NODE_ENV=development` or `local` keeps the coloured console format. For an injected
Winston logger, use `createLogFormat()` from `@abgov/adsp-service-sdk` and set `defaultMeta.service`.

JSON entries include `trace_id` and `span_id` from the active OpenTelemetry span. With no local
span, a valid incoming `traceparent` supplies only `trace_id`. The handler logs each traced request
once on completion or disconnect, including the method, route template and status code but not the
query string. Completed 2xx GETs to `/health`, `/health/live` and `/health/ready` log at `debug`.
Other traced requests, including failed or aborted probes, log at `info`.

`adsp_tenant_id` comes from explicit `adsp_tenant_id`, `tenantId` or `tenant` metadata, then the
resolved request tenant or authenticated user's tenant. Pass a tenant ID explicitly for background
work. Unknown IDs are omitted.

### Caches
The SDK's own caches -- configuration, directory entries, tenants, issuers and JWKS clients -- report
hit and miss counts on `adsp.cache.lookups`, so a cache that has stopped earning its keep shows up as
something other than unexplained outbound calls. This needs no setup.

To report a cache of your own, record the outcome where the cache is first consulted:
```typescript
  import { recordCacheResult } from '@abgov/adsp-service-sdk';

  const cached = cache.get<Thing>(key);
  recordCacheResult('my-thing', !!cached);
  const thing = cached ?? (await retrieve(key));
```

Record once per *logical* lookup. A read-through cache that gets, refreshes on a miss, then gets
again would otherwise count a single lookup as both a miss and a hit, and the hit ratio becomes
meaningless. Keep the cache name a short constant: it is a metric label, so a key or tenant in it
multiplies the number of series.

### Tenant in metrics, spans and logs
The tenant is recorded in three formats, each chosen for where it is read:

| Signal                             | Attribute                          | Value                                                                       | Why                                                                                                          |
| ---------------------------------- | ---------------------------------- | --------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| Tenant business (usage) metrics    | `adsp_tenant_id`                   | Bare tenant id, e.g. `64d4eef5abc788a358dece8c`                             | Tenant usage reports, rollups and the tenant filter select on it.                                            |
| HTTP request and benchmark metrics | `adsp_tenant_id` and `adsp.tenant` | Bare tenant id, and `<name> <id>`, e.g. `Wildfire 64d4eef5abc788a358dece8c` | The tenant filter selects on `adsp_tenant_id`; `adsp.tenant` gives readable Grafana legends. Set by the SDK. |
| Spans                              | `adsp.tenant.id`                   | Full tenant URN                                                             | Exact-match filtering; span attributes are not aggregated, so the length costs nothing.                      |
| Structured logs                    | `adsp_tenant_id`                   | Bare tenant id                                                              | Join with tenant metrics without parsing a URN.                                                              |

`adsp_tenant_id` always holds the bare tenant id from `toTenantMetricLabel`, in every signal, including the
structured JSON logs, so logs and metrics join on the same value.

Metric label values stay free of the URN's `:` and `/` because Grafana's regex formatting escapes them into
PromQL that does not parse; the URN prefix is constant, so the bare id loses nothing.

New tenant business metrics must label the tenant with `toTenantMetricLabel` and `TENANT_METRIC_LABEL`, so
their series match the reports:
```typescript
  import { TENANT_METRIC_LABEL, toTenantMetricLabel } from '@abgov/adsp-service-sdk';

  submissions.add(1, { [TENANT_METRIC_LABEL]: toTenantMetricLabel(form.tenantId), definition_id: definitionId });
```

`toTenantMetricLabel` accepts the tenant `AdspId`, the tenant URN string or a bare id. It never throws, so
recording cannot fail a request: with no tenant id it returns `undefined`, and otherwise it returns the trailing
URN segment as is. Code that puts the value into a query, such as PromQL, should call
`requireTenantMetricLabel` instead, which returns the same value but throws unless it is 1 to 100 of `A-Z`,
`a-z`, `0-9`, `_` and `-`.

### Scheduled jobs
Wrap a scheduled job so each run reports a span and its duration on `adsp.job.duration`:
```typescript
  import { instrumentJob } from '@abgov/adsp-service-sdk';
  import * as schedule from 'node-schedule';

  schedule.scheduleJob('0 1 * * *', instrumentJob('lock-stale-forms', lockJob, { logger }));
```

The SDK takes no scheduler dependency, so it wraps the job rather than scheduling it and the cron
expression stays with you. Each run is its own trace instead of being attributed to whatever was
active when the timer fired.

A job that throws is recorded on the span, counted under `adsp.job.result="error"`, and then
swallowed rather than rethrown. Schedulers do not handle a rejected job, so the unhandled rejection
would otherwise restart the service over one bad run -- which means a failing nightly job is
something to look for in metrics, not in a crash loop.

The job name is a metric label, so keep it constant. Per-run or per-tenant detail goes on the span,
where an attribute costs nothing:
```typescript
  schedule.scheduleJob(
    cron,
    instrumentJob('thread-cleanup', cleanupJob, {
      logger,
      attributes: { 'adsp.tenant.id': tenantId.toString() },
    })
  );
```

The job function is also handed its span, so a run can report how much work it actually did -- the
thing a duration alone will not tell you:
```typescript
  instrumentJob('lock-stale-forms', async (span) => {
    const locked = await lockStaleForms();
    span.setAttribute('adsp.job.items', locked);
  });
```

### Tracing
For a complete setup covering traces, metrics, logs, dashboards and alerts, follow [Observability onboarding](observability.md).

Pass the OTLP collector endpoint as `tracing` to export spans:
```typescript
  const capabilities = await initializePlatform(
    { ...parameters, tracing: environment.OTEL_EXPORTER_OTLP_ENDPOINT },
    { logger }
  );
  app.use(capabilities.traceHandler);
```

With tracing on, auto-instrumentation records HTTP, Express request handler, Mongoose, PostgreSQL, Redis and
amqplib spans without any code in the service. Request spans are named by route template, such as
`GET /form/v1/forms/:id`, and carry the tenant as `adsp.tenant.id` and `adsp.tenant.name`. Database statements are
removed before spans are exported, so query values never reach the trace store.

Instrumentation has to be in place before the instrumented modules load, so the SDK enables it when it is first
imported if `OTEL_EXPORTER_OTLP_ENDPOINT` is set. Import `@abgov/adsp-service-sdk` in `main.ts` before any module
that loads mongoose, pg, redis or amqplib, and supply the endpoint through that environment variable.

To opt out of an instrumentation, use the object form of the option:
```typescript
  tracing: { endpoint: environment.OTEL_EXPORTER_OTLP_ENDPOINT, autoInstrumentation: { redis: false } }
```
`autoInstrumentation: false` turns all of them off. `OTEL_NODE_DISABLED_INSTRUMENTATIONS=redis,express` does the
same without a code change, and also keeps the modules from being patched on import.

#### Trace IDs for callers
The trace handler tells each caller the trace of its request, so a failed request can be quoted to support:

- Responses of traced requests have a W3C `traceresponse` header, `00-<trace id>-<server span id>-<flags>`. Flags
  `01` mean the trace was sampled and exported; with a `sampleRate` below 1, a trace with flags `00` isn't in Tempo,
  but the request's logs still carry its `trace_id`. A browser on another origin reads the header only if the
  service's CORS settings expose it.
- Error responses include the trace ID as `traceId` (see [Error handling](#error-handling)). `getTraceId()` returns
  it for other responses or messages.
- The caller's `x-correlation-id` request header is recorded on the server span as `adsp.correlation.id` (its first
  128 characters), so a caller's own correlation ID finds the trace too.

To look up a quoted trace ID, open platform Grafana's **Explore → Tempo** and paste it in the TraceQL query. Then
search the service's OpenShift logs for the same `trace_id`, as in step 4 of
[Observability onboarding](observability.md). To find a trace by the caller's
correlation ID instead, run `{ span.adsp.correlation.id = "<correlation id>" }`. Tempo keeps traces for a limited
time (72 hours by default), so look them up soon; after that, only the logs carry the trace ID.
