import { trace, TraceFlags } from '@opentelemetry/api';
import {
  AggregationTemporality,
  InMemoryMetricExporter,
  MeterProvider,
  PeriodicExportingMetricReader,
} from '@opentelemetry/sdk-metrics';
import { HTTP_DURATION, HttpDurationExemplars } from './httpDurationExemplars';

describe('HttpDurationExemplars', () => {
  it('matches attributes regardless of order without attaching remote spans or crossing instrumentation scopes', async () => {
    const reader = new PeriodicExportingMetricReader({
      exporter: new InMemoryMetricExporter(AggregationTemporality.CUMULATIVE),
    });
    const provider = new MeterProvider({ readers: [reader] });
    const samples = new HttpDurationExemplars();
    const local = { traceId: '1'.repeat(32), spanId: '2'.repeat(16), traceFlags: TraceFlags.SAMPLED };
    const active = jest.spyOn(trace, 'getSpan').mockReturnValue(trace.wrapSpanContext(local));
    try {
      const attributes = { 'http.route': '/cases', 'http.response.status_code': 200 };
      provider.getMeter('another-library').createHistogram(HTTP_DURATION).record(50, attributes);
      const duration = provider.getMeter('adsp-service-sdk').createHistogram(HTTP_DURATION);
      duration.record(50, attributes);
      samples.record(50, { 'http.response.status_code': 200, 'http.route': '/cases' });
      active.mockReturnValue(trace.wrapSpanContext({ ...local, traceId: '3'.repeat(32), isRemote: true }));
      duration.record(100, attributes);
      samples.record(100, attributes);

      const payload = samples.serializeRequest((await reader.collect()).resourceMetrics);
      const scopes = JSON.parse(new TextDecoder().decode(payload)).resourceMetrics[0].scopeMetrics;
      const points = Object.fromEntries(
        scopes.map(({ scope, metrics }) => [scope.name, metrics[0].histogram.dataPoints[0]]),
      );
      expect(points['another-library']).not.toHaveProperty('exemplars');
      expect(points['adsp-service-sdk'].exemplars).toEqual([
        expect.objectContaining({ traceId: local.traceId, spanId: local.spanId, asDouble: 50 }),
      ]);
    } finally {
      active.mockRestore();
      await provider.shutdown();
    }
  });
});
