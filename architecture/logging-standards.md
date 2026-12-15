# Logging standards

Use the shared SDK or Core Common logger. Both use `createLogFormat()` to write one JSON object per line with `timestamp`, `level`, `message` and `service`. Only `NODE_ENV=development` or `local` uses coloured Winston text. Do not create a service-specific format unless there is an approved compatibility requirement.

## Severity and log level

The Core Common logger orders levels as `critical`, `alert`, `error`, `warn`, `info`, `debug`, and `verbose`.

| Level      | Use                                                                     |
| ---------- | ----------------------------------------------------------------------- |
| `critical` | Service availability or integrity failure requiring immediate response. |
| `alert`    | A condition requiring operator action before it becomes critical.       |
| `error`    | An operation failed and could not complete normally.                    |
| `warn`     | A recoverable or degraded condition worth investigating.                |
| `info`     | Normal lifecycle events and useful operational milestones.              |
| `debug`    | Diagnostic detail useful during development or an investigation.        |
| `verbose`  | High-volume implementation detail for short-lived local diagnosis.      |

Use `info` in production and staging by default. Use `debug` in development and test environments when the additional volume is useful. Reserve `verbose` for local or time-bounded diagnosis, and restore the normal level afterward. A configured level includes all more severe levels; do not change an event's severity merely to make it visible at the current level.

## Message and metadata

Write a stable, human-readable message and attach queryable context as metadata. Reuse these keys consistently where applicable: `context`, `operation`, `tenant`, `tenantId`, resource identifiers, and retry or attempt counts. Do not put credentials, tokens, session values, or unnecessary personal information in either the message or metadata.

JSON logs use `trace_id` and `span_id` from a supplied W3C `trace` or the active OpenTelemetry span. Without a local span, the request's valid incoming `traceparent` supplies only `trace_id`. Do not synthesize IDs for logging. The bare `adsp_tenant_id` is derived from explicit tenant metadata or the resolved request or user tenant, using the same convention as tenant metrics.

`traceHandler` records traced requests at `info` on completion or disconnect, except completed 2xx GETs to `/health`, `/health/live` and `/health/ready`, which log at `debug`.

## Structured errors

Use a message plus an own, top-level `error` metadata field:

```typescript
logger.error('Configuration update failed.', {
  error,
  context: 'ConfigurationUpdate',
  operation: 'applyUpdate',
  tenantId,
});
```

For this supported pattern, `safeErrorFormat()` replaces a native `Error` with a bounded plain object before trace, timestamp and output formatting. Native errors, Axios errors, causes, and aggregate members are serialized. Stack and origin are disabled, and each serialized Error is limited to 8,192 bytes. Caller-owned errors and metadata are not mutated.

Redaction is best effort, not universal credential or PII protection. It does not make unrelated metadata safe. Unsupported primary or secondary Error arguments, pre-interpolated messages, nested errors, proxy-wrapped or hostile values that cannot be safely inspected, and unusual `SPLAT` values may retain existing Winston rendering behaviour. Never rely on logging redaction as the only control for sensitive data.

## Loki compatibility

Loki rules extract the collector's outer JSON `message` and use the application JSON `level` and `message`, never the collector severity. During rolling deployments, they also accept these legacy Winston prefixes, with or without ANSI colour codes:

- `critical: ` or `alert: ` for critical alerts;
- `error: ` for error alerts;
- `warn: ` must not match either alert expression.

Coordinate formatter changes with the Loki rules. Keep structured JSON, ANSI and plain-prefix fixtures passing.

## Follow-up audit

A lightweight production TypeScript search found unsupported patterns that predate this standard:

- pre-interpolated errors such as ``logger.error(`Operation failed: ${err}`)`` are widespread in applications and SDK utilities;
- raw primary Error calls remain in `apps/tenant-management-api/src/main.ts` and `libs/core-common/src/assert.ts`;
- raw secondary Error arguments occur in service startup and cleanup paths, including `apps/file-service/src/main.ts`, `apps/tenant-management-api/src/main.ts`, and `apps/pdf-service/src/puppeteer.ts`.

These patterns can bypass structured serialization and redaction. Follow up in separately reviewed, service-scoped changes: inventory and risk-rank the call sites, migrate them to `{ error }`, add rendered-output regression tests for sensitive paths, and consider an approved lint rule after migrations are complete. Do not treat this audit as evidence that existing messages contain credentials or personal information.
