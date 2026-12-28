# adsp-service-sdk

Node.js SDK for building services on the Alberta Digital Service Platform (ADSP). Tenant product teams use
it to build services for their own tenant; platform teams use it to build multi-tenant platform services.
It is published to npm as `@abgov/adsp-service-sdk`.

## Install

```bash
npm i @abgov/adsp-service-sdk
```

Inside this monorepo, import it by the `@abgov/adsp-service-sdk` path alias in `tsconfig.base.json`.

**Upgrade note: log format change.** The default logger now writes JSON instead of `level: message`
unless `NODE_ENV` is `development` or `local`. This includes environments where `NODE_ENV` is unset.
Before upgrading, update any alerts or parsers that match prefixes such as `error:` to also check
the application JSON `level` field. Keep both formats during rollout and rollback.

## Usage

The SDK needs a confidential Keycloak client with a service account. See
[Setting up a service account](../../docs/platform/platform-node-sdk.md#setting-up-a-service-account).

### Tenant service: `initializeService`

Use `initializeService` for a service that runs in a single tenant. Pass the tenant's realm; the service
account token determines the tenant.

```typescript
import { AdspId, initializeService } from '@abgov/adsp-service-sdk';
import * as passport from 'passport';

const serviceId = AdspId.parse(environment.CLIENT_ID); // e.g. urn:ads:my-tenant:my-service
const { tenantStrategy, configurationHandler, eventService, healthCheck } = await initializeService(
  {
    serviceId,
    displayName: 'My service',
    description: 'Example of a tenant service.',
    realm: environment.TENANT_REALM,
    clientSecret: environment.CLIENT_SECRET,
    accessServiceUrl: new URL(environment.KEYCLOAK_ROOT_URL),
    directoryUrl: new URL(environment.DIRECTORY_URL),
    roles: [],
    events: [],
  },
  { logger },
);

passport.use('tenant', tenantStrategy);
```

`initializeService` returns the same capabilities as `initializePlatform`, except `tenantService` and
`tenantHandler`. Its `configurationHandler` and `metricsHandler` are bound to the service's own tenant, and
`clearCached(serviceId)` takes only a service ID.

### Platform service: `initializePlatform`

Use `initializePlatform` for a multi-tenant platform service. It always uses the `core` realm, so it does not
take a `realm` option; its `tenantStrategy` accepts tokens from any tenant realm.

```typescript
import { AdspId, initializePlatform } from '@abgov/adsp-service-sdk';

const serviceId = AdspId.parse(environment.CLIENT_ID); // e.g. urn:ads:platform:my-service
const { coreStrategy, tenantStrategy, tenantHandler, configurationHandler } = await initializePlatform(
  {
    serviceId,
    displayName: 'My platform service',
    description: 'Example of a platform service.',
    clientSecret: environment.CLIENT_SECRET,
    accessServiceUrl: new URL(environment.KEYCLOAK_ROOT_URL),
    directoryUrl: new URL(environment.DIRECTORY_URL),
    configuration: { schema: configurationSchema, description: 'Configuration of my service.' },
    events: [],
    roles: [],
    notifications: [],
  },
  { logger },
);
```

An optional third argument injects existing `directory`, `tenantService`, `configurationService`,
`eventService` or `auditService` implementations.

The second argument is either a winston `Logger` or `{ logger?, logLevel? }`; without a logger, the SDK
creates one. The default logger uses `createLogFormat()`: coloured text for `NODE_ENV=development`
or `local`, otherwise one JSON line with `timestamp`, `level`, `message`, `service` and, when
known, `trace_id`, `span_id` and the bare `adsp_tenant_id`. Mount `traceHandler` before routes
to include request context. In JSON mode, traced requests log at `info` except completed 2xx
GETs to `/health`, `/health/live` and `/health/ready`, which log at `debug`. An injected Winston
logger controls its own format; use `createLogFormat()` with `defaultMeta: { service }` to match.

### Options

Both functions take the `ServiceRegistration` fields, which the SDK registers with the platform
asynchronously on startup:

- `serviceId`, `displayName`, `description` (required).
- `roles`, `configuration` (`configurationSchema` is deprecated), `events`, `eventStreams`, `fileTypes`,
  `notifications`, `values`, `auditActions`, and `serviceConfigurations` for other platform services.

Connection options: `clientSecret`, `accessServiceUrl`, `directoryUrl`, and `realm` (`initializeService`
only). Optional: `configurationConverter`, `combineConfiguration`, `enableConfigurationInvalidation`,
`useLongConfigurationCacheTTL`, `additionalExtractors`, `tracing`, `metrics`, `audit`, and `ignoreServiceAud`
(`initializePlatform` only).

Telemetry carries the resource attributes `service.name`, `service.version` and `service.instance.id`. The
instance id is `OTEL_SERVICE_INSTANCE_ID` when set, otherwise the host name (the pod name on OpenShift), so each
replica exports its own series instead of overwriting the others.

### Tracing and auto-instrumentation

`tracing` takes the OTLP endpoint, or `{ endpoint, sampleRate?, headers?, autoInstrumentation? }`. When tracing is
enabled, OpenTelemetry auto-instrumentation records spans for HTTP (incoming and outgoing), Express request
handlers, Mongoose, PostgreSQL (`pg`, including through knex), Redis (`redis` v2 to v5) and amqplib (including
through amqp-connection-manager), with no service code.

- Database statements are never exported: a span processor removes `db.statement` and `db.query.text`.
- Server spans keep the SDK naming, `GET /form/v1/forms/:id` (or `GET <unmatched>`), with `http.route`,
  `adsp.tenant.id` and `adsp.tenant.name`. They also carry `http.method`, `http.target` and `http.status_code`,
  which the collector's filters and span metrics use.
- Database spans are only recorded inside a trace, e.g. a request or an `instrumentJob` run.
- Requests made with the default axios instance keep the SDK's own client spans; other HTTP clients get
  `<method> <host>` client spans, but only inside a trace.
- Responses of traced requests carry a W3C `traceresponse` header, `00-<trace id>-<server span id>-<flags>`, and
  the caller's `x-correlation-id` is recorded on the server span as `adsp.correlation.id` (its first 128
  characters). `getTraceId()` returns the trace ID of the current request or job, and `createErrorHandler` puts it in
  error responses as `traceId`.

With both `metrics` and `tracing` configured, the SDK attaches the slowest sampled request per
`http.server.request.duration` series in each export interval as an OTLP exemplar (up to 2,000 series
per provider). The trace ID and span ID travel only on the exemplar, never as metric labels. Requests
without a sampled local span and the collector-filtered `GET /` and `GET /health` still count towards
the histogram but do not supply exemplars. `isCollectorFilteredRequest` matches the collector's
`filter/drop-low-value-http-spans` in `.openshift/observability/observability-stack.yml`. Both SDK
tracing paths set `http.target` without the query string, so `GET /health?check=true` is filtered
but `GET /health/ready` is not.

`HttpDurationExemplars.createExporter` follows the [upstream Node HTTP exporter](https://github.com/open-telemetry/opentelemetry-js/blob/experimental/v0.222.0/experimental/packages/opentelemetry-exporter-metrics-otlp-http/src/platform/node/OTLPMetricExporter.ts)
with a custom serializer. Upgrade `@opentelemetry/exporter-metrics-otlp-http`, `@opentelemetry/otlp-exporter-base`
and `@opentelemetry/otlp-transformer` together from the 0.222 line and recheck the delegate and wire format.

Opt out of all auto-instrumentation, or of individual instrumentations (`http`, `express`, `mongoose`, `pg`,
`redis`, `amqplib`):

```typescript
tracing: { endpoint: environment.OTEL_EXPORTER_OTLP_ENDPOINT, autoInstrumentation: { redis: false } },
// or autoInstrumentation: false
```

Instrumentation patches a module when it is loaded, so it has to be enabled before the service loads mongoose, pg,
redis or amqplib -- and `initializePlatform` runs after the service's imports. The SDK therefore enables it when it
is first imported, if `OTEL_EXPORTER_OTLP_ENDPOINT` is set; `initializePlatform` then applies `autoInstrumentation`
or, without `tracing`, turns everything off again. This means:

- **Import `@abgov/adsp-service-sdk` before any module that imports mongoose, pg, redis or amqplib** (for example
  your `./mongo` or `./amqp` modules). `http`, `https` and `express` may be imported first.
- Set the endpoint through `OTEL_EXPORTER_OTLP_ENDPOINT`. A `tracing` endpoint that comes from anywhere else is
  applied late, and modules loaded before `initializePlatform` are not instrumented.
- `OTEL_NODE_DISABLED_INSTRUMENTATIONS` (comma separated, e.g. `redis,express`) keeps instrumentations from being
  enabled at all, including on import.

### Capabilities

| Capability                                     | Description                                                                  |
| ---------------------------------------------- | ---------------------------------------------------------------------------- |
| `tenantStrategy`, `coreStrategy`               | Passport strategies that verify tenant and core bearer tokens.               |
| `tenantHandler`                                | Express middleware that sets `req.tenant` (`initializePlatform` only).       |
| `tenantService`                                | Client for tenant information (`initializePlatform` only).                   |
| `configurationHandler`, `configurationService` | Middleware that adds `req.getConfiguration()`, and the configuration client. |
| `clearCached`                                  | Clears cached configuration.                                                 |
| `directory`                                    | Service directory for looking up service and API URLs.                       |
| `eventService`                                 | Sends domain events (`send` logs failures, `sendOrThrow` raises them).       |
| `auditService`                                 | Records and queries audit events.                                            |
| `tokenProvider`                                | Provides the service account access token.                                   |
| `healthCheck`                                  | Checks the health of platform dependencies.                                  |
| `metricsHandler`, `traceHandler`               | Express middleware for request metrics and trace context.                    |
| `tracerProvider`, `meterProvider`              | OpenTelemetry providers, set when `tracing` or `metrics` is configured.      |
| `shutdownTelemetry`                            | Flushes and shuts down telemetry; registered on SIGTERM and SIGINT.          |
| `logger`                                       | Logger used by SDK components.                                               |

## Domain events

`eventService` offers two ways to send a domain event, which differ only in how a send failure reaches the
caller:

```typescript
const { eventService } = await initializeService({ ...serviceOptions, events: [CASE_UPDATED] }, { logger });

// Logs a send failure and resolves. The caller is not told.
eventService.send({ name: 'case-updated', timestamp: new Date(), payload: { id } });

// Rejects on a send failure, so the caller can react to it.
await eventService.sendOrThrow({ name: 'case-updated', timestamp: new Date(), payload: { id } });
```

Use `send` where the event reports work that has already succeeded and the caller has nothing useful to do
about a failure — most events are of this kind. Use `sendOrThrow` where the caller needs to know the event
was accepted, for example to retry it, record the failure against its own resource, or fail the request that
triggered it.

`sendOrThrow` rejects with the error from the underlying request, so `err.response.status` distinguishes an
event the service rejected (400) from an event service that could not publish it (503). Both methods log a
failure identically, so switching between them does not change what operators see.

Await `sendOrThrow` and handle its rejection. An unhandled rejection terminates the process on current Node
versions, which is why `send` keeps swallowing failures rather than becoming the throwing version.

Only events registered through the `events` service option can be sent; both methods reject an unregistered
event name.

## Audit

Define audit actions with the shared constants, register them with `auditActions`, and record events with
`auditService`:

```typescript
import {
  AuditAction,
  AuditCategories,
  AuditSeverities,
  BuiltInRetentionClasses,
  initializeService,
} from '@abgov/adsp-service-sdk';

const UPDATE_CASE: AuditAction = {
  name: 'case.update',
  version: 1,
  category: AuditCategories.Administrative,
  severity: AuditSeverities.Info,
  retentionClass: BuiltInRetentionClasses.Compliance,
};

const { auditService } = await initializeService({ ...serviceOptions, auditActions: [UPDATE_CASE] }, { logger });

const outcome = await auditService.record(UPDATE_CASE, { actor: { id: user.id, type: 'user' } });
if (outcome.status !== 'recorded') {
  logger.warn(`Audit event ${outcome.eventId} was not recorded: ${outcome.reason}`);
}
```

`AuditCategory` and `AuditSeverity` are string unions derived from the constants, so string literals remain
compatible. `retentionClass` is a string: applications may use custom class names such as `case-history` when
a matching retention period is configured. Built-in class constants specify names, not retention periods.

By default, each event is sent immediately in its own HTTP request. `record()` never rejects; `recorded`
means the service confirmed storage or an idempotent duplicate. Once all calls have settled, no `flush()` is
needed, but shutdown must still wait for in-flight requests.

For high-throughput workloads, opt into client-side batching with the `audit` option:

```typescript
const { auditService } = await initializeService(
  { ...serviceOptions, auditActions: [UPDATE_CASE], audit: { batchSize: 100, batchIntervalMs: 500 } },
  { logger },
);
```

Batching is enabled when `batchSize` is greater than 1; partial batches wait up to `batchIntervalMs` (500 ms
by default). Before shutdown, call `await auditService.flush()` if batches or unawaited records remain.

Both modes bound in-flight and retry memory, retry transient failures with the same `eventId`, and report the
`audit.client.dropped_events` metric. A failed delivery may already have been stored if its response was lost;
resend it with the same `eventId`. `AuditClientOptions` types the `audit` option, including request timeouts
and retry delays. See the [Audit service documentation](../../docs/services/audit-service.md).

## ADSP proxy authorization

The ADSP proxy checks the endpoint permissions of registered applications. For a request that it authorizes, it adds
the `x-adsp-authorization-mode: registered` header (`AUTHORIZATION_MODE_HEADER`). The users of these applications do
not hold service roles, so their tokens do not have the service audience.

The SDK Passport strategies trust the header only on a locked pod. A locked pod has the `adsp-proxy-lock: "on"` label,
and the `adsp-proxy-lock` NetworkPolicy lets only the proxy reach it. To let the SDK read the label, mount the pod
labels at `/etc/podinfo/labels` (`POD_LABELS_PATH`) with a Downward API volume. On a locked pod:

- With the header, the strategies accept a token without the service audience and set `user.isProxyAuthorized`.
- A header with any other value gets a 400 response.

On other pods, the strategies ignore the header.

The proxy replaces only the broad service-role check of an endpoint. Split that check from the tenant check:

```typescript
if (!isAllowedTenant(user, tenantId, true) || !hasServiceRole(user, ServiceRoles.PdfGenerator)) {
  throw new UnauthorizedUserError('generate PDF', user);
}
```

`hasServiceRole` passes for a proxy-authorized user. Keep `isAllowedUser` and `hasRequiredRole` for resource roles,
such as file type roles, and for roles that override a resource check, such as an admin role. These checks apply to a
proxy-authorized user as to any other user.

## Reference

Main exports from `src/index.ts`:

- **Initialization**: `initializeService`, `initializePlatform`.
- **Registration types**: `ServiceRegistration`, `ServiceRole`, `DomainEventDefinition`, `NotificationType`,
  `Channel`, `FileType`, `ValueDefinition`, `Stream`.
- **Access**: `authorize`, `isAllowedUser`, `isAllowedTenant`, `hasRequiredRole`, `hasServiceRole`, `AssertRole`,
  `AssertCoreRole`, `UnauthorizedUserError`, `User`, `TokenProvider`, `AUTHORIZATION_MODE_HEADER`,
  `REGISTERED_AUTHORIZATION_MODE`, `POD_LABELS_PATH`, `InvalidAuthorizationModeError`.
- **Audit**: `AuditCategories`, `AuditSeverities`, `BuiltInRetentionClasses`, `auditDetailsFromRequest`,
  `toAuditActor`, `AuditAction`, `AuditService`, `AuditClientOptions`.
- **Service clients (types)**: `ServiceDirectory`, `TenantService`, `Tenant`, `ConfigurationService`,
  `EventService`, `DomainEvent`.
- **Utilities**: `AdspId`, `adspId`, `GoAError`, `createErrorHandler`, `createValidationHandler`,
  `ValidationFailedError`, `retry`, `LimitToOne`, `toKebabName`.
- **Telemetry**: `instrumentJob`, `recordCacheResult`, `benchmark`, `startBenchmark`, `instrumentAxios`,
  `getContextTrace`, `getTraceId`, `toTenantMetricLabel`, `requireTenantMetricLabel`, `TENANT_METRIC_LABEL`. New tenant
  business metrics must label the tenant with `toTenantMetricLabel`; see
  [Tenant in metrics, spans and logs](../../docs/platform/platform-node-sdk.md#tenant-in-metrics-spans-and-logs).

## Development

```bash
npx nx test adsp-service-sdk
npx nx lint adsp-service-sdk
npx nx build adsp-service-sdk
```

The package is released to npm by semantic-release through the `release` target. Use conventional commits
with the project name as the scope, for example `fix(adsp-service-sdk): ...`; see [AGENTS.md](../../AGENTS.md).

## Links

- [Service SDK (Node.js) guide](../../docs/platform/platform-node-sdk.md), also on
  [GitHub Pages](https://govalta.github.io/adsp-monorepo/platform/platform-node-sdk.html).
- [ADSP Development Guide](https://govalta.github.io/adsp-monorepo).
