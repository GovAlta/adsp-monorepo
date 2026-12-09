import {
  AggregationTemporality,
  DataPointType,
  InMemoryMetricExporter,
  MeterProvider,
  PeriodicExportingMetricReader,
} from '@opentelemetry/sdk-metrics';
import { Channel, NotificationWorkItem } from './types';
import { createNotificationMetrics, PROCESSING_DURATION_BUCKETS } from './metrics';

describe('notification metrics', () => {
  const generatedAt = '2026-12-04T12:00:00.000Z';
  const generatedTime = Date.parse(generatedAt);
  let provider: MeterProvider;
  let reader: PeriodicExportingMetricReader;
  let now: jest.Mock<number>;

  function notification(overrides: Partial<NotificationWorkItem> = {}): NotificationWorkItem {
    return {
      generationId: 'generation',
      generatedAt,
      tenantId: 'urn:ads:platform:tenant-service:v2:/tenants/tenant-a',
      to: 'tester@test.co',
      type: { id: 'type-a', name: 'Type A' },
      event: { namespace: 'test', name: 'test', timestamp: new Date() },
      message: { subject: 'subject', body: 'body' },
      channel: Channel.email,
      correlationId: 'correlation',
      subscriber: { id: 'subscriber', userId: 'user', addressAs: 'Tester' },
      ...overrides,
    };
  }

  beforeEach(() => {
    reader = new PeriodicExportingMetricReader({
      exporter: new InMemoryMetricExporter(AggregationTemporality.CUMULATIVE),
      exportIntervalMillis: 60000,
    });
    provider = new MeterProvider({ readers: [reader] });
    now = jest.fn(() => generatedTime);
  });

  afterEach(async () => {
    await provider.shutdown();
  });

  async function collect(name: string) {
    const { resourceMetrics } = await reader.collect();
    return resourceMetrics.scopeMetrics
      .flatMap(({ metrics }) => metrics)
      .find(({ descriptor }) => descriptor.name === name);
  }

  function create() {
    return createNotificationMetrics(provider.getMeter('notification-service'), now);
  }

  it('counts requested notifications by bare tenant id, type and channel', async () => {
    const metrics = create();

    metrics.recordRequested(notification());
    metrics.recordRequested(notification({ channel: Channel.sms }));
    metrics.recordRequested(notification());

    expect((await collect('adsp.notification.requested'))?.dataPoints).toEqual([
      expect.objectContaining({
        value: 2,
        attributes: { adsp_tenant_id: 'tenant-a', notification_type_id: 'type-a', channel: Channel.email },
      }),
      expect.objectContaining({
        value: 1,
        attributes: { adsp_tenant_id: 'tenant-a', notification_type_id: 'type-a', channel: Channel.sms },
      }),
    ]);
  });

  it('counts sends without recipient, correlation or generation labels', async () => {
    const metrics = create();

    metrics.recordSent(notification());

    expect((await collect('adsp.notification.sent'))?.dataPoints).toEqual([
      expect.objectContaining({
        value: 1,
        attributes: { adsp_tenant_id: 'tenant-a', notification_type_id: 'type-a', channel: Channel.email },
      }),
    ]);
  });

  it.each([
    [true, 'true'],
    [false, 'false'],
  ])('labels send failures with terminal %s', async (terminal, label) => {
    const metrics = create();

    metrics.recordSendFailure(notification(), terminal);

    expect((await collect('adsp.notification.send.failures'))?.dataPoints).toEqual([
      expect.objectContaining({
        value: 1,
        attributes: {
          adsp_tenant_id: 'tenant-a',
          notification_type_id: 'type-a',
          channel: Channel.email,
          terminal: label,
        },
      }),
    ]);
  });

  it('records processing duration in seconds with a weighted sum and count per successful send', async () => {
    const metrics = create();

    now.mockReturnValueOnce(generatedTime + 1000);
    metrics.recordSent(notification());
    now.mockReturnValueOnce(generatedTime + 3000);
    metrics.recordSent(notification());
    now.mockReturnValueOnce(generatedTime + 200);
    metrics.recordSent(notification({ type: { id: 'type-b', name: 'Type B' } }));

    const duration = await collect('adsp.notification.processing.duration');
    expect(duration?.descriptor.unit).toBe('s');
    expect(duration?.dataPointType).toBe(DataPointType.HISTOGRAM);
    expect(duration?.dataPoints).toEqual([
      expect.objectContaining({
        attributes: { adsp_tenant_id: 'tenant-a', channel: Channel.email },
        value: expect.objectContaining({
          count: 3,
          sum: 4.2,
          buckets: expect.objectContaining({ boundaries: PROCESSING_DURATION_BUCKETS }),
        }),
      }),
    ]);
  });

  it('does not record duration for work items queued without generatedAt', async () => {
    const metrics = create();

    metrics.recordSent(notification({ generatedAt: undefined }));

    expect((await collect('adsp.notification.processing.duration'))?.dataPoints ?? []).toEqual([]);
    expect((await collect('adsp.notification.sent'))?.dataPoints).toEqual([expect.objectContaining({ value: 1 })]);
  });

  it('records negative clock skew as zero duration', async () => {
    const metrics = create();

    now.mockReturnValueOnce(generatedTime - 500);
    metrics.recordSent(notification());

    expect((await collect('adsp.notification.processing.duration'))?.dataPoints).toEqual([
      expect.objectContaining({ value: expect.objectContaining({ count: 1, sum: 0 }) }),
    ]);
  });

  it('reports the maximum duration per tenant and channel in each collection window', async () => {
    const metrics = create();

    now.mockReturnValueOnce(generatedTime + 2000);
    metrics.recordSent(notification());
    now.mockReturnValueOnce(generatedTime + 5000);
    metrics.recordSent(notification());
    now.mockReturnValueOnce(generatedTime + 1000);
    metrics.recordSent(notification({ tenantId: 'urn:ads:platform:tenant-service:v2:/tenants/tenant-b' }));

    expect((await collect('adsp.notification.processing.duration.max'))?.dataPoints).toEqual([
      expect.objectContaining({ value: 5, attributes: { adsp_tenant_id: 'tenant-a', channel: Channel.email } }),
      expect.objectContaining({ value: 1, attributes: { adsp_tenant_id: 'tenant-b', channel: Channel.email } }),
    ]);

    now.mockReturnValueOnce(generatedTime + 3000);
    metrics.recordSent(notification());

    expect((await collect('adsp.notification.processing.duration.max'))?.dataPoints).toEqual([
      expect.objectContaining({ value: 3, attributes: { adsp_tenant_id: 'tenant-a', channel: Channel.email } }),
      expect.objectContaining({ value: 0, attributes: { adsp_tenant_id: 'tenant-b', channel: Channel.email } }),
    ]);
  });

  it('reports zero rather than a stale maximum for a window without sends', async () => {
    const metrics = create();
    now.mockReturnValueOnce(generatedTime + 2000);
    metrics.recordSent(notification());
    await collect('adsp.notification.processing.duration.max');

    expect((await collect('adsp.notification.processing.duration.max'))?.dataPoints).toEqual([
      expect.objectContaining({ value: 0, attributes: { adsp_tenant_id: 'tenant-a', channel: Channel.email } }),
    ]);
  });

  it('is a no-op without a meter', () => {
    const metrics = createNotificationMetrics(undefined);

    expect(() => {
      metrics.recordRequested(notification());
      metrics.recordSent(notification());
      metrics.recordSendFailure(notification(), true);
    }).not.toThrow();
  });
});
