interface ServiceStatus {
  name: string;
  urn: string;
  traces: 'sdk' | 'manual' | 'none';
  metrics: 'sdk' | 'manual' | 'none';
  dbAuto: boolean;
  events: boolean;
  notes: string;
}

const SERVICES: ServiceStatus[] = [
  {
    name: 'form-service',
    urn: 'urn:ads:platform:form-service:v1',
    traces: 'sdk',
    metrics: 'sdk',
    dbAuto: true,
    events: true,
    notes: 'Uses initializePlatform() — full SDK instrumentation. MongoDB + PG auto-traced.',
  },
  {
    name: 'tenant-management-api',
    urn: 'urn:ads:platform:tenant-service:v2',
    traces: 'sdk',
    metrics: 'sdk',
    dbAuto: true,
    events: true,
    notes: 'Foundation service. High-value to trace: every other service depends on it.',
  },
  {
    name: 'directory-service',
    urn: 'urn:ads:platform:directory-service:v2',
    traces: 'sdk',
    metrics: 'sdk',
    dbAuto: true,
    events: false,
    notes: 'Read-heavy. Cache-hit/miss metrics would be valuable additions.',
  },
  {
    name: 'configuration-service',
    urn: 'urn:ads:platform:configuration-service:v2',
    traces: 'sdk',
    metrics: 'sdk',
    dbAuto: true,
    events: true,
    notes: 'SDK provides span per config fetch. Useful for cache performance analysis.',
  },
  {
    name: 'event-service',
    urn: 'urn:ads:platform:event-service:v1',
    traces: 'sdk',
    metrics: 'sdk',
    dbAuto: true,
    events: false,
    notes: 'Core router. Manual PRODUCER spans on RabbitMQ publish recommended.',
  },
  {
    name: 'push-service',
    urn: 'urn:ads:platform:push-service:v1',
    traces: 'sdk',
    metrics: 'manual',
    dbAuto: false,
    events: true,
    notes: 'WebSocket connections: add adsp.push.ws.connections UpDownCounter.',
  },
  {
    name: 'pdf-service',
    urn: 'urn:ads:platform:pdf-service:v1',
    traces: 'sdk',
    metrics: 'manual',
    dbAuto: false,
    events: true,
    notes: 'PDF generation time is a key SLO. Add histogram adsp.pdf.generation.duration.',
  },
  {
    name: 'file-service',
    urn: 'urn:ads:platform:file-service:v1',
    traces: 'sdk',
    metrics: 'manual',
    dbAuto: true,
    events: true,
    notes: 'File upload size histogram (adsp.files.upload.bytes) enables storage trend analysis.',
  },
  {
    name: 'notification-service',
    urn: 'urn:ads:platform:notification-service:v1',
    traces: 'sdk',
    metrics: 'manual',
    dbAuto: true,
    events: true,
    notes: 'Per-channel (email/sms/push) delivery rate and latency metrics are most valuable.',
  },
  {
    name: 'script-service',
    urn: 'urn:ads:platform:script-service:v1',
    traces: 'sdk',
    metrics: 'manual',
    dbAuto: false,
    events: true,
    notes: 'Script execution timeout rate and duration p99 are the key SLOs.',
  },
  {
    name: 'status-service',
    urn: 'urn:ads:platform:status-service:v1',
    traces: 'sdk',
    metrics: 'manual',
    dbAuto: true,
    events: true,
    notes: 'Service health check duration and application uptime metrics.',
  },
];

const statusLabel = (s: 'sdk' | 'manual' | 'none') => {
  if (s === 'sdk') return <span className="badge success">SDK ✓</span>;
  if (s === 'manual') return <span className="badge warning">Manual needed</span>;
  return <span className="badge error">None</span>;
};

export function Services() {
  return (
    <div>
      <h1 className="view-title">Service Instrumentation</h1>
      <p className="view-subtitle">Current OTel coverage across ADSP platform services.</p>

      <div className="card-grid" style={{ marginBottom: 24 }}>
        {[
          {
            label: 'SDK instrumented',
            value: SERVICES.filter((s) => s.traces === 'sdk').length.toString(),
            color: 'var(--success)',
          },
          {
            label: 'Manual metrics needed',
            value: SERVICES.filter((s) => s.metrics === 'manual').length.toString(),
            color: 'var(--warning)',
          },
          {
            label: 'DB auto-traced',
            value: SERVICES.filter((s) => s.dbAuto).length.toString(),
            color: 'var(--accent)',
          },
          {
            label: 'Events emitted',
            value: SERVICES.filter((s) => s.events).length.toString(),
            color: 'var(--accent)',
          },
        ].map((stat) => (
          <div key={stat.label} className="card" style={{ textAlign: 'center' }}>
            <div style={{ fontSize: 36, fontWeight: 700, color: stat.color, fontFamily: 'Space Grotesk, sans-serif' }}>
              {stat.value}
            </div>
            <div style={{ fontSize: 13, color: 'var(--text-muted)', marginTop: 4 }}>{stat.label}</div>
          </div>
        ))}
      </div>

      <div className="card" style={{ overflowX: 'auto' }}>
        <table>
          <thead>
            <tr>
              <th>Service</th>
              <th>Traces</th>
              <th>Metrics</th>
              <th>DB auto</th>
              <th>Events</th>
              <th>Notes</th>
            </tr>
          </thead>
          <tbody>
            {SERVICES.map((svc) => (
              <tr key={svc.name}>
                <td>
                  <div style={{ fontWeight: 500 }}>{svc.name}</div>
                  <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>{svc.urn}</div>
                </td>
                <td>{statusLabel(svc.traces)}</td>
                <td>{statusLabel(svc.metrics)}</td>
                <td>
                  {svc.dbAuto ? <span className="badge success">✓</span> : <span className="badge error">—</span>}
                </td>
                <td>
                  {svc.events ? <span className="badge success">✓</span> : <span className="badge error">—</span>}
                </td>
                <td style={{ fontSize: 13, color: 'var(--text-muted)' }}>{svc.notes}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
