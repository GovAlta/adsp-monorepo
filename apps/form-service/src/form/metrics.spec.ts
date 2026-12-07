import { adspId } from '@abgov/adsp-service-sdk';
import {
  AggregationTemporality,
  InMemoryMetricExporter,
  MeterProvider,
  PeriodicExportingMetricReader,
} from '@opentelemetry/sdk-metrics';
import { Logger } from 'winston';
import {
  createFormMetrics,
  createOutstandingDraftsGauge,
  INACTIVE_DRAFT_AGE,
  OUTSTANDING_DRAFTS_REFRESH_INTERVAL,
  OutstandingDraftsGauge,
} from './metrics';

describe('form metrics', () => {
  const tenantId = adspId`urn:ads:platform:tenant-service:v2:/tenants/tenant-a`;
  const logger = { error: jest.fn() } as unknown as Logger;
  const repository = { countOutstandingDrafts: jest.fn() };
  let provider: MeterProvider;
  let reader: PeriodicExportingMetricReader;
  let gauge: OutstandingDraftsGauge;

  const aForm = (props: { anonymousApplicant?: boolean; dryRun?: boolean } = {}) => ({
    tenantId,
    definition: { id: 'my-form' },
    anonymousApplicant: false,
    dryRun: false,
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
    jest.clearAllMocks();
    reader = new PeriodicExportingMetricReader({
      exporter: new InMemoryMetricExporter(AggregationTemporality.CUMULATIVE),
      exportIntervalMillis: 60000,
    });
    provider = new MeterProvider({ readers: [reader] });
  });

  afterEach(async () => {
    gauge?.stop();
    gauge = undefined;
    jest.restoreAllMocks();
    await provider.shutdown();
  });

  describe('createFormMetrics', () => {
    it('counts forms created with the bare tenant ID, definition, applicant and submitted on create', async () => {
      const metrics = createFormMetrics(provider.getMeter('form-service'));

      metrics.recordFormCreated(aForm({ anonymousApplicant: true }), false);
      metrics.recordFormCreated(aForm(), true);

      expect(await dataPoints('adsp.form.forms.created')).toEqual([
        {
          attributes: {
            adsp_tenant_id: 'tenant-a',
            definition_id: 'my-form',
            applicant: 'anonymous',
            submitted_on_create: 'false',
          },
          value: 1,
        },
        {
          attributes: {
            adsp_tenant_id: 'tenant-a',
            definition_id: 'my-form',
            applicant: 'authenticated',
            submitted_on_create: 'true',
          },
          value: 1,
        },
      ]);
    });

    it('counts submissions and deleted drafts', async () => {
      const metrics = createFormMetrics(provider.getMeter('form-service'));

      metrics.recordSubmission(aForm());
      metrics.recordDraftDeleted(aForm({ anonymousApplicant: true }), 'lock_expired');

      expect(await dataPoints('adsp.form.submissions')).toEqual([
        { attributes: { adsp_tenant_id: 'tenant-a', definition_id: 'my-form', applicant: 'authenticated' }, value: 1 },
      ]);
      expect(await dataPoints('adsp.form.drafts.deleted')).toEqual([
        { attributes: { adsp_tenant_id: 'tenant-a', applicant: 'anonymous', reason: 'lock_expired' }, value: 1 },
      ]);
    });

    it('does not count dry runs', async () => {
      const metrics = createFormMetrics(provider.getMeter('form-service'));
      const dryRun = aForm({ dryRun: true });

      metrics.recordFormCreated(dryRun, true);
      metrics.recordSubmission(dryRun);
      metrics.recordDraftDeleted(dryRun, 'user');

      expect(await dataPoints('adsp.form.forms.created')).toEqual([]);
      expect(await dataPoints('adsp.form.submissions')).toEqual([]);
      expect(await dataPoints('adsp.form.drafts.deleted')).toEqual([]);
    });

    it('records nothing without a meter', () => {
      const metrics = createFormMetrics(undefined);

      expect(() => metrics.recordSubmission(aForm())).not.toThrow();
    });
  });

  describe('createOutstandingDraftsGauge', () => {
    const otherTenant = adspId`urn:ads:platform:tenant-service:v2:/tenants/tenant-b`.toString();

    it('observes the cached counts without querying on each collection', async () => {
      repository.countOutstandingDrafts.mockResolvedValue([
        { tenantId: tenantId.toString(), anonymousApplicant: false, state: 'active', count: 3 },
        { tenantId: otherTenant, anonymousApplicant: true, state: 'locked', count: 1 },
      ]);
      gauge = createOutstandingDraftsGauge(provider.getMeter('form-service'), repository, logger);
      // Joins the refresh started on creation rather than querying again.
      await gauge.refresh();

      await dataPoints('adsp.form.drafts.outstanding');
      const points = await dataPoints('adsp.form.drafts.outstanding');

      expect(points).toEqual([
        { attributes: { adsp_tenant_id: 'tenant-a', applicant: 'authenticated', state: 'active' }, value: 3 },
        { attributes: { adsp_tenant_id: 'tenant-b', applicant: 'anonymous', state: 'locked' }, value: 1 },
      ]);
      expect(repository.countOutstandingDrafts).toHaveBeenCalledTimes(1);
    });

    it('counts drafts last accessed before 90 days ago as inactive', async () => {
      repository.countOutstandingDrafts.mockResolvedValue([]);
      const now = Date.now();
      jest.spyOn(Date, 'now').mockReturnValue(now);

      gauge = createOutstandingDraftsGauge(provider.getMeter('form-service'), repository, logger);
      await gauge.refresh();

      expect(repository.countOutstandingDrafts).toHaveBeenCalledWith(new Date(now - INACTIVE_DRAFT_AGE.toMillis()));
    });

    it('reports 0 for a series that no longer has drafts', async () => {
      repository.countOutstandingDrafts
        .mockResolvedValueOnce([
          { tenantId: tenantId.toString(), anonymousApplicant: false, state: 'active', count: 2 },
        ])
        .mockResolvedValueOnce([]);
      gauge = createOutstandingDraftsGauge(provider.getMeter('form-service'), repository, logger);
      await gauge.refresh();
      await gauge.refresh();

      expect(await dataPoints('adsp.form.drafts.outstanding')).toEqual([
        { attributes: { adsp_tenant_id: 'tenant-a', applicant: 'authenticated', state: 'active' }, value: 0 },
      ]);
    });

    it('keeps the previous counts when the refresh fails', async () => {
      repository.countOutstandingDrafts
        .mockResolvedValueOnce([
          { tenantId: tenantId.toString(), anonymousApplicant: false, state: 'locked', count: 4 },
        ])
        .mockRejectedValueOnce(new Error('oh noes!'));
      gauge = createOutstandingDraftsGauge(provider.getMeter('form-service'), repository, logger);
      await gauge.refresh();
      await gauge.refresh();

      expect(logger.error).toHaveBeenCalled();
      expect(await dataPoints('adsp.form.drafts.outstanding')).toEqual([
        { attributes: { adsp_tenant_id: 'tenant-a', applicant: 'authenticated', state: 'locked' }, value: 4 },
      ]);
    });

    it('refreshes at most once per interval', async () => {
      jest.useFakeTimers();
      try {
        repository.countOutstandingDrafts.mockResolvedValue([]);
        gauge = createOutstandingDraftsGauge(provider.getMeter('form-service'), repository, logger);
        expect(repository.countOutstandingDrafts).toHaveBeenCalledTimes(1);

        await jest.advanceTimersByTimeAsync(OUTSTANDING_DRAFTS_REFRESH_INTERVAL.toMillis() - 1);
        expect(repository.countOutstandingDrafts).toHaveBeenCalledTimes(1);

        await jest.advanceTimersByTimeAsync(1);
        expect(repository.countOutstandingDrafts).toHaveBeenCalledTimes(2);
      } finally {
        gauge.stop();
        jest.useRealTimers();
      }
    });

    it('does not query without a meter', () => {
      gauge = createOutstandingDraftsGauge(undefined, repository, logger);

      expect(repository.countOutstandingDrafts).not.toHaveBeenCalled();
    });
  });
});
