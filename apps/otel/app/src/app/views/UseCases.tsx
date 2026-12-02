interface UseCase {
  id: number;
  title: string;
  service: string;
  signal: 'trace' | 'metric' | 'both';
  endpoint: string;
  description: string;
  code: string;
}

const USE_CASES: UseCase[] = [
  {
    id: 1,
    title: 'HTTP request tracing',
    service: 'All services',
    signal: 'trace',
    endpoint: 'GET /traces/simple',
    description:
      'Every inbound HTTP request creates a SERVER span with method, URL, status code, and tenant ID. The ADSP SDK provides createTraceHandler() for this.',
    code: `// In your service's main.ts (after initializePlatform)
app.use(createTraceHandler(tracer));

// Each request span includes:
// - http.method, http.url, http.status_code
// - adsp.tenant_id  (from the JWT)
// - x-trace-id response header for client correlation`,
  },
  {
    id: 2,
    title: 'Nested / child spans',
    service: 'form-service, pdf-service',
    signal: 'trace',
    endpoint: 'GET /traces/nested',
    description:
      'Complex operations create child spans for each stage: validate → fetch-config → process. Jaeger shows the full waterfall.',
    code: `const parentSpan = tracer.startSpan('process-form');
context.with(trace.setSpan(context.active(), parentSpan), () => {
  // child spans inherit parent automatically
  const child = tracer.startSpan('validate-payload');
  child.end();
});
parentSpan.end();`,
  },
  {
    id: 3,
    title: 'Database query tracing',
    service: 'form-service, file-service',
    signal: 'trace',
    endpoint: 'GET /traces/db',
    description:
      'PgInstrumentation and MongooseInstrumentation auto-patch require() and emit CLIENT spans for every query, including the SQL statement.',
    code: `// In telemetry.ts — registered once at startup
registerInstrumentations({
  instrumentations: [
    new PgInstrumentation({
      enhancedDatabaseReporting: true,  // captures SQL params
      addSqlCommenterCommentToQueries: true,
    }),
    new MongooseInstrumentation(),
  ],
});
// Now every pg.query() and mongoose.find() emits a span automatically.`,
  },
  {
    id: 4,
    title: 'Distributed tracing (cross-service)',
    service: 'form-service → notification-service',
    signal: 'trace',
    endpoint: 'GET /traces/distributed',
    description:
      'W3C traceparent header propagates the trace context across service boundaries. Jaeger shows the full call graph as a single trace.',
    code: `// Producer: inject context into outbound headers
const headers: Record<string, string> = {};
propagation.inject(context.active(), headers);
await publishToRabbitMQ(exchange, routingKey, payload, headers);

// Consumer: extract context from inbound headers
const parentCtx = propagation.extract(context.active(), msg.properties.headers);
context.with(parentCtx, () => {
  const span = tracer.startSpan('process-event', { kind: SpanKind.CONSUMER });
  // ... process
  span.end();
});`,
  },
  {
    id: 5,
    title: 'Background job instrumentation',
    service: 'pdf-service, notification-service',
    signal: 'both',
    endpoint: 'POST /business/notify',
    description:
      "The ADSP SDK's instrumentJob() wraps background work in a root span and records duration + error rate as metrics.",
    code: `// Using the ADSP SDK helper
const { result } = await instrumentJob(tracer, meter, 'pdf.generate-batch', tenantId, async () => {
  for (const page of pages) {
    await renderPage(page);  // child spans per page
  }
  return pdfBuffer;
});
// Metrics emitted: adsp.jobs.running, adsp.jobs.duration, adsp.jobs.failures`,
  },
  {
    id: 6,
    title: 'ADSP business metrics',
    service: 'All services',
    signal: 'metric',
    endpoint: 'POST /metrics/form-submit',
    description:
      'Service-level business KPIs: form submissions, PDF generation time, event throughput, notification delivery rate, file upload sizes.',
    code: `// Define once in business.metrics.ts
const formSubmissions = meter.createCounter('adsp.form.submissions');
const submissionDuration = meter.createHistogram('adsp.form.submission.duration', { unit: 'ms' });

// Record at the business logic layer
formSubmissions.add(1, { 'adsp.tenant_id': tenantId, 'adsp.form_id': formId });
submissionDuration.record(elapsedMs, { 'adsp.tenant_id': tenantId });`,
  },
  {
    id: 7,
    title: 'Error tracking',
    service: 'All services',
    signal: 'trace',
    endpoint: 'GET /traces/error',
    description:
      'Exceptions are recorded on the active span with span.recordException(). Jaeger marks the span as error=true and shows the stack trace.',
    code: `try {
  await callDownstreamService();
} catch (err) {
  span.recordException(err);
  span.setStatus({ code: SpanStatusCode.ERROR, message: err.message });
  span.setAttribute('error.type', err.constructor.name);
  throw err;  // let it propagate — the span already captured it
} finally {
  span.end();
}`,
  },
  {
    id: 8,
    title: 'Tenant-scoped observability',
    service: 'All services',
    signal: 'both',
    endpoint: 'GET /traces/tenant/:id',
    description:
      'Every span and metric carries adsp.tenant_id as an attribute. Grafana dashboards can filter by tenant; Jaeger search supports it too.',
    code: `// Add tenant context to every span in the middleware
span.setAttributes({
  'adsp.tenant_id': req.tenant?.id ?? 'unknown',
  'adsp.tenant_name': req.tenant?.name ?? 'unknown',
});

// Prometheus query: filter by tenant
// rate(adsp_form_submissions_total{adsp_tenant_id="my-tenant"}[5m])`,
  },
  {
    id: 9,
    title: 'RED metrics (HTTP)',
    service: 'All services',
    signal: 'metric',
    endpoint: 'POST /business/load',
    description:
      'Rate, Errors, Duration — the golden signals for every service. Collected from the HTTP span middleware and exported to Prometheus.',
    code: `// Grafana PromQL for ADSP service RED
// Rate:
rate(adsp_http_request_duration_ms_count[5m])

// Errors:
rate(adsp_http_request_errors_total[5m])

// Duration p99:
histogram_quantile(0.99,
  rate(adsp_http_request_duration_ms_bucket[5m])
)`,
  },
  {
    id: 10,
    title: 'SLO monitoring',
    service: 'form-service, pdf-service',
    signal: 'metric',
    endpoint: 'POST /business/load',
    description:
      'SLOs are defined as Prometheus recording rules and visualised in Grafana. Alert when error_rate > 1% or p99_latency > 2 s.',
    code: `# prometheus/rules.yml
groups:
  - name: adsp.slos
    rules:
      - alert: FormSubmissionP99High
        expr: |
          histogram_quantile(0.99,
            rate(adsp_form_submission_duration_ms_bucket[5m])
          ) > 2000
        for: 5m
        labels:
          severity: warning
        annotations:
          summary: "Form submission p99 > 2s"`,
  },
];

export function UseCases() {
  return (
    <div>
      <h1 className="view-title">10 ADSP OTel Use Cases</h1>
      <p className="view-subtitle">Each use case maps to a real ADSP service operation with a live demo endpoint.</p>

      <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
        {USE_CASES.map((uc) => (
          <div key={uc.id} className="card">
            <div style={{ display: 'flex', gap: 12, alignItems: 'flex-start', flexWrap: 'wrap' }}>
              <span
                style={{
                  width: 28,
                  height: 28,
                  borderRadius: '50%',
                  background: 'var(--accent-light)',
                  color: 'var(--accent)',
                  fontWeight: 700,
                  fontSize: 13,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  flexShrink: 0,
                }}
              >
                {uc.id}
              </span>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', marginBottom: 6 }}>
                  <span className="card-title" style={{ margin: 0 }}>
                    {uc.title}
                  </span>
                  <span className="tag">{uc.signal}</span>
                  <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>{uc.service}</span>
                </div>
                <p style={{ margin: '0 0 12px', fontSize: 14, color: 'var(--text-muted)' }}>{uc.description}</p>
                <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 8 }}>
                  <code style={{ fontSize: 12 }}>{uc.endpoint}</code>
                </div>
                <pre style={{ margin: 0 }}>{uc.code}</pre>
              </div>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
