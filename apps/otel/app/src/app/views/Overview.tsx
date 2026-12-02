export function Overview() {
  return (
    <div>
      <h1 className="view-title">OpenTelemetry on ADSP</h1>
      <p className="view-subtitle">
        Distributed observability — traces, metrics, and logs — for the Alberta Digital Service Platform.
      </p>

      <div className="card-grid" style={{ marginBottom: 32 }}>
        <div className="card">
          <div className="card-title">What is OpenTelemetry?</div>
          <p style={{ margin: 0, color: 'var(--text-muted)', fontSize: 14 }}>
            OpenTelemetry (OTel) is the CNCF standard for collecting and exporting telemetry signals — traces, metrics,
            and logs. It is vendor-neutral: you instrument once and route to Jaeger, Prometheus, Datadog, or any
            OTLP-compatible backend.
          </p>
        </div>
        <div className="card">
          <div className="card-title">ADSP SDK integration</div>
          <p style={{ margin: 0, color: 'var(--text-muted)', fontSize: 14 }}>
            <code>adsp-service-sdk</code>'s <code>initializePlatform()</code> already wires{' '}
            <code>NodeTracerProvider</code> and <code>MeterProvider</code> with OTLP exporters, manual HTTP span
            middleware, and job instrumentation helpers. New services get traces and metrics for free.
          </p>
        </div>
        <div className="card">
          <div className="card-title">This demo</div>
          <p style={{ margin: 0, color: 'var(--text-muted)', fontSize: 14 }}>
            The <code>apps/otel/</code> folder contains a full observability stack (OTel Collector → Jaeger + Prometheus
            → Grafana) and an Express demo service that illustrates 10 real ADSP use cases. Run with{' '}
            <code>docker compose up</code> from <code>apps/otel/</code>.
          </p>
        </div>
      </div>

      <div className="card">
        <div className="card-title">Three signals</div>
        <div className="card-grid" style={{ marginTop: 12 }}>
          {[
            {
              name: 'Traces',
              color: '#7c3aed',
              description:
                'End-to-end request journeys across services. Each span records what happened, how long it took, and whether it failed.',
            },
            {
              name: 'Metrics',
              color: '#0057b8',
              description:
                'Numerical measurements over time: request counts, error rates, latencies, queue depths, business KPIs.',
            },
            {
              name: 'Logs',
              color: '#16a34a',
              description:
                'Structured log entries correlated to traces via trace_id. Shipped to the OTel Collector and routed to your log backend.',
            },
          ].map((s) => (
            <div key={s.name} style={{ display: 'flex', gap: 12 }}>
              <div style={{ width: 4, borderRadius: 2, background: s.color, flexShrink: 0 }} />
              <div>
                <div style={{ fontWeight: 600, fontSize: 14, marginBottom: 4 }}>{s.name}</div>
                <div style={{ fontSize: 13, color: 'var(--text-muted)' }}>{s.description}</div>
              </div>
            </div>
          ))}
        </div>
      </div>

      <div className="card">
        <div className="card-title">Quick start</div>
        <pre>{`# Start the full stack (Collector + Jaeger + Prometheus + Grafana + demo service)
cd apps/otel
docker compose up

# Open the UIs
open http://localhost:16686   # Jaeger — traces
open http://localhost:9090    # Prometheus — metrics
open http://localhost:3001    # Grafana — dashboards (admin/admin)

# Send a trace
curl http://localhost:3100/traces/distributed

# Generate metrics
curl -X POST http://localhost:3100/business/load?rps=5\\&duration=5`}</pre>
      </div>
    </div>
  );
}
