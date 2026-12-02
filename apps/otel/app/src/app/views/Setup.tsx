interface Step {
  n: number;
  title: string;
  code: string;
  note?: string;
}

const STEPS: Step[] = [
  {
    n: 1,
    title: 'Verify packages in root package.json',
    code: `# These are already in the monorepo root:
@opentelemetry/api
@opentelemetry/sdk-trace-node
@opentelemetry/sdk-metrics
@opentelemetry/exporter-trace-otlp-http
@opentelemetry/exporter-metrics-otlp-http
@opentelemetry/resources
@opentelemetry/instrumentation
@opentelemetry/instrumentation-pg
@opentelemetry/instrumentation-mongoose

# Optional — add for full auto-instrumentation:
npm install @opentelemetry/instrumentation-http \\
            @opentelemetry/instrumentation-express \\
            @opentelemetry/instrumentation-amqplib`,
    note: 'All OTel packages are already at root — no per-service install needed in the monorepo.',
  },
  {
    n: 2,
    title: 'Use initializePlatform() from adsp-service-sdk',
    code: `// main.ts
import { AdspId, initializePlatform } from '@abgov/adsp-service-sdk';

const { directory, tenantService, traceProvider, meterProvider } =
  await initializePlatform({
    serviceId: AdspId.parse('urn:ads:platform:my-service'),
    displayName: 'My Service',
    description: 'Does something useful',
    // OTel config is auto-read from env vars:
    // OTEL_EXPORTER_OTLP_ENDPOINT, OTEL_SERVICE_NAME, etc.
  });

// The SDK sets up NodeTracerProvider + MeterProvider automatically.
// createTraceHandler() gives you the HTTP span middleware.`,
    note: 'If your service already calls initializePlatform(), OTel is wired — just set OTEL_EXPORTER_OTLP_ENDPOINT.',
  },
  {
    n: 3,
    title: 'Set environment variables',
    code: `# .env (never commit — use OpenShift secrets in production)
OTEL_EXPORTER_OTLP_ENDPOINT=http://otel-collector:4318
OTEL_SERVICE_NAME=my-service
OTEL_SERVICE_VERSION=1.2.0
OTEL_ENVIRONMENT=development
OTEL_SAMPLE_RATE=1.0        # 1.0 = 100% (use 0.1 in prod)
OTEL_EXPORT_INTERVAL_MS=10000`,
    note: 'In OpenShift, inject these from a ConfigMap or Secret rather than committing them.',
  },
  {
    n: 4,
    title: 'Add HTTP span middleware',
    code: `// main.ts (after initializePlatform)
import { createTraceHandler } from '@abgov/adsp-service-sdk';

const tracer = trace.getTracer(serviceId.toString());

app.use((req, res, next) => {
  if (req.path === '/health') return next();
  createTraceHandler(tracer)(req, res, next);
});

// Every request now creates a SERVER span with:
// - http.method, http.url, http.status_code
// - adsp.tenant_id  (from req.tenant if set)
// - x-trace-id response header`,
  },
  {
    n: 5,
    title: 'Instrument background jobs',
    code: `// Using ADSP SDK's instrumentJob helper
import { instrumentJob } from '@abgov/adsp-service-sdk';

// Wraps the fn in a root span + records adsp.jobs.* metrics
const result = await instrumentJob(
  tracer, meter,
  'pdf.generate-batch',   // job name
  tenantId,               // for attribute adsp.tenant_id
  async () => {
    // ... your job logic
    return pdfBuffer;
  }
);`,
  },
  {
    n: 6,
    title: 'Add business metrics',
    code: `// In a dedicated business.metrics.ts file
const meter = metrics.getMeter('my-service');

export const formSubmissions = meter.createCounter('adsp.form.submissions', {
  description: 'Form submissions received',
  unit: '{submission}',
});

// Record at the business-logic layer (not in the HTTP handler)
formSubmissions.add(1, {
  'adsp.tenant_id': tenantId,
  'adsp.form_id': formId,
  'adsp.form.type': formType,
});`,
  },
  {
    n: 7,
    title: 'Run the local observability stack',
    code: `cd apps/otel
docker compose up -d

# Verify collector is receiving data
curl http://localhost:13133/           # health check
curl http://localhost:8889/metrics     # Prometheus scrape endpoint

# Open the UIs
open http://localhost:16686   # Jaeger
open http://localhost:9090    # Prometheus
open http://localhost:3001    # Grafana (admin/admin)`,
  },
  {
    n: 8,
    title: 'Deploy collector to OpenShift (adsp-dev)',
    code: `# Apply the collector ConfigMap and Deployment
# (see apps/otel/k8s/ for manifests — not yet created)
oc apply -f apps/otel/k8s/collector-configmap.yaml
oc apply -f apps/otel/k8s/collector-deployment.yaml
oc apply -f apps/otel/k8s/collector-service.yaml

# Update your service to point at the in-cluster collector:
# OTEL_EXPORTER_OTLP_ENDPOINT=http://otel-collector:4318`,
    note: 'For production, run the collector as a DaemonSet so each node has a local collector endpoint.',
  },
];

export function Setup() {
  return (
    <div>
      <h1 className="view-title">Setup Guide</h1>
      <p className="view-subtitle">Add OpenTelemetry to any ADSP Node.js service in 8 steps.</p>

      <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
        {STEPS.map((step) => (
          <div key={step.n} className="card">
            <div style={{ display: 'flex', gap: 12, alignItems: 'flex-start' }}>
              <div
                style={{
                  width: 32,
                  height: 32,
                  borderRadius: '50%',
                  background: 'var(--accent)',
                  color: '#fff',
                  fontWeight: 700,
                  fontSize: 14,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  flexShrink: 0,
                }}
              >
                {step.n}
              </div>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div className="card-title" style={{ marginBottom: 8 }}>
                  {step.title}
                </div>
                <pre style={{ margin: 0 }}>{step.code}</pre>
                {step.note && (
                  <div
                    style={{
                      marginTop: 10,
                      padding: '8px 12px',
                      background: 'var(--accent-light)',
                      borderRadius: 6,
                      fontSize: 13,
                      color: 'var(--accent)',
                    }}
                  >
                    {step.note}
                  </div>
                )}
              </div>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
