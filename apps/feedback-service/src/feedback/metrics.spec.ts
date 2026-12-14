import { adspId } from '@abgov/adsp-service-sdk';
import {
  AggregationTemporality,
  InMemoryMetricExporter,
  MeterProvider,
  PeriodicExportingMetricReader,
} from '@opentelemetry/sdk-metrics';
import { createFeedbackMetrics, noopFeedbackMetrics } from './metrics';
import { Feedback } from './types';

describe('feedback metrics', () => {
  const tenantId = adspId`urn:ads:platform:tenant-service:v2:/tenants/tenant-a`;
  let provider: MeterProvider;
  let reader: PeriodicExportingMetricReader;

  const aFeedback = (props: Partial<Feedback> = {}): Feedback => ({
    context: { site: 'https://my-site.alberta.ca', view: '/apply', correlationId: 'application-1' },
    rating: 'good',
    comment: 'My name is Jane Doe.',
    ...props,
  });

  async function dataPoints(name: string) {
    const { resourceMetrics } = await reader.collect();
    const metric = resourceMetrics.scopeMetrics
      .flatMap(({ metrics }) => metrics)
      .find(({ descriptor }) => descriptor.name === name);
    return metric?.dataPoints.map(({ attributes, value }) => ({ attributes, value })) ?? [];
  }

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

  describe('createFeedbackMetrics', () => {
    it('counts submissions with the bare tenant ID, rating and site', async () => {
      const metrics = createFeedbackMetrics(provider.getMeter('feedback-service'));

      metrics.recordSubmission(tenantId, aFeedback());

      expect(await dataPoints('adsp.feedback.submissions')).toEqual([
        {
          attributes: {
            adsp_tenant_id: 'tenant-a',
            rating: 'good',
            site: 'https://my-site.alberta.ca',
            technical_issue: 'false',
          },
          value: 1,
        },
      ]);
    });

    it('labels whether a technical issue was reported', async () => {
      const metrics = createFeedbackMetrics(provider.getMeter('feedback-service'));

      metrics.recordSubmission(tenantId, aFeedback({ rating: 'bad', technicalIssue: 'Call me at 780-555-0100.' }));
      metrics.recordSubmission(tenantId, aFeedback({ rating: 'bad', technicalIssue: '' }));
      metrics.recordSubmission(tenantId, aFeedback({ rating: 'bad' }));

      expect(await dataPoints('adsp.feedback.submissions')).toEqual([
        {
          attributes: expect.objectContaining({ rating: 'bad', technical_issue: 'true' }),
          value: 1,
        },
        {
          attributes: expect.objectContaining({ rating: 'bad', technical_issue: 'false' }),
          value: 2,
        },
      ]);
    });

    it('does not label the view, correlation ID or text', async () => {
      const metrics = createFeedbackMetrics(provider.getMeter('feedback-service'));

      metrics.recordSubmission(tenantId, aFeedback({ technicalIssue: 'Call me at 780-555-0100.' }));

      const recorded = JSON.stringify(await dataPoints('adsp.feedback.submissions'));
      expect(recorded).not.toContain('/apply');
      expect(recorded).not.toContain('application-1');
      expect(recorded).not.toContain('Jane Doe');
      expect(recorded).not.toContain('780-555-0100');
    });

    it('does nothing without a meter', () => {
      expect(() => createFeedbackMetrics(undefined).recordSubmission(tenantId, aFeedback())).not.toThrow();
      expect(() => noopFeedbackMetrics.recordSubmission(tenantId, aFeedback())).not.toThrow();
    });
  });
});
