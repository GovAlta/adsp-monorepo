export function Architecture() {
  return (
    <div>
      <h1 className="view-title">Architecture</h1>
      <p className="view-subtitle">How telemetry flows from ADSP services to Jaeger, Prometheus, and Grafana.</p>

      <div className="card" style={{ marginBottom: 24 }}>
        <div className="card-title">Signal flow</div>
        <pre style={{ fontSize: 12, lineHeight: 1.8 }}>{`
  ADSP Services (Node.js)
  ┌──────────────────────────────────────────────────────────┐
  │  form-service   pdf-service   notification-service  ...  │
  │        │               │               │                 │
  │   OTLP HTTP (traces+metrics)  OTLP HTTP (traces+metrics) │
  └─────────────────────┬────────────────────────────────────┘
                        │ :4318 (HTTP) / :4317 (gRPC)
                        ▼
           ┌────────────────────────┐
           │   OTel Collector       │
           │  receivers:            │
           │    otlp (http+grpc)    │
           │  processors:           │
           │    batch               │
           │    memory_limiter      │
           │    resource            │  ← adds adsp.platform attribute
           │    filter/health       │  ← drops /health spans
           │  exporters:            │
           │    jaeger (:14250)     │
           │    prometheus (:8889)  │
           │    debug               │
           └────────┬───────────────┘
                    │
         ┌──────────┴──────────┐
         │                     │
         ▼                     ▼
  ┌────────────┐      ┌──────────────────┐
  │   Jaeger   │      │   Prometheus     │
  │  :16686    │      │  scrapes :8889   │
  │  (traces)  │      │  (metrics)       │
  └──────┬─────┘      └────────┬─────────┘
         │                     │
         └──────────┬──────────┘
                    ▼
           ┌─────────────────┐
           │    Grafana       │
           │  :3001 (web)    │
           │  datasources:   │
           │    Prometheus   │
           │    Jaeger       │
           │  exemplars:     │
           │   trace_id link │  ← click a data point → open trace
           └─────────────────┘
`}</pre>
      </div>

      <div className="card-grid">
        {[
          {
            name: 'OTel Collector',
            port: '4317 (gRPC), 4318 (HTTP)',
            role: 'Central fan-out hub. Services send all signals here; the collector batches, filters, and routes them. Decouples services from backend choices.',
          },
          {
            name: 'Jaeger',
            port: '16686 (UI), 14250 (gRPC)',
            role: 'Distributed trace storage and UI. Query by service, tenant, operation, duration, or error. Supports dependency graph and service performance views.',
          },
          {
            name: 'Prometheus',
            port: '9090',
            role: "Time-series metrics database. Scrapes the collector's /metrics endpoint every 15s. Supports PromQL for SLO dashboards and alerting.",
          },
          {
            name: 'Grafana',
            port: '3001',
            role: 'Visualisation platform. Pre-provisioned with Prometheus + Jaeger datasources and exemplar trace linking. Admin: admin/admin in dev.',
          },
        ].map((c) => (
          <div key={c.name} className="card">
            <div className="card-title">{c.name}</div>
            <div style={{ fontSize: 12, color: 'var(--accent)', marginBottom: 8 }}>:{c.port}</div>
            <p style={{ margin: 0, fontSize: 14, color: 'var(--text-muted)' }}>{c.role}</p>
          </div>
        ))}
      </div>

      <div className="card" style={{ marginTop: 16 }}>
        <div className="card-title">ADSP SDK — what it wires automatically</div>
        <table>
          <thead>
            <tr>
              <th>Capability</th>
              <th>SDK helper</th>
              <th>What it emits</th>
            </tr>
          </thead>
          <tbody>
            {[
              [
                'HTTP span middleware',
                'createTraceHandler(tracer)',
                'SERVER span per request, injects x-trace-id header',
              ],
              [
                'DB auto-instrumentation',
                'PgInstrumentation, MongooseInstrumentation',
                'CLIENT span per query with SQL statement',
              ],
              [
                'Background job wrapping',
                'instrumentJob(tracer, meter, name, tenantId, fn)',
                'Root span + adsp.jobs.* metrics',
              ],
              [
                'OTLP trace export',
                'NodeTracerProvider + BatchSpanProcessor',
                'Sends spans to Collector :4318/v1/traces',
              ],
              [
                'OTLP metric export',
                'MeterProvider + PeriodicExportingMetricReader',
                'Pushes metrics every 10s to :4318/v1/metrics',
              ],
              [
                'W3C propagation',
                'W3CTraceContextPropagator',
                'traceparent header in/out for cross-service correlation',
              ],
            ].map(([cap, helper, emits]) => (
              <tr key={cap}>
                <td style={{ fontWeight: 500 }}>{cap}</td>
                <td>
                  <code>{helper}</code>
                </td>
                <td style={{ color: 'var(--text-muted)', fontSize: 13 }}>{emits}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
