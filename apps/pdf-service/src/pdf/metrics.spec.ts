import {
  AggregationTemporality,
  DataPointType,
  InMemoryMetricExporter,
  MeterProvider,
  PeriodicExportingMetricReader,
} from '@opentelemetry/sdk-metrics';
import { createPdfMetrics, PDF_GENERATION_DURATION_BUCKETS } from './metrics';

describe('pdf metrics', () => {
  const tenantId = 'urn:ads:platform:tenant-service:v2:/tenants/64d4eef5abc788a358dece8c';
  const tenant = '64d4eef5abc788a358dece8c';
  const now = new Date('2026-12-04T12:00:00Z').getTime();
  let provider: MeterProvider;
  let reader: PeriodicExportingMetricReader;

  beforeEach(() => {
    reader = new PeriodicExportingMetricReader({
      exporter: new InMemoryMetricExporter(AggregationTemporality.CUMULATIVE),
      exportIntervalMillis: 60000,
    });
    provider = new MeterProvider({ readers: [reader] });
  });

  afterEach(async () => {
    await provider.shutdown();
  });

  function create() {
    return createPdfMetrics(provider.getMeter('pdf-service'), () => now);
  }

  function secondsAgo(seconds: number) {
    return new Date(now - seconds * 1000);
  }

  async function collect(name: string) {
    const { resourceMetrics } = await reader.collect();
    return resourceMetrics.scopeMetrics
      .flatMap(({ metrics }) => metrics)
      .find(({ descriptor }) => descriptor.name === name);
  }

  it('counts requested jobs by tenant id and template', async () => {
    const metrics = create();

    metrics.recordRequested(tenantId, 'invoice');
    metrics.recordRequested(tenantId, 'invoice');
    const requested = await collect('adsp.pdf.generation.requested');

    expect(requested?.dataPoints).toEqual([
      expect.objectContaining({ value: 2, attributes: { adsp_tenant_id: tenant, template_id: 'invoice' } }),
    ]);
  });

  it('counts completed jobs by outcome', async () => {
    const metrics = create();

    metrics.recordCompleted(tenantId, 'invoice', 'success', secondsAgo(1));
    metrics.recordCompleted(tenantId, 'invoice', 'failure', secondsAgo(1));
    const completed = await collect('adsp.pdf.generation.completed');

    expect(completed?.dataPoints).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          value: 1,
          attributes: { adsp_tenant_id: tenant, template_id: 'invoice', outcome: 'success' },
        }),
        expect.objectContaining({
          value: 1,
          attributes: { adsp_tenant_id: tenant, template_id: 'invoice', outcome: 'failure' },
        }),
      ]),
    );
  });

  it('records queued-to-completed seconds per outcome in the specified buckets', async () => {
    const metrics = create();

    metrics.recordCompleted(tenantId, 'invoice', 'success', secondsAgo(2));
    // The work item timestamp is a string after the work queue round trip.
    metrics.recordCompleted(tenantId, 'receipt', 'success', secondsAgo(4).toISOString());
    const duration = await collect('adsp.pdf.generation.duration');

    expect(duration?.dataPointType).toBe(DataPointType.HISTOGRAM);
    expect(duration?.dataPoints).toEqual([
      expect.objectContaining({
        attributes: { adsp_tenant_id: tenant, outcome: 'success' },
        value: expect.objectContaining({
          count: 2,
          sum: 6,
          max: 4,
          buckets: expect.objectContaining({ boundaries: PDF_GENERATION_DURATION_BUCKETS }),
        }),
      }),
    ]);
  });

  it('reports the maximum duration per collection window and resets it to 0 when idle', async () => {
    const metrics = create();

    metrics.recordCompleted(tenantId, 'invoice', 'success', secondsAgo(3));
    metrics.recordCompleted(tenantId, 'invoice', 'success', secondsAgo(7));
    const first = await collect('adsp.pdf.generation.duration.max');
    const second = await collect('adsp.pdf.generation.duration.max');
    metrics.recordCompleted(tenantId, 'invoice', 'success', secondsAgo(1));
    const third = await collect('adsp.pdf.generation.duration.max');

    const attributes = { adsp_tenant_id: tenant, outcome: 'success' };
    expect(first?.dataPoints).toEqual([expect.objectContaining({ value: 7, attributes })]);
    expect(second?.dataPoints).toEqual([expect.objectContaining({ value: 0, attributes })]);
    expect(third?.dataPoints).toEqual([expect.objectContaining({ value: 1, attributes })]);
  });

  it('counts a completion without a duration when the queued time is invalid', async () => {
    const metrics = create();

    metrics.recordCompleted(tenantId, 'invoice', 'failure', 'not-a-date');
    const completed = await collect('adsp.pdf.generation.completed');
    const duration = await collect('adsp.pdf.generation.duration');

    expect(completed?.dataPoints).toEqual([expect.objectContaining({ value: 1 })]);
    expect(duration?.dataPoints ?? []).toEqual([]);
  });

  it('records 0 seconds rather than a negative duration under clock skew', async () => {
    const metrics = create();

    metrics.recordCompleted(tenantId, 'invoice', 'success', secondsAgo(-5));
    const duration = await collect('adsp.pdf.generation.duration');

    expect(duration?.dataPoints).toEqual([
      expect.objectContaining({ value: expect.objectContaining({ count: 1, sum: 0 }) }),
    ]);
  });

  it('allows operation with telemetry disabled', () => {
    const metrics = createPdfMetrics(undefined);

    expect(() => {
      metrics.recordRequested(tenantId, 'invoice');
      metrics.recordCompleted(tenantId, 'invoice', 'success', new Date());
    }).not.toThrow();
  });
});
