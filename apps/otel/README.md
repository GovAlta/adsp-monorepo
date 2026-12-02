# ADSP OpenTelemetry

Distributed observability demo and reference implementation for the Alberta Digital Service Platform monorepo.

## What's here

```
apps/otel/
├── docker-compose.yml              # Full local stack (Collector + Jaeger + Prometheus + Grafana)
├── collector/
│   └── otel-collector-config.yml  # Receiver → processor → exporter pipeline
├── prometheus/
│   └── prometheus.yml             # Scrape config
├── grafana/
│   └── provisioning/              # Auto-provisioned datasources + dashboards
├── service/                       # Express demo service (Nx project: otel-service)
│   └── src/
│       ├── telemetry.ts           # OTel bootstrap (copy this into any service)
│       ├── main.ts                # Express server
│       ├── metrics/
│       │   └── business.metrics.ts  # All 10+ ADSP business metric definitions
│       ├── routes/
│       │   ├── health.router.ts
│       │   ├── traces.router.ts   # 8 trace demo endpoints
│       │   ├── metrics.router.ts  # Business metric demo endpoints
│       │   └── business.router.ts # End-to-end workflow scenarios
│       ├── simulators/
│       │   ├── db.simulator.ts    # Postgres + MongoDB span simulation
│       │   └── queue.simulator.ts # RabbitMQ producer/consumer span simulation
│       └── jobs/
│           └── background.jobs.ts # Background job instrumentation (SDK pattern)
└── app/                           # React SPA (Nx project: otel-app)
    └── src/app/views/
        ├── Overview.tsx           # What is OTel + quick start
        ├── UseCases.tsx           # 10 use cases with code examples
        ├── Architecture.tsx       # Signal flow + component table
        ├── Services.tsx           # Instrumentation status per ADSP service
        └── Setup.tsx              # 8-step setup guide
```

## Quick start

```bash
cd apps/otel
docker compose up
```

| UI | URL | Credentials |
|---|---|---|
| Demo service API | http://localhost:3100 | — |
| Jaeger (traces) | http://localhost:16686 | — |
| Prometheus (metrics) | http://localhost:9090 | — |
| Grafana (dashboards) | http://localhost:3001 | admin / admin |

## Demo endpoints

### Traces

```bash
curl http://localhost:3100/traces/simple           # single span
curl http://localhost:3100/traces/nested           # waterfall of child spans
curl http://localhost:3100/traces/db               # PostgreSQL + MongoDB auto-instrumentation
curl http://localhost:3100/traces/slow-query       # slow query event
curl http://localhost:3100/traces/distributed      # producer → consumer across services
curl http://localhost:3100/traces/error            # error span with recorded exception
curl http://localhost:3100/traces/tenant/abc-123   # tenant-scoped attributes
curl http://localhost:3100/traces/external         # outbound CLIENT span
```

### Metrics

```bash
curl -X POST http://localhost:3100/metrics/form-submit    -H 'Content-Type: application/json' -d '{"tenantId":"demo"}'
curl -X POST http://localhost:3100/metrics/pdf-generate   -H 'Content-Type: application/json' -d '{"tenantId":"demo"}'
curl -X POST http://localhost:3100/metrics/event-publish  -H 'Content-Type: application/json' -d '{"tenantId":"demo","namespace":"form-service","eventName":"form-submitted"}'
curl -X POST http://localhost:3100/metrics/notification-send -H 'Content-Type: application/json' -d '{"tenantId":"demo","channel":"email"}'
curl -X POST http://localhost:3100/metrics/file-upload    -H 'Content-Type: application/json' -d '{"tenantId":"demo","bytes":102400}'
curl -X POST http://localhost:3100/metrics/script-run     -H 'Content-Type: application/json' -d '{"tenantId":"demo"}'
```

### Business workflows (end-to-end)

```bash
# Full form-submit workflow: validate → save → event → PDF generation
curl -X POST http://localhost:3100/business/form-submit \
  -H 'Content-Type: application/json' -d '{"tenantId":"demo","formId":"my-form"}'

# RED metrics load test (rps=5, duration=5s)
curl -X POST 'http://localhost:3100/business/load?rps=5&duration=5' \
  -H 'Content-Type: application/json' -d '{"tenantId":"demo"}'
```

## 10 ADSP use cases

| # | Use case | Signal | Demo endpoint |
|---|---|---|---|
| 1 | HTTP request tracing | Trace | `GET /traces/simple` |
| 2 | Nested / child spans | Trace | `GET /traces/nested` |
| 3 | Database query tracing | Trace | `GET /traces/db` |
| 4 | Distributed tracing | Trace | `GET /traces/distributed` |
| 5 | Background job instrumentation | Both | `POST /business/notify` |
| 6 | ADSP business metrics | Metric | `POST /metrics/form-submit` |
| 7 | Error tracking | Trace | `GET /traces/error` |
| 8 | Tenant-scoped observability | Both | `GET /traces/tenant/:id` |
| 9 | RED metrics (HTTP) | Metric | `POST /business/load` |
| 10 | SLO monitoring | Metric | `POST /business/load` |

## Adding OTel to a service

1. Set `OTEL_EXPORTER_OTLP_ENDPOINT=http://otel-collector:4318` in your env/ConfigMap.
2. If using `adsp-service-sdk`: `initializePlatform()` wires everything — no extra code needed.
3. If not using the SDK: copy `service/src/telemetry.ts` and call `setupTelemetry()` as the **first** line of `main.ts`.
4. Add `createHttpSpanMiddleware(tracer)` (or `createTraceHandler` from the SDK) to your Express app.
5. Add business metrics in a `business.metrics.ts` file following the patterns in this demo.

See the Setup Guide view in the React app (`http://localhost:4200`) for step-by-step details.

## Nx projects

```bash
# Build the demo service
npx nx build otel-service

# Serve the demo service (hot reload)
npx nx serve otel-service

# Build the React app
npx nx build otel-app

# Serve the React app (proxies API to :3100)
npx nx serve otel-app
```
