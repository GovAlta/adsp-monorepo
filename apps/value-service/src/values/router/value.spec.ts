import { adspId, AuditService, UnauthorizedUserError } from '@abgov/adsp-service-sdk';
import { runServiceMetricRollupJob } from '../jobs/serviceMetricRollupRun';
import { InvalidOperationError, NotFoundError } from '@core-services/core-common';
import { Request, Response } from 'express';
import { Logger } from 'winston';
import { NamespaceEntity } from '../model';
import { ServiceUserRoles } from '../types';
import {
  assertUserCanWrite,
  countDistinctEventResources,
  countValue,
  createValueRouter,
  readMetric,
  readMetrics,
  readPlatformMetrics,
  readValue,
  readValues,
  getServiceMetricRollupJob,
  runServiceMetricRollup,
  writeValue,
} from './value';

jest.mock('../jobs/serviceMetricRollupRun', () => ({
  ...jest.requireActual('../jobs/serviceMetricRollupRun'),
  runServiceMetricRollupJob: jest.fn().mockResolvedValue(undefined),
}));

describe('event router', () => {
  const tenantId = adspId`urn:ads:platform:tenant-service:v2:/tenants/test`;
  const otherTenantId = adspId`urn:ads:platform:tenant-service:v2:/tenants/other`;

  const loggerMock = {
    debug: jest.fn(),
    info: jest.fn(),
    warn: jest.fn(),
  } as unknown as Logger;

  const validationServiceMock = {
    setSchema: jest.fn(),
    validate: jest.fn(),
  };

  const repositoryMock = {
    readValues: jest.fn(),
    countValues: jest.fn(),
    writeValues: jest.fn(),
    readMetrics: jest.fn(),
    readMetric: jest.fn(),
    readPlatformMetrics: jest.fn(),
    writeMetric: jest.fn(),
  };

  const serviceMetricRollupRepositoryMock = {
    hasRollups: jest.fn(),
    getHistoricalRollupRange: jest.fn(),
    getKnownTenantServices: jest.fn(),
    readRollup: jest.fn(),
    upsertRollups: jest.fn(),
  };

  const eventServiceMock = {
    send: jest.fn(),
  };

  const auditServiceMock = {
    record: jest.fn(),
    flush: jest.fn(),
  } as unknown as AuditService & { record: jest.Mock };

  beforeEach(() => {
    auditServiceMock.record.mockReset();
    auditServiceMock.record.mockResolvedValue({ status: 'recorded' });
    repositoryMock.readValues.mockReset();
    repositoryMock.countValues.mockReset();
    repositoryMock.readMetrics.mockReset();
    repositoryMock.readMetric.mockReset();
    repositoryMock.readPlatformMetrics.mockReset();
    repositoryMock.writeValues.mockReset();
    serviceMetricRollupRepositoryMock.hasRollups.mockReset();
    serviceMetricRollupRepositoryMock.getHistoricalRollupRange.mockReset();
    serviceMetricRollupRepositoryMock.getKnownTenantServices.mockReset();
    serviceMetricRollupRepositoryMock.readRollup.mockReset();
    serviceMetricRollupRepositoryMock.upsertRollups.mockReset();
    eventServiceMock.send.mockReset();
  });

  const namespace = new NamespaceEntity(
    validationServiceMock,
    repositoryMock,
    {
      name: 'test-service',
      description: null,
      definitions: { 'test-value': { name: 'test-value', description: null, type: null, jsonSchema: {} } },
    },
    tenantId
  );

  describe('assertUserCanWrite', () => {
    it('can pass for core user', (done) => {
      const next = (err) => {
        expect(err).toBeFalsy();
        done();
      };
      assertUserCanWrite(
        { user: { roles: [ServiceUserRoles.Writer], isCore: true }, tenant: { id: tenantId }, body: {} } as Request,
        {} as Response,
        next
      );
    });

    it('can pass for core user sending for tenant', (done) => {
      const tenantId = 'urn:ads:platform:tenant-service:v2:/tenants/test';
      const req = {
        user: { roles: [ServiceUserRoles.Writer], isCore: true },
        body: { tenantId: tenantId },
      } as Request;

      const next = (err) => {
        expect(err).toBeFalsy();
        expect(`${req['tenantId']}`).toBe(tenantId);
        done();
      };
      assertUserCanWrite(req, {} as Response, next);
    });

    it('can fail for core user without role.', (done) => {
      const next = (error) => {
        try {
          expect(error).toBeTruthy();
          done();
        } catch (err) {
          done(err);
        }
      };
      assertUserCanWrite({ user: { roles: [], isCore: true }, body: {} } as Request, {} as Response, next);
    });

    it('can pass for tenant user.', (done) => {
      const tenantId = adspId`urn:ads:platform:tenant-service:v2:/tenants/test`;
      const req = {
        user: {
          roles: [ServiceUserRoles.Writer],
          isCore: false,
          tenantId,
        },
        body: {},
      } as Request;

      const next = (err) => {
        expect(err).toBeFalsy();
        expect(req['tenantId']).toBe(tenantId);
        done();
      };

      assertUserCanWrite(req, {} as Response, next);
    });

    it('can fail for tenant user specifying tenantId.', (done) => {
      const next = (error) => {
        try {
          expect(error).toBeTruthy();
          done();
        } catch (err) {
          done(err);
        }
      };
      assertUserCanWrite(
        {
          user: {
            roles: [ServiceUserRoles.Writer],
            isCore: false,
            tenantId: adspId`urn:ads:platform:tenant-service:v2:/tenants/test`,
          },
          body: { tenantId: 'urn:ads:platform:tenant-service:v2:/tenants/test2' },
        } as Request,
        {} as Response,
        next
      );
    });

    it('can pass for tenant handler tenant.', (done) => {
      const tenantId = adspId`urn:ads:platform:tenant-service:v2:/tenants/test`;
      const req = {
        user: {
          roles: [ServiceUserRoles.Writer],
          isCore: true,
        },
        tenant: {
          id: tenantId,
        },
        body: {},
      } as Request;

      const next = (err) => {
        expect(err).toBeFalsy();
        expect(req['tenantId']).toBe(tenantId);
        done();
      };

      assertUserCanWrite(req, {} as Response, next);
    });

    it('can fail for tenant user specifying tenantId via tenant handler.', (done) => {
      const next = (error) => {
        try {
          expect(error).toBeTruthy();
          done();
        } catch (err) {
          done(err);
        }
      };
      assertUserCanWrite(
        {
          user: {
            roles: [ServiceUserRoles.Writer],
            isCore: false,
            tenantId: adspId`urn:ads:platform:tenant-service:v2:/tenants/test`,
          },
          tenant: { id: adspId`urn:ads:platform:tenant-service:v2:/tenants/test2` },
          body: {},
        } as Request,
        {} as Response,
        next
      );
    });

    it('can pass for proxy-authorized tenant user without roles.', (done) => {
      const tenantId = adspId`urn:ads:platform:tenant-service:v2:/tenants/test`;
      const req = {
        user: {
          roles: [],
          isCore: false,
          tenantId,
          isProxyAuthorized: true,
        },
        body: {},
      } as Request;

      const next = (err) => {
        expect(err).toBeFalsy();
        expect(req['tenantId']).toBe(tenantId);
        done();
      };

      assertUserCanWrite(req, {} as Response, next);
    });

    it('can fail for proxy-authorized user of another tenant.', (done) => {
      const next = (error) => {
        try {
          expect(error).toBeInstanceOf(UnauthorizedUserError);
          done();
        } catch (err) {
          done(err);
        }
      };
      assertUserCanWrite(
        {
          user: {
            roles: [],
            isCore: false,
            tenantId: otherTenantId,
            isProxyAuthorized: true,
          },
          tenant: { id: tenantId },
          body: {},
        } as Request,
        {} as Response,
        next
      );
    });
  });

  describe('can create router', () => {
    const router = createValueRouter({
      logger: loggerMock,
      repository: repositoryMock,
      serviceMetricRollupRepository: serviceMetricRollupRepositoryMock,
      serviceMetricRollupTrailingDays: 3,
      serviceMetricRollupJobRepository: {} as never,
      serviceMetricRollupJobTimeoutMinutes: 60,
      eventResourceRollupRepository: { countDistinct: jest.fn() } as never,
      eventService: eventServiceMock,
      auditService: auditServiceMock,
    });

    expect(router).toBeTruthy();
  });

  describe('countDistinctEventResources', () => {
    const sources = [{ namespace: 'test-service', names: ['test-created', 'test-updated'], contextKey: 'testId' }];
    const reader = {
      tenantId,
      id: 'test-reader',
      roles: [ServiceUserRoles.Reader],
    };

    it('counts against the configured sources', async () => {
      const repository = { countDistinct: jest.fn().mockResolvedValue(3) };
      const req = {
        tenant: { id: tenantId },
        user: reader,
        query: {
          namespace: 'test-service',
          contextKey: 'testId',
          intervalMin: '2026-10-01T00:00:00.000Z',
          intervalMax: '2026-11-01T00:00:00.000Z',
        },
      };
      const res = { send: jest.fn() };
      const next = jest.fn();

      await countDistinctEventResources(repository as never, sources)(
        req as unknown as Request,
        res as unknown as Response,
        next,
      );

      expect(next).not.toHaveBeenCalled();
      expect(repository.countDistinct).toHaveBeenCalledWith(
        expect.objectContaining({ namespace: 'test-service', names: ['test-created', 'test-updated'] }),
      );
      expect(res.send).toHaveBeenCalledWith(expect.objectContaining({ count: 3 }));
    });

    it('trims the event names it is given', async () => {
      const repository = { countDistinct: jest.fn().mockResolvedValue(1) };
      const req = {
        tenant: { id: tenantId },
        user: reader,
        query: {
          namespace: 'test-service',
          contextKey: 'testId',
          names: 'test-created, test-updated',
          intervalMin: '2026-10-01T00:00:00.000Z',
          intervalMax: '2026-11-01T00:00:00.000Z',
        },
      };
      const next = jest.fn();

      await countDistinctEventResources(repository as never, sources)(
        req as unknown as Request,
        { send: jest.fn() } as unknown as Response,
        next,
      );

      expect(next).not.toHaveBeenCalled();
      expect(repository.countDistinct).toHaveBeenCalledWith(
        expect.objectContaining({ names: ['test-created', 'test-updated'] }),
      );
    });

    it('rejects a period that is not a timestamp', async () => {
      const repository = { countDistinct: jest.fn() };
      const req = {
        tenant: { id: tenantId },
        user: reader,
        query: {
          namespace: 'test-service',
          contextKey: 'testId',
          intervalMin: 'not-a-date',
          intervalMax: '2026-11-01T00:00:00.000Z',
        },
      };
      const next = jest.fn();

      await countDistinctEventResources(repository as never, sources)(
        req as unknown as Request,
        { send: jest.fn() } as unknown as Response,
        next,
      );

      expect(next).toHaveBeenCalledWith(expect.any(InvalidOperationError));
      expect(repository.countDistinct).not.toHaveBeenCalled();
    });

    it('counts for a proxy-authorized user without roles', async () => {
      const repository = { countDistinct: jest.fn().mockResolvedValue(3) };
      const req = {
        tenant: { id: tenantId },
        user: { tenantId, id: 'test-app', roles: [], isProxyAuthorized: true },
        query: {
          namespace: 'test-service',
          contextKey: 'testId',
          intervalMin: '2026-10-01T00:00:00.000Z',
          intervalMax: '2026-11-01T00:00:00.000Z',
        },
      };
      const res = { send: jest.fn() };
      const next = jest.fn();

      await countDistinctEventResources(repository as never, sources)(
        req as unknown as Request,
        res as unknown as Response,
        next,
      );

      expect(next).not.toHaveBeenCalled();
      expect(repository.countDistinct).toHaveBeenCalledWith(
        expect.objectContaining({ namespace: 'test-service', names: ['test-created', 'test-updated'] }),
      );
      expect(res.send).toHaveBeenCalledWith(expect.objectContaining({ count: 3 }));
    });

    it('rejects a proxy-authorized user of another tenant', async () => {
      const repository = { countDistinct: jest.fn() };
      const req = {
        tenant: { id: tenantId },
        user: { tenantId: otherTenantId, id: 'test-app', roles: [], isProxyAuthorized: true },
        query: {
          namespace: 'test-service',
          contextKey: 'testId',
          intervalMin: '2026-10-01T00:00:00.000Z',
          intervalMax: '2026-11-01T00:00:00.000Z',
        },
      };
      const next = jest.fn();

      await countDistinctEventResources(repository as never, sources)(
        req as unknown as Request,
        { send: jest.fn() } as unknown as Response,
        next,
      );

      expect(next).toHaveBeenCalledWith(expect.any(UnauthorizedUserError));
      expect(repository.countDistinct).not.toHaveBeenCalled();
    });
  });

  describe('runServiceMetricRollup', () => {
    const jobRepositoryMock = {
      create: jest.fn(),
      get: jest.fn(),
      transition: jest.fn(),
      findActiveOverlap: jest.fn(),
      failStale: jest.fn(),
      deleteFinished: jest.fn(),
    };
    const coreWriter = { id: 'test-writer', name: 'Test Writer', isCore: true, roles: [ServiceUserRoles.Writer] };
    const tenantWriter = { ...coreWriter, isCore: false, tenantId };

    const createRes = () => {
      const res = { status: jest.fn(), location: jest.fn(), send: jest.fn() };
      res.status.mockReturnValue(res);
      res.location.mockReturnValue(res);
      return res;
    };
    const handle = async (user: unknown, body: unknown, query: Record<string, string> = {}) => {
      const res = createRes();
      const next = jest.fn();
      const handler = runServiceMetricRollup(
        loggerMock,
        serviceMetricRollupRepositoryMock,
        jobRepositoryMock,
        3,
        auditServiceMock,
        60,
      );
      await handler({ user, body, query } as unknown as Request, res as unknown as Response, next);
      return { res, next };
    };

    beforeEach(() => {
      jest.mocked(runServiceMetricRollupJob).mockClear();
      Object.values(jobRepositoryMock).forEach((mock) => mock.mockReset());
      jobRepositoryMock.failStale.mockResolvedValue(0);
      jobRepositoryMock.findActiveOverlap.mockResolvedValue(null);
      jobRepositoryMock.create.mockImplementation(async (job) => ({ ...job, id: 'job-1', status: 'queued' }));
    });

    it('accepts a core writer run across all tenants and starts it in the background', async () => {
      const { res, next } = await handle(coreWriter, { start: '2026-08-23', end: '2026-08-23' });

      expect(next).not.toHaveBeenCalled();
      expect(jobRepositoryMock.create).toHaveBeenCalledWith({
        tenant: undefined,
        createdBy: { id: 'test-writer', name: 'Test Writer' },
        range: { start: new Date('2026-08-23T00:00:00.000Z'), end: new Date('2026-08-23T00:00:00.000Z') },
      });
      expect(res.status).toHaveBeenCalledWith(202);
      expect(res.location).toHaveBeenCalledWith('/value/v1/service-metric-rollups/jobs/job-1');
      expect(res.send).toHaveBeenCalledWith({
        urn: 'urn:ads:platform:value-service:v1:/service-metric-rollups/jobs/job-1',
        id: 'job-1',
        status: 'queued',
        result: null,
      });
      expect(runServiceMetricRollupJob).toHaveBeenCalledWith(
        expect.objectContaining({ job: expect.objectContaining({ id: 'job-1' }) }),
      );
    });

    it('waits for the run and responds 200 with the rollup count when wait=true', async () => {
      jobRepositoryMock.get.mockResolvedValueOnce({ id: 'job-1', status: 'completed', rollups: 5 });

      const { res, next } = await handle(coreWriter, { start: '2026-08-23', end: '2026-08-24' }, { wait: 'true' });

      expect(next).not.toHaveBeenCalled();
      expect(runServiceMetricRollupJob).toHaveBeenCalled();
      expect(res.status).not.toHaveBeenCalled();
      expect(res.location).not.toHaveBeenCalled();
      expect(res.send).toHaveBeenCalledWith({ start: '2026-08-23', end: '2026-08-24', tenant: null, rollups: 5 });
    });

    it('fails the request with the job error when a wait=true run fails', async () => {
      jobRepositoryMock.get.mockResolvedValueOnce({ id: 'job-1', status: 'failed', error: 'safe reason' });

      const { res, next } = await handle(tenantWriter, { start: '2026-08-23' }, { wait: 'true' });

      expect(res.send).not.toHaveBeenCalled();
      expect(next).toHaveBeenCalledWith(expect.objectContaining({ message: 'safe reason' }));
    });

    it('still rejects an overlapping wait=true run with 409', async () => {
      jobRepositoryMock.findActiveOverlap.mockResolvedValueOnce({ id: 'job-0', tenant: tenantId.toString() });

      const { next } = await handle(tenantWriter, { start: '2026-08-23' }, { wait: 'true' });

      expect(next.mock.calls[0][0].extra.statusCode).toBe(409);
      expect(runServiceMetricRollupJob).not.toHaveBeenCalled();
    });

    it('scopes a tenant writer to their own tenant, ignoring tenantId', async () => {
      await handle(tenantWriter, { start: '2026-08-23', tenantId: 'urn:ads:platform:tenant-service:v2:/tenants/other' });

      expect(jobRepositoryMock.create).toHaveBeenCalledWith(expect.objectContaining({ tenant: tenantId.toString() }));
      expect(jobRepositoryMock.findActiveOverlap).toHaveBeenCalledWith(expect.anything(), tenantId.toString());
    });

    it('records the user id as the creator name when the token has no display name', async () => {
      await handle({ ...tenantWriter, name: undefined }, { start: '2026-08-23' });
      expect(jobRepositoryMock.create).toHaveBeenCalledWith(
        expect.objectContaining({ createdBy: { id: 'test-writer', name: 'test-writer' } }),
      );
    });

    it('lets a core writer target one tenant', async () => {
      await handle(coreWriter, { start: '2026-08-23', tenantId: tenantId.toString() });
      expect(jobRepositoryMock.create).toHaveBeenCalledWith(expect.objectContaining({ tenant: tenantId.toString() }));
    });

    it('fails interrupted jobs before checking for an overlapping run', async () => {
      await handle(coreWriter, { start: '2026-08-23' });
      expect(jobRepositoryMock.failStale).toHaveBeenCalledWith(expect.any(Date), expect.any(String), undefined);
      expect(jobRepositoryMock.failStale.mock.invocationCallOrder[0]).toBeLessThan(
        jobRepositoryMock.findActiveOverlap.mock.invocationCallOrder[0],
      );
    });

    it('names the overlapping job to a caller who can read it', async () => {
      jobRepositoryMock.findActiveOverlap.mockResolvedValueOnce({ id: 'job-0', tenant: tenantId.toString() });
      const { next } = await handle(tenantWriter, { start: '2026-08-23' });
      expect(next.mock.calls[0][0].message).toContain('job-0');
    });

    it('does not name a core all-tenant job to a tenant writer', async () => {
      jobRepositoryMock.findActiveOverlap.mockResolvedValueOnce({ id: 'job-0', tenant: undefined });
      const { next } = await handle(tenantWriter, { start: '2026-08-23' });
      expect(next.mock.calls[0][0].message).not.toContain('job-0');
      expect(next.mock.calls[0][0].extra.statusCode).toBe(409);
    });

    it('rejects a run that overlaps one in progress with 409', async () => {
      jobRepositoryMock.findActiveOverlap.mockResolvedValueOnce({ id: 'job-0' });

      const { res, next } = await handle(coreWriter, { start: '2026-08-23' });

      expect(next).toHaveBeenCalledWith(expect.objectContaining({ extra: expect.objectContaining({ statusCode: 409 }) }));
      expect(jobRepositoryMock.create).not.toHaveBeenCalled();
      expect(res.send).not.toHaveBeenCalled();
      expect(runServiceMetricRollupJob).not.toHaveBeenCalled();
    });

    it('rejects a user without the value writer role', async () => {
      const { res, next } = await handle({ ...tenantWriter, roles: [ServiceUserRoles.Reader] }, { start: '2026-08-23' });

      expect(next).toHaveBeenCalledWith(expect.any(UnauthorizedUserError));
      expect(res.send).not.toHaveBeenCalled();
      expect(jobRepositoryMock.create).not.toHaveBeenCalled();
    });

    it('accepts a proxy-authorized tenant user without roles, scoped to their own tenant', async () => {
      await handle(
        { ...tenantWriter, roles: [], isProxyAuthorized: true },
        { start: '2026-08-23', tenantId: 'urn:ads:platform:tenant-service:v2:/tenants/other' },
      );

      expect(jobRepositoryMock.create).toHaveBeenCalledWith(expect.objectContaining({ tenant: tenantId.toString() }));
      expect(jobRepositoryMock.findActiveOverlap).toHaveBeenCalledWith(expect.anything(), tenantId.toString());
    });

    it('rejects the current or a future day', async () => {
      const tomorrow = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
      const { next } = await handle(coreWriter, { start: tomorrow, end: tomorrow });

      expect(next).toHaveBeenCalledWith(expect.any(InvalidOperationError));
      expect(jobRepositoryMock.create).not.toHaveBeenCalled();
    });
  });

  describe('getServiceMetricRollupJob', () => {
    const jobRepositoryMock = { get: jest.fn(), failStale: jest.fn() };
    const day = new Date('2026-08-23T00:00:00.000Z');
    const otherTenant = 'urn:ads:platform:tenant-service:v2:/tenants/other';
    const job = {
      id: 'job-1',
      tenant: tenantId.toString(),
      createdBy: { id: 'creator', name: 'Creator' },
      range: { start: day, end: day },
      status: 'completed',
      rollups: 4,
      createdAt: day,
      updatedAt: day,
    };

    const handle = async (user: unknown) => {
      const res = { send: jest.fn() };
      const next = jest.fn();
      await getServiceMetricRollupJob(loggerMock, jobRepositoryMock as never, 60)(
        { user, params: { jobId: 'job-1' } } as unknown as Request,
        res as unknown as Response,
        next,
      );
      return { res, next };
    };

    beforeEach(() => {
      jobRepositoryMock.get.mockReset();
      jobRepositoryMock.failStale.mockReset();
      jobRepositoryMock.failStale.mockResolvedValue(0);
    });

    it('fails a running job that outlived the timeout before returning it', async () => {
      jobRepositoryMock.get
        .mockResolvedValueOnce({ ...job, status: 'running' })
        .mockResolvedValueOnce({ ...job, status: 'failed', rollups: undefined, error: 'interrupted' });
      jobRepositoryMock.failStale.mockResolvedValueOnce(1);

      const { res } = await handle({ id: 'creator', isCore: false, tenantId, roles: [] });

      expect(jobRepositoryMock.failStale).toHaveBeenCalledWith(expect.any(Date), expect.any(String), 'job-1');
      expect(res.send).toHaveBeenCalledWith(expect.objectContaining({ status: 'failed', error: 'interrupted' }));
    });

    it('does not sweep a finished job', async () => {
      jobRepositoryMock.get.mockResolvedValueOnce(job);
      await handle({ id: 'creator', isCore: false, tenantId, roles: [] });
      expect(jobRepositoryMock.failStale).not.toHaveBeenCalled();
    });

    it('returns a completed job with its result to a writer in the tenant', async () => {
      jobRepositoryMock.get.mockResolvedValueOnce(job);
      const { res } = await handle({ id: 'other', isCore: false, tenantId, roles: [ServiceUserRoles.Writer] });

      expect(res.send).toHaveBeenCalledWith({
        urn: 'urn:ads:platform:value-service:v1:/service-metric-rollups/jobs/job-1',
        id: 'job-1',
        status: 'completed',
        start: '2026-08-23',
        end: '2026-08-23',
        tenant: tenantId.toString(),
        createdBy: { id: 'creator', name: 'Creator' },
        createdAt: day.toISOString(),
        updatedAt: day.toISOString(),
        result: { rollups: 4 },
        error: null,
      });
    });

    it('returns the error and no result for a failed job', async () => {
      jobRepositoryMock.get.mockResolvedValueOnce({ ...job, status: 'failed', rollups: undefined, error: 'boom' });
      const { res } = await handle({ id: 'creator', isCore: false, tenantId, roles: [] });

      expect(res.send).toHaveBeenCalledWith(expect.objectContaining({ status: 'failed', result: null, error: 'boom' }));
    });

    it('lets the creator read their job without the writer role', async () => {
      jobRepositoryMock.get.mockResolvedValueOnce(job);
      const { res, next } = await handle({ id: 'creator', isCore: false, tenantId, roles: [] });
      expect(next).not.toHaveBeenCalled();
      expect(res.send).toHaveBeenCalled();
    });

    it('rejects someone in the tenant who is neither the creator nor a writer', async () => {
      jobRepositoryMock.get.mockResolvedValueOnce(job);
      const { next } = await handle({ id: 'other', isCore: false, tenantId, roles: [ServiceUserRoles.Reader] });
      expect(next).toHaveBeenCalledWith(expect.any(UnauthorizedUserError));
    });

    it('rejects a proxy-authorized user without roles who did not create the job', async () => {
      jobRepositoryMock.get.mockResolvedValueOnce(job);
      const { res, next } = await handle({ id: 'other', isCore: false, tenantId, roles: [], isProxyAuthorized: true });
      expect(next).toHaveBeenCalledWith(expect.any(UnauthorizedUserError));
      expect(res.send).not.toHaveBeenCalled();
    });

    it('hides a job of another tenant as not found', async () => {
      jobRepositoryMock.get.mockResolvedValueOnce({ ...job, tenant: otherTenant });
      const { next } = await handle({ id: 'creator', isCore: false, tenantId, roles: [ServiceUserRoles.Writer] });
      expect(next).toHaveBeenCalledWith(expect.any(NotFoundError));
    });

    it('does not sweep a running job of another tenant', async () => {
      jobRepositoryMock.get.mockResolvedValueOnce({ ...job, tenant: otherTenant, status: 'running' });
      const { next } = await handle({ id: 'creator', isCore: false, tenantId, roles: [ServiceUserRoles.Writer] });
      expect(next).toHaveBeenCalledWith(expect.any(NotFoundError));
      expect(jobRepositoryMock.failStale).not.toHaveBeenCalled();
    });

    it('does not sweep a running job for a caller who may not read it', async () => {
      jobRepositoryMock.get.mockResolvedValueOnce({ ...job, status: 'running' });
      const { next } = await handle({ id: 'other', isCore: false, tenantId, roles: [ServiceUserRoles.Reader] });
      expect(next).toHaveBeenCalledWith(expect.any(UnauthorizedUserError));
      expect(jobRepositoryMock.failStale).not.toHaveBeenCalled();
    });

    it('hides an all-tenant job from a tenant user as not found', async () => {
      jobRepositoryMock.get.mockResolvedValueOnce({ ...job, tenant: undefined });
      const { next } = await handle({ id: 'creator', isCore: false, tenantId, roles: [ServiceUserRoles.Writer] });
      expect(next).toHaveBeenCalledWith(expect.any(NotFoundError));
    });

    it('lets a core writer read any job', async () => {
      jobRepositoryMock.get.mockResolvedValueOnce({ ...job, tenant: undefined });
      const { res } = await handle({ id: 'other', isCore: true, roles: [ServiceUserRoles.Writer] });
      expect(res.send).toHaveBeenCalledWith(expect.objectContaining({ tenant: null }));
    });

    it('responds not found for an unknown job', async () => {
      jobRepositoryMock.get.mockResolvedValueOnce(null);
      const { next } = await handle({ id: 'creator', isCore: true, roles: [ServiceUserRoles.Writer] });
      expect(next).toHaveBeenCalledWith(expect.any(NotFoundError));
    });
  });

  describe('readValues', () => {
    it('can read definition values', async () => {
      const req = {
        tenant: { id: tenantId },
        user: {
          tenantId,
          id: 'test-reader',
          roles: [ServiceUserRoles.Reader],
        },
        params: { namespace: 'test-service' },
        query: {},
        getConfiguration: jest.fn(),
      };
      const res = {
        send: jest.fn(),
      };
      const next = jest.fn();

      const value = {};
      req.getConfiguration.mockResolvedValue([{ 'test-service': namespace }]);
      repositoryMock.readValues.mockResolvedValueOnce({
        results: [{ timestamp: new Date(), context: {}, correlationId: null, value }],
      });
      await readValues(req as unknown as Request, res as unknown as Response, next);
      expect(res.send).toHaveBeenCalledWith(
        expect.objectContaining({
          'test-service': expect.objectContaining({ 'test-value': expect.objectContaining({ value }) }),
        })
      );
    });

    it('can call next with not found', async () => {
      const req = {
        tenant: { id: tenantId },
        user: {
          tenantId,
          id: 'test-reader',
          roles: [ServiceUserRoles.Reader],
        },
        params: { namespace: 'test-service' },
        query: {},
        getConfiguration: jest.fn(),
      };
      const res = {
        send: jest.fn(),
      };
      const next = jest.fn();

      req.getConfiguration.mockResolvedValue([{}]);
      await readValues(req as unknown as Request, res as unknown as Response, next);
      expect(res.send).not.toHaveBeenCalled();
      expect(next).toHaveBeenCalledWith(expect.any(NotFoundError));
    });

    it('can read value by names', async () => {
      const req = {
        tenant: { id: tenantId },
        user: {
          tenantId,
          id: 'test-reader',
          roles: [ServiceUserRoles.Reader],
        },
        params: { namespace: 'test-service' },
        query: { names: 'test-value' },
        getConfiguration: jest.fn(),
      };
      const res = {
        send: jest.fn(),
      };
      const next = jest.fn();

      const value = {};
      req.getConfiguration.mockResolvedValue([{ 'test-service': namespace }]);
      repositoryMock.readValues.mockResolvedValueOnce({
        results: [{ timestamp: new Date(), context: {}, correlationId: null, value }],
      });
      await readValues(req as unknown as Request, res as unknown as Response, next);
      expect(res.send).toHaveBeenCalledWith(
        expect.objectContaining({
          'test-service': expect.objectContaining({ 'test-value': expect.objectContaining({ value }) }),
        })
      );
    });

    it('can read values of the requested tenant for a core user', async () => {
      const req = {
        tenant: { id: tenantId },
        user: {
          id: 'test-core-reader',
          isCore: true,
          roles: [ServiceUserRoles.Reader],
        },
        params: { namespace: 'test-service' },
        query: { tenantId: tenantId.toString() },
        getConfiguration: jest.fn(),
      };
      const res = {
        send: jest.fn(),
      };
      const next = jest.fn();

      req.getConfiguration.mockResolvedValue([{ 'test-service': namespace }]);
      repositoryMock.readValues.mockResolvedValueOnce({
        results: [{ timestamp: new Date(), context: {}, correlationId: null, value: {} }],
      });
      await readValues(req as unknown as Request, res as unknown as Response, next);
      expect(next).not.toHaveBeenCalled();
      expect(repositoryMock.readValues).toHaveBeenCalledWith(1, undefined, expect.objectContaining({ tenantId }));
    });

    it('can call next with invalid operation when there is no tenant context', async () => {
      const req = {
        user: {
          id: 'test-reader',
          roles: [ServiceUserRoles.Reader],
        },
        params: { namespace: 'test-service' },
        query: {},
        getConfiguration: jest.fn(),
      };
      const res = {
        send: jest.fn(),
      };
      const next = jest.fn();

      req.getConfiguration.mockResolvedValue([{ 'test-service': namespace }]);
      await readValues(req as unknown as Request, res as unknown as Response, next);
      expect(res.send).not.toHaveBeenCalled();
      expect(next).toHaveBeenCalledWith(expect.any(InvalidOperationError));
    });
  });

  describe('readValue', () => {
    it('can create handler', () => {
      const handler = readValue(repositoryMock);
      expect(handler).toBeTruthy();
    });
    it('can read value', async () => {
      const req = {
        tenant: {
          id: tenantId,
        },
        user: {
          tenantId,
          id: 'test-reader',
          roles: [ServiceUserRoles.Reader],
        },
        params: { namespace: 'test-service', name: 'test-value' },
        query: {},
      };
      const res = {
        send: jest.fn(),
      };
      const next = jest.fn();
      const value = {};
      repositoryMock.readValues.mockResolvedValueOnce({
        results: [{ timestamp: new Date(), context: {}, correlationId: null, value }],
      });
      const handler = readValue(repositoryMock);
      await handler(req as unknown as Request, res as unknown as Response, next);
      expect(res.send).toHaveBeenCalledWith(
        expect.objectContaining({
          'test-service': expect.objectContaining({
            'test-value': expect.arrayContaining([expect.objectContaining({ value })]),
          }),
        })
      );
    });
    it('can read value with criteria', async () => {
      const req = {
        tenant: {
          id: tenantId,
        },
        user: {
          tenantId,
          id: 'test-reader',
          roles: [ServiceUserRoles.Reader],
        },
        params: { namespace: 'test-service', name: 'test-value' },
        query: {
          top: '12',
          after: 'cursor',
          timestampMin: new Date().toISOString(),
          timestampMax: new Date().toISOString(),
          context: JSON.stringify({ a: 123 }),
        },
      };
      const res = {
        send: jest.fn(),
      };
      const next = jest.fn();
      const value = {};
      repositoryMock.readValues.mockResolvedValueOnce({
        results: [{ timestamp: new Date(), context: {}, correlationId: null, value }],
      });
      const handler = readValue(repositoryMock);
      await handler(req as unknown as Request, res as unknown as Response, next);
      expect(repositoryMock.readValues).toHaveBeenCalledWith(
        12,
        req.query.after,
        expect.objectContaining({
          timestampMin: expect.any(Date),
          timestampMax: expect.any(Date),
          context: expect.objectContaining({ a: 123 }),
        }),
        'desc'
      );
      expect(res.send).toHaveBeenCalledWith(
        expect.objectContaining({
          'test-service': expect.objectContaining({
            'test-value': expect.arrayContaining([expect.objectContaining({ value })]),
          }),
        })
      );
    });
    it('can call next with no tenant', async () => {
      const req = {
        user: {
          tenantId,
          id: 'test-reader',
          roles: [ServiceUserRoles.Reader],
        },
        params: { namespace: 'test-service', name: 'test-value' },
        query: {},
      };
      const res = {
        send: jest.fn(),
      };
      const next = jest.fn();
      const handler = readValue(repositoryMock);
      await handler(req as unknown as Request, res as unknown as Response, next);
      expect(res.send).not.toHaveBeenCalled();
      expect(next).toHaveBeenCalledWith(expect.any(InvalidOperationError));
    });
    it('reads oldest first when asc order is requested', async () => {
      const req = {
        tenant: { id: tenantId },
        user: { tenantId, id: 'test-reader', roles: [ServiceUserRoles.Reader] },
        params: { namespace: 'event-service', name: 'event' },
        query: { order: 'asc' },
      };
      const res = { send: jest.fn() };
      repositoryMock.readValues.mockResolvedValueOnce({ results: [], page: { size: 0 } });

      await readValue(repositoryMock)(req as unknown as Request, res as unknown as Response, jest.fn());

      expect(repositoryMock.readValues).toHaveBeenCalledWith(10, undefined, expect.any(Object), 'asc');
    });
    it('can call next with unauthorized user', async () => {
      const req = {
        tenant: {
          id: tenantId,
        },
        user: {
          tenantId,
          id: 'test-reader',
          roles: [],
        },
        params: { namespace: 'test-service', name: 'test-value' },
        query: {},
      };
      const res = {
        send: jest.fn(),
      };
      const next = jest.fn();
      const handler = readValue(repositoryMock);
      await handler(req as unknown as Request, res as unknown as Response, next);
      expect(res.send).not.toHaveBeenCalled();
      expect(next).toHaveBeenCalledWith(expect.any(UnauthorizedUserError));
    });
    it('can read value for proxy-authorized user without roles', async () => {
      const req = {
        tenant: {
          id: tenantId,
        },
        user: {
          tenantId,
          id: 'test-app',
          roles: [],
          isProxyAuthorized: true,
        },
        params: { namespace: 'test-service', name: 'test-value' },
        query: {},
      };
      const res = {
        send: jest.fn(),
      };
      const next = jest.fn();
      const value = {};
      repositoryMock.readValues.mockResolvedValueOnce({
        results: [{ timestamp: new Date(), context: {}, correlationId: null, value }],
      });
      const handler = readValue(repositoryMock);
      await handler(req as unknown as Request, res as unknown as Response, next);
      expect(res.send).toHaveBeenCalledWith(
        expect.objectContaining({
          'test-service': expect.objectContaining({
            'test-value': expect.arrayContaining([expect.objectContaining({ value })]),
          }),
        })
      );
    });
    it('can call next with unauthorized for proxy-authorized user of another tenant', async () => {
      const req = {
        tenant: {
          id: tenantId,
        },
        user: {
          tenantId: otherTenantId,
          id: 'test-app',
          roles: [],
          isProxyAuthorized: true,
        },
        params: { namespace: 'test-service', name: 'test-value' },
        query: {},
      };
      const res = {
        send: jest.fn(),
      };
      const next = jest.fn();
      const handler = readValue(repositoryMock);
      await handler(req as unknown as Request, res as unknown as Response, next);
      expect(res.send).not.toHaveBeenCalled();
      expect(next).toHaveBeenCalledWith(expect.any(UnauthorizedUserError));
    });
  });

  describe('countValue', () => {
    it('can create handler', () => {
      const handler = countValue(repositoryMock);
      expect(handler).toBeTruthy();
    });

    it('can count value', async () => {
      const req = {
        tenant: {
          id: tenantId,
        },
        user: {
          tenantId,
          id: 'test-reader',
          roles: [ServiceUserRoles.Reader],
        },
        params: { namespace: 'test-service', name: 'test-value' },
        query: {},
      };
      const res = {
        send: jest.fn(),
      };
      const next = jest.fn();

      repositoryMock.countValues.mockResolvedValueOnce(12);
      const handler = countValue(repositoryMock);
      await handler(req as unknown as Request, res as unknown as Response, next);
      expect(res.send).toHaveBeenCalledWith(
        expect.objectContaining({
          count: 12,
        })
      );
    });

    it('can count value with criteria', async () => {
      const req = {
        tenant: {
          id: tenantId,
        },
        user: {
          tenantId,
          id: 'test-reader',
          roles: [ServiceUserRoles.Reader],
        },
        params: { namespace: 'test-service', name: 'test-value' },
        query: {
          timestampMin: new Date().toISOString(),
          timestampMax: new Date().toISOString(),
          context: JSON.stringify({ a: 123 }),
        },
      };
      const res = {
        send: jest.fn(),
      };
      const next = jest.fn();

      repositoryMock.countValues.mockResolvedValueOnce(12);
      const handler = countValue(repositoryMock);
      await handler(req as unknown as Request, res as unknown as Response, next);
      expect(repositoryMock.countValues).toHaveBeenCalledWith(
        expect.objectContaining({
          timestampMin: expect.any(Date),
          timestampMax: expect.any(Date),
          context: expect.objectContaining({ a: 123 }),
        })
      );
      expect(res.send).toHaveBeenCalledWith(
        expect.objectContaining({
          count: 12,
        })
      );
    });

    it('can call next with no tenant', async () => {
      const req = {
        user: {
          tenantId,
          id: 'test-reader',
          roles: [ServiceUserRoles.Reader],
        },
        params: { namespace: 'test-service', name: 'test-value' },
        query: {},
      };
      const res = {
        send: jest.fn(),
      };
      const next = jest.fn();

      const handler = countValue(repositoryMock);
      await handler(req as unknown as Request, res as unknown as Response, next);
      expect(res.send).not.toHaveBeenCalled();
      expect(next).toHaveBeenCalledWith(expect.any(InvalidOperationError));
    });

    it('can call next with unauthorized user', async () => {
      const req = {
        tenant: {
          id: tenantId,
        },
        user: {
          tenantId,
          id: 'test-reader',
          roles: [],
        },
        params: { namespace: 'test-service', name: 'test-value' },
        query: {},
      };
      const res = {
        send: jest.fn(),
      };
      const next = jest.fn();

      const handler = countValue(repositoryMock);
      await handler(req as unknown as Request, res as unknown as Response, next);
      expect(res.send).not.toHaveBeenCalled();
      expect(next).toHaveBeenCalledWith(expect.any(UnauthorizedUserError));
    });

    it('can count value for proxy-authorized user without roles', async () => {
      const req = {
        tenant: {
          id: tenantId,
        },
        user: {
          tenantId,
          id: 'test-app',
          roles: [],
          isProxyAuthorized: true,
        },
        params: { namespace: 'test-service', name: 'test-value' },
        query: {},
      };
      const res = {
        send: jest.fn(),
      };
      const next = jest.fn();

      repositoryMock.countValues.mockResolvedValueOnce(12);
      const handler = countValue(repositoryMock);
      await handler(req as unknown as Request, res as unknown as Response, next);
      expect(res.send).toHaveBeenCalledWith(
        expect.objectContaining({
          count: 12,
        })
      );
    });

    it('can call next with unauthorized for proxy-authorized user of another tenant', async () => {
      const req = {
        tenant: {
          id: tenantId,
        },
        user: {
          tenantId: otherTenantId,
          id: 'test-app',
          roles: [],
          isProxyAuthorized: true,
        },
        params: { namespace: 'test-service', name: 'test-value' },
        query: {},
      };
      const res = {
        send: jest.fn(),
      };
      const next = jest.fn();

      const handler = countValue(repositoryMock);
      await handler(req as unknown as Request, res as unknown as Response, next);
      expect(res.send).not.toHaveBeenCalled();
      expect(next).toHaveBeenCalledWith(expect.any(UnauthorizedUserError));
    });
  });

  describe('writeValue', () => {
    it('can create handler', () => {
      const handler = writeValue(loggerMock, eventServiceMock, repositoryMock);
      expect(handler).toBeTruthy();
    });

    it('can write value', async () => {
      const req = {
        tenantId,
        user: {
          tenantId,
          id: 'test-reader',
          roles: [ServiceUserRoles.Reader],
        },
        params: { namespace: 'test-service', name: 'test-value' },
        query: {},
        body: {},
        getConfiguration: jest.fn(),
      };
      const res = {
        send: jest.fn(),
      };
      const next = jest.fn();

      req.getConfiguration.mockResolvedValueOnce([{}]);

      const value = {};
      repositoryMock.writeValues.mockResolvedValueOnce([
        {
          tenantId,
          timestamp: new Date(),
          context: {},
          correlationId: null,
          value,
        },
      ]);

      const handler = writeValue(loggerMock, eventServiceMock, repositoryMock);
      await handler(req as unknown as Request, res as unknown as Response, next);
      expect(eventServiceMock.send).not.toHaveBeenCalled();
      expect(res.send).toHaveBeenCalledWith(expect.objectContaining({ value }));
    });

    it('can write value record', async () => {
      const req = {
        tenantId,
        user: {
          tenantId,
          id: 'test-reader',
          roles: [ServiceUserRoles.Reader],
        },
        params: { namespace: 'test-service', name: 'test-value' },
        query: {},
        body: { value: {}, correlationId: '123', timestamp: new Date().toISOString() },
        getConfiguration: jest.fn(),
      };
      const res = {
        send: jest.fn(),
      };
      const next = jest.fn();

      req.getConfiguration.mockResolvedValueOnce([{}]);

      repositoryMock.writeValues.mockImplementationOnce((_ns, _n, _t, vs) => Promise.resolve(vs));

      const handler = writeValue(loggerMock, eventServiceMock, repositoryMock);
      await handler(req as unknown as Request, res as unknown as Response, next);
      expect(eventServiceMock.send).not.toHaveBeenCalled();
      expect(res.send).toHaveBeenCalledWith(
        expect.objectContaining({ correlationId: '123', timestamp: expect.any(Date) })
      );
    });

    it('can write defined value', async () => {
      const req = {
        tenantId,
        user: {
          tenantId,
          id: 'test-reader',
          roles: [ServiceUserRoles.Reader],
        },
        params: { namespace: 'test-service', name: 'test-value' },
        query: {},
        body: {},
        getConfiguration: jest.fn(),
      };
      const res = {
        send: jest.fn(),
      };
      const next = jest.fn();

      req.getConfiguration.mockResolvedValueOnce([{ 'test-service': namespace }]);

      const value = {};
      repositoryMock.writeValues.mockResolvedValueOnce([
        {
          tenantId,
          timestamp: new Date(),
          context: {},
          correlationId: null,
          value,
        },
      ]);

      const handler = writeValue(loggerMock, eventServiceMock, repositoryMock);
      await handler(req as unknown as Request, res as unknown as Response, next);
      expect(eventServiceMock.send).not.toHaveBeenCalled();
      expect(res.send).toHaveBeenCalledWith(expect.objectContaining({ value }));
    });

    it('can send write event for defined value', async () => {
      const req = {
        tenantId,
        user: {
          tenantId,
          id: 'test-reader',
          roles: [ServiceUserRoles.Reader],
        },
        params: { namespace: 'test-service', name: 'test-value' },
        query: {},
        body: {},
        getConfiguration: jest.fn(),
      };
      const res = {
        send: jest.fn(),
      };
      const next = jest.fn();

      req.getConfiguration.mockResolvedValueOnce([
        {
          'test-service': new NamespaceEntity(
            validationServiceMock,
            repositoryMock,
            {
              name: 'test-service',
              description: null,
              definitions: {
                'test-value': {
                  name: 'test-value',
                  description: null,
                  type: null,
                  jsonSchema: {},
                  sendWriteEvent: true,
                },
              },
            },
            tenantId
          ),
        },
      ]);

      const value = {};
      repositoryMock.writeValues.mockResolvedValueOnce([
        {
          tenantId,
          timestamp: new Date(),
          context: {},
          correlationId: null,
          value,
        },
      ]);

      const handler = writeValue(loggerMock, eventServiceMock, repositoryMock);
      await handler(req as unknown as Request, res as unknown as Response, next);
      expect(eventServiceMock.send).toHaveBeenCalledWith(expect.objectContaining({ name: 'value-written' }));
      expect(res.send).toHaveBeenCalledWith(expect.objectContaining({ value }));
    });

    it('can write array', async () => {
      const req = {
        tenantId,
        user: {
          tenantId,
          id: 'test-reader',
          roles: [ServiceUserRoles.Reader],
        },
        params: { namespace: 'test-service', name: 'test-value' },
        query: {},
        body: [{ value: {}, correlationId: '123', timestamp: new Date().toISOString() }],
        getConfiguration: jest.fn(),
      };
      const res = {
        send: jest.fn(),
      };
      const next = jest.fn();

      req.getConfiguration.mockResolvedValueOnce([{}]);

      repositoryMock.writeValues.mockImplementationOnce((_ns, _n, _t, vs) => Promise.resolve(vs));

      const handler = writeValue(loggerMock, eventServiceMock, repositoryMock);
      await handler(req as unknown as Request, res as unknown as Response, next);
      expect(eventServiceMock.send).not.toHaveBeenCalled();
      expect(res.send).toHaveBeenCalledWith(
        expect.arrayContaining([expect.objectContaining({ correlationId: '123', timestamp: expect.any(Date) })])
      );
    });

    it('can handle failed scalar write', async () => {
      const req = {
        tenantId,
        user: {
          tenantId,
          id: 'test-reader',
          roles: [ServiceUserRoles.Reader],
        },
        params: { namespace: 'test-service', name: 'test-value' },
        query: {},
        body: { value: {}, correlationId: '123', timestamp: new Date().toISOString() },
        getConfiguration: jest.fn(),
      };
      const res = {
        send: jest.fn(),
      };
      const next = jest.fn();

      req.getConfiguration.mockResolvedValueOnce([{}]);

      repositoryMock.writeValues.mockRejectedValueOnce(new Error('oh noes!'));

      const handler = writeValue(loggerMock, eventServiceMock, repositoryMock);
      await handler(req as unknown as Request, res as unknown as Response, next);
      expect(eventServiceMock.send).not.toHaveBeenCalled();
      expect(res.send).not.toHaveBeenCalled();
      expect(next).toHaveBeenCalledWith(expect.any(Error));
    });

    it('can handle failed array write', async () => {
      const req = {
        tenantId,
        user: {
          tenantId,
          id: 'test-reader',
          roles: [ServiceUserRoles.Reader],
        },
        params: { namespace: 'test-service', name: 'test-value' },
        query: {},
        body: [{ value: {}, correlationId: '123', timestamp: new Date().toISOString() }],
        getConfiguration: jest.fn(),
      };
      const res = {
        send: jest.fn(),
      };
      const next = jest.fn();

      req.getConfiguration.mockResolvedValueOnce([{}]);

      repositoryMock.writeValues.mockRejectedValueOnce(new Error('oh noes!'));

      const handler = writeValue(loggerMock, eventServiceMock, repositoryMock);
      await handler(req as unknown as Request, res as unknown as Response, next);
      expect(eventServiceMock.send).not.toHaveBeenCalled();
      expect(res.send).not.toHaveBeenCalled();
      expect(next).toHaveBeenCalledWith(expect.any(Error));
    });

    it('can write value on configuration error', async () => {
      const req = {
        tenantId,
        user: {
          tenantId,
          id: 'test-reader',
          roles: [ServiceUserRoles.Reader],
        },
        params: { namespace: 'test-service', name: 'test-value' },
        query: {},
        body: {},
        getConfiguration: jest.fn(),
      };
      const res = {
        send: jest.fn(),
      };
      const next = jest.fn();

      req.getConfiguration.mockRejectedValueOnce(new Error('oh noes!'));

      const value = {};
      repositoryMock.writeValues.mockResolvedValueOnce([
        {
          tenantId,
          timestamp: new Date(),
          context: {},
          correlationId: null,
          value,
        },
      ]);

      const handler = writeValue(loggerMock, eventServiceMock, repositoryMock);
      await handler(req as unknown as Request, res as unknown as Response, next);
      expect(eventServiceMock.send).not.toHaveBeenCalled();
      expect(res.send).toHaveBeenCalledWith(expect.objectContaining({ value }));
    });
  });

  describe('readMetrics', () => {
    it('can create handler', () => {
      const handler = readMetrics(repositoryMock);
      expect(handler).toBeTruthy();
    });

    it('can read metrics', async () => {
      const req = {
        tenant: {
          id: tenantId,
        },
        user: {
          tenantId,
          id: 'test-reader',
          roles: [ServiceUserRoles.Reader],
        },
        params: { namespace: 'test-service', name: 'test-value', metric: 'count' },
        query: {},
      };
      const res = {
        send: jest.fn(),
      };
      const next = jest.fn();

      const metrics = { count: { name: 'count', values: [] } };
      repositoryMock.readMetrics.mockResolvedValueOnce(metrics);
      const handler = readMetrics(repositoryMock);
      await handler(req as unknown as Request, res as unknown as Response, next);
      expect(res.send).toHaveBeenCalledWith(metrics);
    });

    it('can read metrics with criteria', async () => {
      const req = {
        tenant: {
          id: tenantId,
        },
        user: {
          tenantId,
          id: 'test-reader',
          roles: [ServiceUserRoles.Reader],
        },
        params: { namespace: 'test-service', name: 'test-value', metric: 'count' },
        query: {
          interval: 'weekly',
          criteria: JSON.stringify({
            metricLike: 'count',
            intervalMin: new Date().toISOString(),
            intervalMax: new Date().toISOString(),
          }),
        },
      };
      const res = {
        send: jest.fn(),
      };
      const next = jest.fn();

      const metrics = { count: { name: 'count', values: [] } };
      repositoryMock.readMetrics.mockResolvedValueOnce(metrics);
      const handler = readMetrics(repositoryMock);
      await handler(req as unknown as Request, res as unknown as Response, next);
      expect(repositoryMock.readMetrics).toHaveBeenCalledWith(
        tenantId,
        'test-service',
        'test-value',
        100,
        undefined,
        expect.objectContaining({
          interval: 'weekly',
          metricLike: 'count',
          intervalMin: expect.any(Date),
          intervalMax: expect.any(Date),
        })
      );
      expect(res.send).toHaveBeenCalledWith(metrics);
    });

    it('can call next for no tenant context', async () => {
      const req = {
        user: {
          tenantId,
          id: 'test-reader',
          roles: [ServiceUserRoles.Reader],
        },
        params: { namespace: 'test-service', name: 'test-value', metric: 'count' },
        query: {},
      };
      const res = {
        send: jest.fn(),
      };
      const next = jest.fn();

      const handler = readMetrics(repositoryMock);
      await handler(req as unknown as Request, res as unknown as Response, next);
      expect(res.send).not.toHaveBeenCalled();
      expect(next).toHaveBeenCalledWith(expect.any(InvalidOperationError));
    });

    it('can call next for unauthorized user', async () => {
      const req = {
        tenant: {
          id: tenantId,
        },
        user: {
          tenantId,
          id: 'test-reader',
          roles: [],
        },
        params: { namespace: 'test-service', name: 'test-value', metric: 'count' },
        query: {},
      };
      const res = {
        send: jest.fn(),
      };
      const next = jest.fn();

      const handler = readMetrics(repositoryMock);
      await handler(req as unknown as Request, res as unknown as Response, next);
      expect(res.send).not.toHaveBeenCalled();
      expect(next).toHaveBeenCalledWith(expect.any(UnauthorizedUserError));
    });

    it('can read metrics for proxy-authorized user without roles', async () => {
      const req = {
        tenant: {
          id: tenantId,
        },
        user: {
          tenantId,
          id: 'test-app',
          roles: [],
          isProxyAuthorized: true,
        },
        params: { namespace: 'test-service', name: 'test-value', metric: 'count' },
        query: {},
      };
      const res = {
        send: jest.fn(),
      };
      const next = jest.fn();

      const metrics = { count: { name: 'count', values: [] } };
      repositoryMock.readMetrics.mockResolvedValueOnce(metrics);
      const handler = readMetrics(repositoryMock);
      await handler(req as unknown as Request, res as unknown as Response, next);
      expect(res.send).toHaveBeenCalledWith(metrics);
    });

    it('can call next for proxy-authorized user of another tenant', async () => {
      const req = {
        tenant: {
          id: tenantId,
        },
        user: {
          tenantId: otherTenantId,
          id: 'test-app',
          roles: [],
          isProxyAuthorized: true,
        },
        params: { namespace: 'test-service', name: 'test-value', metric: 'count' },
        query: {},
      };
      const res = {
        send: jest.fn(),
      };
      const next = jest.fn();

      const handler = readMetrics(repositoryMock);
      await handler(req as unknown as Request, res as unknown as Response, next);
      expect(res.send).not.toHaveBeenCalled();
      expect(next).toHaveBeenCalledWith(expect.any(UnauthorizedUserError));
    });
  });

  describe('readMetric', () => {
    it('can create handler', () => {
      const handler = readMetric(repositoryMock);
      expect(handler).toBeTruthy();
    });

    it('can read metric', async () => {
      const req = {
        tenant: {
          id: tenantId,
        },
        user: {
          tenantId,
          id: 'test-reader',
          roles: [ServiceUserRoles.Reader],
        },
        params: { namespace: 'test-service', name: 'test-value', metric: 'count' },
        query: {},
      };
      const res = {
        send: jest.fn(),
      };
      const next = jest.fn();

      const metric = { name: 'count', values: [] };
      repositoryMock.readMetric.mockResolvedValueOnce(metric);
      const handler = readMetric(repositoryMock);
      await handler(req as unknown as Request, res as unknown as Response, next);
      expect(res.send).toHaveBeenCalledWith(metric);
    });

    it('can read metric with criteria', async () => {
      const req = {
        tenant: {
          id: tenantId,
        },
        user: {
          tenantId,
          id: 'test-reader',
          roles: [ServiceUserRoles.Reader],
        },
        params: { namespace: 'test-service', name: 'test-value', metric: 'count' },
        query: {
          interval: 'weekly',
          criteria: JSON.stringify({ intervalMin: new Date().toISOString(), intervalMax: new Date().toISOString() }),
        },
      };
      const res = {
        send: jest.fn(),
      };
      const next = jest.fn();

      const metric = { name: 'count', values: [] };
      repositoryMock.readMetric.mockResolvedValueOnce(metric);
      const handler = readMetric(repositoryMock);
      await handler(req as unknown as Request, res as unknown as Response, next);
      expect(repositoryMock.readMetric).toHaveBeenCalledWith(
        tenantId,
        'test-service',
        'test-value',
        'count',
        100,
        undefined,
        expect.objectContaining({ interval: 'weekly', intervalMin: expect.any(Date), intervalMax: expect.any(Date) })
      );
      expect(res.send).toHaveBeenCalledWith(metric);
    });

    it('can call next for no tenant context', async () => {
      const req = {
        user: {
          tenantId,
          id: 'test-reader',
          roles: [ServiceUserRoles.Reader],
        },
        params: { namespace: 'test-service', name: 'test-value', metric: 'count' },
        query: {},
      };
      const res = {
        send: jest.fn(),
      };
      const next = jest.fn();

      const handler = readMetric(repositoryMock);
      await handler(req as unknown as Request, res as unknown as Response, next);
      expect(res.send).not.toHaveBeenCalled();
      expect(next).toHaveBeenCalledWith(expect.any(InvalidOperationError));
    });

    it('can call next for unauthorized user', async () => {
      const req = {
        tenant: {
          id: tenantId,
        },
        user: {
          tenantId,
          id: 'test-reader',
          roles: [],
        },
        params: { namespace: 'test-service', name: 'test-value', metric: 'count' },
        query: {},
      };
      const res = {
        send: jest.fn(),
      };
      const next = jest.fn();

      const handler = readMetric(repositoryMock);
      await handler(req as unknown as Request, res as unknown as Response, next);
      expect(res.send).not.toHaveBeenCalled();
      expect(next).toHaveBeenCalledWith(expect.any(UnauthorizedUserError));
    });

    it('can read metric for proxy-authorized user without roles', async () => {
      const req = {
        tenant: {
          id: tenantId,
        },
        user: {
          tenantId,
          id: 'test-app',
          roles: [],
          isProxyAuthorized: true,
        },
        params: { namespace: 'test-service', name: 'test-value', metric: 'count' },
        query: {},
      };
      const res = {
        send: jest.fn(),
      };
      const next = jest.fn();

      const metric = { name: 'count', values: [] };
      repositoryMock.readMetric.mockResolvedValueOnce(metric);
      const handler = readMetric(repositoryMock);
      await handler(req as unknown as Request, res as unknown as Response, next);
      expect(res.send).toHaveBeenCalledWith(metric);
    });

    it('can call next for proxy-authorized user of another tenant', async () => {
      const req = {
        tenant: {
          id: tenantId,
        },
        user: {
          tenantId: otherTenantId,
          id: 'test-app',
          roles: [],
          isProxyAuthorized: true,
        },
        params: { namespace: 'test-service', name: 'test-value', metric: 'count' },
        query: {},
      };
      const res = {
        send: jest.fn(),
      };
      const next = jest.fn();

      const handler = readMetric(repositoryMock);
      await handler(req as unknown as Request, res as unknown as Response, next);
      expect(res.send).not.toHaveBeenCalled();
      expect(next).toHaveBeenCalledWith(expect.any(UnauthorizedUserError));
    });
  });

  describe('readPlatformMetrics', () => {
    it('can create handler', () => {
      const handler = readPlatformMetrics(repositoryMock);
      expect(handler).toBeTruthy();
    });

    it('can read platform metrics for a core user with the platform metrics reader role', async () => {
      const req = {
        user: {
          isCore: true,
          id: 'test-platform-reader',
          roles: [ServiceUserRoles.PlatformMetricsReader],
        },
        params: { namespace: 'test-service', name: 'test-value' },
        query: {},
      };
      const res = {
        send: jest.fn(),
      };
      const next = jest.fn();

      const metrics = { count: { name: 'count', values: [] } };
      repositoryMock.readPlatformMetrics.mockResolvedValueOnce(metrics);
      const handler = readPlatformMetrics(repositoryMock);
      await handler(req as unknown as Request, res as unknown as Response, next);
      expect(repositoryMock.readPlatformMetrics).toHaveBeenCalledWith(
        'test-service',
        'test-value',
        expect.objectContaining({ interval: 'daily' })
      );
      expect(res.send).toHaveBeenCalledWith(metrics);
    });

    it('can read platform metrics with criteria', async () => {
      const req = {
        user: {
          isCore: true,
          id: 'test-platform-reader',
          roles: [ServiceUserRoles.PlatformMetricsReader],
        },
        params: { namespace: 'test-service', name: 'test-value' },
        query: {
          interval: 'monthly',
          criteria: JSON.stringify({
            metricLike: 'count',
            intervalMin: new Date().toISOString(),
            intervalMax: new Date().toISOString(),
          }),
        },
      };
      const res = {
        send: jest.fn(),
      };
      const next = jest.fn();

      const metrics = { count: { name: 'count', values: [] } };
      repositoryMock.readPlatformMetrics.mockResolvedValueOnce(metrics);
      const handler = readPlatformMetrics(repositoryMock);
      await handler(req as unknown as Request, res as unknown as Response, next);
      expect(repositoryMock.readPlatformMetrics).toHaveBeenCalledWith(
        'test-service',
        'test-value',
        expect.objectContaining({
          interval: 'monthly',
          metricLike: 'count',
          intervalMin: expect.any(Date),
          intervalMax: expect.any(Date),
        })
      );
      expect(res.send).toHaveBeenCalledWith(metrics);
    });

    it('can call next for unauthorized tenant user with the tenant-scoped reader role', async () => {
      const req = {
        user: {
          tenantId,
          id: 'test-reader',
          roles: [ServiceUserRoles.Reader],
        },
        params: { namespace: 'test-service', name: 'test-value' },
        query: {},
      };
      const res = {
        send: jest.fn(),
      };
      const next = jest.fn();

      const handler = readPlatformMetrics(repositoryMock);
      await handler(req as unknown as Request, res as unknown as Response, next);
      expect(res.send).not.toHaveBeenCalled();
      expect(next).toHaveBeenCalledWith(expect.any(UnauthorizedUserError));
    });

    it('can call next for core user without the platform metrics reader role', async () => {
      const req = {
        user: {
          isCore: true,
          id: 'test-core-user',
          roles: [],
        },
        params: { namespace: 'test-service', name: 'test-value' },
        query: {},
      };
      const res = {
        send: jest.fn(),
      };
      const next = jest.fn();

      const handler = readPlatformMetrics(repositoryMock);
      await handler(req as unknown as Request, res as unknown as Response, next);
      expect(res.send).not.toHaveBeenCalled();
      expect(next).toHaveBeenCalledWith(expect.any(UnauthorizedUserError));
    });
  });
});
