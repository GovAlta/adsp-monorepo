import { adspId, AuditService, User } from '@abgov/adsp-service-sdk';
import { Logger } from 'winston';
import { ServiceMetricRollupTriggeredAuditAction } from '../audit';
import { ServiceMetricRollupJob } from '../repository';
import {
  deleteOldServiceMetricRollupJobs,
  failInterruptedServiceMetricRollupJobs,
  runServiceMetricRollupJob,
  SERVICE_METRIC_ROLLUP_JOB_INTERRUPTED,
} from './serviceMetricRollupRun';

describe('serviceMetricRollupRun', () => {
  const tenantId = adspId`urn:ads:platform:tenant-service:v2:/tenants/test`;
  const otherTenantId = adspId`urn:ads:platform:tenant-service:v2:/tenants/other`;
  const day = new Date('2026-08-23T00:00:00.000Z');

  const loggerMock = { debug: jest.fn(), info: jest.fn(), warn: jest.fn(), error: jest.fn() } as unknown as Logger;
  const repositoryMock = {
    hasRollups: jest.fn(),
    getHistoricalRollupRange: jest.fn(),
    getKnownTenantServices: jest.fn(),
    readRollup: jest.fn(),
    upsertRollups: jest.fn(),
  };
  const jobRepositoryMock = {
    create: jest.fn(),
    get: jest.fn(),
    update: jest.fn(),
    findActiveOverlap: jest.fn(),
    failStale: jest.fn(),
    deleteFinished: jest.fn(),
  };
  const auditServiceMock = { record: jest.fn(), flush: jest.fn() } as unknown as AuditService & { record: jest.Mock };
  const user = { id: 'test-writer', name: 'Test Writer', isCore: true, roles: [] } as unknown as User;

  const job = (tenant?: string): ServiceMetricRollupJob => ({
    id: 'job-1',
    tenant,
    createdBy: { id: user.id, name: user.name },
    range: { start: day, end: day },
    status: 'queued',
    createdAt: day,
    updatedAt: day,
  });
  const rollup = (tenant: string) => ({
    day,
    tenant,
    service: 'pdf-service',
    initiated: 2,
    succeeded: 1,
    failure_events: 0,
    unreconciled: 1,
    duration_sum: 10,
    duration_count: 1,
    duration_max: 10,
    distinct_resources: 1,
  });

  beforeEach(() => {
    jest.clearAllMocks();
    auditServiceMock.record.mockResolvedValue({ status: 'recorded' });
    jobRepositoryMock.update.mockResolvedValue(undefined);
    repositoryMock.upsertRollups.mockResolvedValue(undefined);
  });

  const run = (tenant?: string) =>
    runServiceMetricRollupJob({
      logger: loggerMock,
      repository: repositoryMock,
      jobRepository: jobRepositoryMock,
      auditService: auditServiceMock,
      user,
      job: job(tenant),
    });

  it('moves the job to running, rolls up its tenant, then completes it with the count', async () => {
    repositoryMock.getKnownTenantServices.mockResolvedValueOnce([{ tenant: tenantId.toString(), service: 'pdf-service' }]);
    repositoryMock.readRollup.mockResolvedValueOnce(rollup(tenantId.toString()));

    await run(tenantId.toString());

    expect(repositoryMock.getKnownTenantServices).toHaveBeenCalledWith(expect.any(Array), {
      tenant: tenantId.toString(),
    });
    expect(repositoryMock.upsertRollups).toHaveBeenCalledWith([
      expect.objectContaining({ tenant: tenantId.toString(), service: 'pdf-service', day }),
    ]);
    expect(jobRepositoryMock.update.mock.calls).toEqual([
      ['job-1', 'running'],
      ['job-1', 'completed', 1],
    ]);
    expect(auditServiceMock.record).toHaveBeenCalledWith(
      ServiceMetricRollupTriggeredAuditAction,
      expect.objectContaining({ actor: expect.objectContaining({ id: 'test-writer' }) }),
    );
    expect(auditServiceMock.record.mock.calls[0][1].tenantId.toString()).toBe(tenantId.toString());
  });

  it('audits a run across all tenants once per tenant', async () => {
    repositoryMock.getKnownTenantServices.mockResolvedValueOnce([
      { tenant: tenantId.toString(), service: 'pdf-service' },
      { tenant: otherTenantId.toString(), service: 'pdf-service' },
    ]);
    repositoryMock.readRollup
      .mockResolvedValueOnce(rollup(tenantId.toString()))
      .mockResolvedValueOnce(rollup(otherTenantId.toString()));

    await run();

    expect(repositoryMock.getKnownTenantServices).toHaveBeenCalledWith(expect.any(Array), { tenant: undefined });
    expect(auditServiceMock.record.mock.calls.map(([, details]) => details.tenantId.toString())).toEqual([
      tenantId.toString(),
      otherTenantId.toString(),
    ]);
    expect(auditServiceMock.record.mock.calls[0][1].metadata).toMatchObject({ tenant: tenantId.toString(), rollups: 1 });
    expect(jobRepositoryMock.update).toHaveBeenLastCalledWith('job-1', 'completed', 2);
  });

  it('fails the job with the error and does not audit when the rollup throws', async () => {
    repositoryMock.getKnownTenantServices.mockRejectedValueOnce(new Error('database went away'));

    await expect(run(tenantId.toString())).resolves.toBeUndefined();

    expect(jobRepositoryMock.update).toHaveBeenLastCalledWith('job-1', 'failed', undefined, 'database went away');
    expect(auditServiceMock.record).not.toHaveBeenCalled();
  });

  it('still settles when recording the failure also fails', async () => {
    repositoryMock.getKnownTenantServices.mockRejectedValueOnce(new Error('database went away'));
    jobRepositoryMock.update.mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error('still away'));

    await expect(run(tenantId.toString())).resolves.toBeUndefined();
    expect(loggerMock.error).toHaveBeenCalledWith(expect.stringContaining('still away'), expect.anything());
  });

  describe('failInterruptedServiceMetricRollupJobs', () => {
    it('fails active jobs created before the timeout', async () => {
      jobRepositoryMock.failStale.mockResolvedValueOnce(2);
      const now = new Date('2026-11-30T12:00:00.000Z');

      const failed = await failInterruptedServiceMetricRollupJobs(jobRepositoryMock, loggerMock, 60, now);

      expect(failed).toBe(2);
      expect(jobRepositoryMock.failStale).toHaveBeenCalledWith(
        new Date('2026-11-30T11:00:00.000Z'),
        SERVICE_METRIC_ROLLUP_JOB_INTERRUPTED,
      );
      expect(loggerMock.warn).toHaveBeenCalled();
    });

    it('stays quiet when nothing was interrupted', async () => {
      jobRepositoryMock.failStale.mockResolvedValueOnce(0);
      await failInterruptedServiceMetricRollupJobs(jobRepositoryMock, loggerMock, 60);
      expect(loggerMock.warn).not.toHaveBeenCalled();
    });
  });

  describe('deleteOldServiceMetricRollupJobs', () => {
    it('deletes finished jobs older than 30 days', async () => {
      jobRepositoryMock.deleteFinished.mockResolvedValueOnce(3);
      const deleted = await deleteOldServiceMetricRollupJobs(
        jobRepositoryMock,
        loggerMock,
        new Date('2026-11-30T12:00:00.000Z'),
      );

      expect(deleted).toBe(3);
      expect(jobRepositoryMock.deleteFinished).toHaveBeenCalledWith(new Date('2026-10-31T12:00:00.000Z'));
    });
  });
});
