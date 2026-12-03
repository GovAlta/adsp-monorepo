import { adspId, User } from '@abgov/adsp-service-sdk';
import { assertAuthenticatedHandler, createErrorHandler } from '@core-services/core-common';
import { createDocumentedResponseRecorder } from '@core-services/core-common/testing';
import * as express from 'express';
import { Express } from 'express';
import { join } from 'path';
import * as request from 'supertest';
import { Logger } from 'winston';
import { NamespaceEntity } from '../model';
import { ExportServiceRoles, ServiceUserRoles } from '../types';
import { createValueRouter } from './value';

jest.mock('../jobs/serviceMetricRollupRun', () => ({
  ...jest.requireActual('../jobs/serviceMetricRollupRun'),
  runServiceMetricRollupJob: jest.fn().mockResolvedValue(undefined),
}));

// Verifies the request validation, roles, and error responses documented in value.swagger.yml by sending
// requests through the router as mounted in main.ts (authenticated, then the router, then the error handler).
describe('value router documented behaviour', () => {
  const tenantId = adspId`urn:ads:platform:tenant-service:v2:/tenants/test`;
  const otherTenantId = adspId`urn:ads:platform:tenant-service:v2:/tenants/other`;

  const documented = createDocumentedResponseRecorder(join(__dirname, 'value.swagger.yml'));

  const loggerMock = {
    debug: jest.fn(),
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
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

  const eventServiceMock = { send: jest.fn() };

  const eventResourceRollupRepositoryMock = { countDistinct: jest.fn() };

  const jobId = '1f0e8a3c-5b2d-4c6e-9a7f-2d3b4c5e6f70';
  const jobRepositoryMock = {
    create: jest.fn(),
    get: jest.fn(),
    transition: jest.fn(),
    findActiveOverlap: jest.fn(),
    failStale: jest.fn(),
    deleteFinished: jest.fn(),
  };

  const namespace = new NamespaceEntity(
    validationServiceMock,
    repositoryMock,
    {
      name: 'test-service',
      description: null,
      definitions: { 'test-value': { name: 'test-value', description: null, type: null, jsonSchema: {} } },
    },
    tenantId,
  );

  const user = (roles: string[], overrides: Partial<User> = {}) =>
    ({ id: 'tester', name: 'Tester', tenantId, isCore: false, roles, ...overrides }) as User;
  const reader = user([ServiceUserRoles.Reader]);
  const writer = user([ServiceUserRoles.Writer]);
  const noRole = user([]);

  function createApp(currentUser: User | null, withTenant = true): Express {
    const app = express();
    app.use(documented.middleware);
    app.use(express.json());
    app.use((req, _res, next) => {
      req.user = currentUser;
      req.isAuthenticated = (() => !!currentUser) as typeof req.isAuthenticated;
      req.tenant = withTenant ? ({ id: tenantId } as typeof req.tenant) : undefined;
      req.getConfiguration = jest.fn().mockResolvedValue([{ 'test-service': namespace }]);
      next();
    });
    app.use(assertAuthenticatedHandler);
    app.use(
      '/value/v1',
      createValueRouter({
        logger: loggerMock,
        repository: repositoryMock as never,
        serviceMetricRollupRepository: {} as never,
        serviceMetricRollupTrailingDays: 7,
        serviceMetricRollupJobRepository: jobRepositoryMock as never,
        serviceMetricRollupJobTimeoutMinutes: 60,
        eventResourceRollupRepository: eventResourceRollupRepositoryMock as never,
        eventService: eventServiceMock,
        auditService: { record: jest.fn().mockResolvedValue({}), flush: jest.fn() } as never,
      }),
    );
    app.use(createErrorHandler(loggerMock));
    return app;
  }

  afterEach(async () => {
    await documented.assertDocumented();
  });

  beforeEach(() => {
    jest.clearAllMocks();
    validationServiceMock.validate.mockReset();
    repositoryMock.readValues.mockResolvedValue({ results: [], page: { size: 0 } });
    repositoryMock.countValues.mockResolvedValue(0);
    repositoryMock.readMetrics.mockResolvedValue({});
    repositoryMock.readMetric.mockResolvedValue({ name: 'test', values: [], page: {} });
    repositoryMock.readPlatformMetrics.mockResolvedValue({});
    eventResourceRollupRepositoryMock.countDistinct.mockResolvedValue(0);
    jobRepositoryMock.failStale.mockResolvedValue(0);
    jobRepositoryMock.findActiveOverlap.mockResolvedValue(null);
    jobRepositoryMock.create.mockImplementation(async (job) => ({ ...job, id: jobId, status: 'queued' }));
    repositoryMock.writeValues.mockImplementation((_ns, _name, tenantId, values) =>
      Promise.resolve(values.map((value) => ({ ...value, tenantId }))),
    );
  });

  it('responds 401 when there is no authenticated user', async () => {
    const res = await request(createApp(null)).get('/value/v1/test-service/values/test-value');
    expect(res.status).toBe(401);
  });

  describe('GET /:namespace/values', () => {
    it('responds with the latest value keyed by namespace and value name for a value-reader', async () => {
      repositoryMock.readValues.mockResolvedValueOnce({ results: [{ value: 120, tenantId }], page: {} });
      const res = await request(createApp(reader)).get('/value/v1/test-service/values');
      expect(res.status).toBe(200);
      expect(res.body).toEqual({ 'test-service': { 'test-value': { value: 120 } } });
    });

    it('responds 403 without the value-reader role', async () => {
      const res = await request(createApp(noRole)).get('/value/v1/test-service/values');
      expect(res.status).toBe(403);
      expect(res.body.errorMessage).toBeTruthy();
    });

    it('responds 404 for an unknown namespace', async () => {
      const res = await request(createApp(reader)).get('/value/v1/unknown/values');
      expect(res.status).toBe(404);
      expect(res.body.errorMessage).toContain('unknown');
    });

    it('responds 404 when none of the requested names have a definition', async () => {
      const res = await request(createApp(reader)).get('/value/v1/test-service/values?names=not-defined');
      expect(res.status).toBe(404);
    });

    it('responds 400 for a namespace longer than 50 characters', async () => {
      const res = await request(createApp(reader)).get(`/value/v1/${'a'.repeat(51)}/values`);
      expect(res.status).toBe(400);
    });

    it('reads only the requested tenant for a core user with tenantId', async () => {
      const coreReader = user([ServiceUserRoles.Reader], { isCore: true, tenantId: undefined });
      const res = await request(createApp(coreReader)).get(
        `/value/v1/test-service/values?tenantId=${encodeURIComponent(tenantId.toString())}`,
      );
      expect(res.status).toBe(200);
      expect(repositoryMock.readValues).toHaveBeenCalledWith(1, undefined, expect.objectContaining({ tenantId }));
    });

    it('responds 400 for a tenant user without a tenant context', async () => {
      const res = await request(createApp(reader, false)).get('/value/v1/test-service/values');
      expect(res.status).toBe(400);
      expect(res.body.errorMessage).toBe('Tenant context is required for operation.');
    });
  });

  describe('GET /:namespace/values/:name', () => {
    const bounds = {
      timestampMin: '2026-10-01T00:00:00.000Z',
      timestampMax: '2026-10-02T00:00:00.000Z',
    };

    it('defaults top to 10', async () => {
      const res = await request(createApp(reader)).get('/value/v1/test-service/values/test-value');
      expect(res.status).toBe(200);
      expect(repositoryMock.readValues).toHaveBeenCalledWith(10, undefined, expect.any(Object), 'desc');
    });

    it('accepts order=asc', async () => {
      const res = await request(createApp(reader)).get('/value/v1/test-service/values/test-value?order=asc');
      expect(res.status).toBe(200);
      expect(repositoryMock.readValues).toHaveBeenCalledWith(10, undefined, expect.any(Object), 'asc');
    });

    it('responds 400 for an order other than asc or desc', async () => {
      const res = await request(createApp(reader)).get('/value/v1/test-service/values/test-value?order=newest');
      expect(res.status).toBe(400);
      expect(repositoryMock.readValues).not.toHaveBeenCalled();
    });

    it.each(['0', '5001', 'abc'])('responds 400 for top=%s', async (top) => {
      const res = await request(createApp(reader)).get(`/value/v1/test-service/values/test-value?top=${top}`);
      expect(res.status).toBe(400);
      expect(res.body.errorMessage).toContain('top');
      expect(repositoryMock.readValues).not.toHaveBeenCalled();
    });

    it.each(['1', '5000'])('accepts top=%s', async (top) => {
      const res = await request(createApp(reader)).get(`/value/v1/test-service/values/test-value?top=${top}`);
      expect(res.status).toBe(200);
      expect(repositoryMock.readValues).toHaveBeenCalledWith(parseInt(top), undefined, expect.any(Object), 'desc');
    });

    it('responds 400 for a timestampMin that is not ISO 8601', async () => {
      const res = await request(createApp(reader)).get(
        '/value/v1/test-service/values/test-value?timestampMin=yesterday',
      );
      expect(res.status).toBe(400);
    });

    it('responds 400 for a context that is not valid JSON', async () => {
      const res = await request(createApp(reader)).get('/value/v1/test-service/values/test-value?context=not-json');
      expect(res.status).toBe(400);
    });

    // A cursor that does not decode to a number reached the database as an offset of NaN.
    it('responds 400 for an after cursor that is not an encoded offset', async () => {
      const res = await request(createApp(reader)).get('/value/v1/test-service/values/test-value?after=not-a-cursor');
      expect(res.status).toBe(400);
      expect(repositoryMock.readValues).not.toHaveBeenCalled();
    });

    it('responds 400 for a value name longer than 50 characters', async () => {
      const res = await request(createApp(reader)).get(`/value/v1/test-service/values/${'a'.repeat(51)}`);
      expect(res.status).toBe(400);
    });

    it('passes the value and url filters to the repository', async () => {
      await request(createApp(reader)).get('/value/v1/test-service/values/test-value?value=target-1&url=%2Fapi');
      expect(repositoryMock.readValues).toHaveBeenCalledWith(
        10,
        undefined,
        expect.objectContaining({ value: 'target-1', url: '/api' }),
        'desc',
      );
    });

    it('passes a bounded payload path and scalar value to the repository', async () => {
      const res = await request(createApp(reader)).get(
        '/value/v1/event-service/values/event?timestampMin=2026-10-01T00%3A00%3A00.000Z&timestampMax=2026-10-02T00%3A00%3A00.000Z&payloadPath=applicant.contact.email&payloadValue=jane%40example.gov.ab.ca',
      );

      expect(res.status).toBe(200);
      expect(repositoryMock.readValues).toHaveBeenCalledWith(
        10,
        undefined,
        expect.objectContaining({
          timestampMin: expect.any(Date),
          timestampMax: expect.any(Date),
          payloadPath: 'applicant.contact.email',
          payloadValue: 'jane@example.gov.ab.ca',
        }),
        'desc',
      );
    });

    it('passes all bounded JSON payload conditions to the repository', async () => {
      const payload = { applicationId: 'application-12345', status: 'submitted' };
      const res = await request(createApp(reader))
        .get('/value/v1/event-service/values/event')
        .query({
          timestampMin: '2026-10-01T00:00:00.000Z',
          timestampMax: '2026-10-02T00:00:00.000Z',
          payload: JSON.stringify(payload),
        });

      expect(res.status).toBe(200);
      expect(repositoryMock.readValues).toHaveBeenCalledWith(
        10,
        undefined,
        expect.objectContaining({ payload }),
        'desc',
      );
    });

    it.each([
      ['a missing payload value', { ...bounds, payloadPath: 'applicationId' }],
      ['an invalid payload path', { ...bounds, payloadPath: '$.applicationId', payloadValue: '12345' }],
      ['an unbounded payload search', { payloadPath: 'applicationId', payloadValue: '12345' }],
      ['malformed payload JSON', { ...bounds, payload: '{"applicationId"' }],
      [
        'both payload search approaches',
        { ...bounds, payloadPath: 'applicationId', payloadValue: '12345', payload: '{"status":"submitted"}' },
      ],
    ])('responds 400 for %s', async (_description, query) => {
      const res = await request(createApp(reader)).get('/value/v1/event-service/values/event').query(query);

      expect(res.status).toBe(400);
      expect(repositoryMock.readValues).not.toHaveBeenCalled();
    });

    it('allows the export-service export-job role', async () => {
      const res = await request(createApp(user([ExportServiceRoles.ExportJob]))).get(
        '/value/v1/test-service/values/test-value',
      );
      expect(res.status).toBe(200);
    });

    it('responds 403 without the value-reader or export-job role', async () => {
      const res = await request(createApp(noRole)).get('/value/v1/test-service/values/test-value');
      expect(res.status).toBe(403);
    });

    it('allows a core user to read without a tenant context', async () => {
      const coreReader = user([ServiceUserRoles.Reader], { isCore: true, tenantId: undefined });
      const res = await request(createApp(coreReader, false)).get('/value/v1/test-service/values/test-value');
      expect(res.status).toBe(200);
    });

    it('responds 400 for a tenant user without a tenant context', async () => {
      const res = await request(createApp(reader, false)).get('/value/v1/test-service/values/test-value');
      expect(res.status).toBe(400);
      expect(res.body.errorMessage).toBe('Tenant context is required for operation.');
    });

    it('responds with records keyed by namespace and name, and a page', async () => {
      repositoryMock.readValues.mockResolvedValueOnce({
        results: [{ value: 120, tenantId }],
        page: { after: null, next: 'MTA=', size: 1 },
      });
      const res = await request(createApp(reader)).get('/value/v1/test-service/values/test-value');
      expect(res.body).toEqual({
        'test-service': { 'test-value': [{ value: 120 }] },
        page: { after: null, next: 'MTA=', size: 1 },
      });
    });
  });

  describe('GET /event-resources/distinct-count', () => {
    const period = 'intervalMin=2025-11-01T00:00:00.000Z&intervalMax=2026-11-01T00:00:00.000Z';
    const pdfTemplates = `namespace=pdf-service&contextKey=templateId&${period}`;

    it('responds with the distinct count across every rolled-up event by default', async () => {
      eventResourceRollupRepositoryMock.countDistinct.mockResolvedValueOnce(12);
      const res = await request(createApp(reader)).get(`/value/v1/event-resources/distinct-count?${pdfTemplates}`);
      expect(res.status).toBe(200);
      expect(res.body).toEqual({
        namespace: 'pdf-service',
        contextKey: 'templateId',
        names: ['pdf-generation-queued', 'pdf-generated', 'pdf-generation-failed'],
        intervalMin: '2025-11-01T00:00:00.000Z',
        intervalMax: '2026-11-01T00:00:00.000Z',
        count: 12,
      });
      expect(eventResourceRollupRepositoryMock.countDistinct).toHaveBeenCalledWith({
        tenant: tenantId.toString(),
        namespace: 'pdf-service',
        names: ['pdf-generation-queued', 'pdf-generated', 'pdf-generation-failed'],
        contextKey: 'templateId',
        from: new Date('2025-11-01T00:00:00.000Z'),
        to: new Date('2026-11-01T00:00:00.000Z'),
      });
    });

    it('counts across only the events named', async () => {
      const res = await request(createApp(reader)).get(
        `/value/v1/event-resources/distinct-count?${pdfTemplates}&names=pdf-generated`,
      );
      expect(res.status).toBe(200);
      expect(eventResourceRollupRepositoryMock.countDistinct).toHaveBeenCalledWith(
        expect.objectContaining({ names: ['pdf-generated'] }),
      );
    });

    it('responds 403 without the value-reader role', async () => {
      const res = await request(createApp(noRole)).get(`/value/v1/event-resources/distinct-count?${pdfTemplates}`);
      expect(res.status).toBe(403);
    });

    it('responds 400 without a tenant context', async () => {
      const coreReader = user([ServiceUserRoles.Reader], { isCore: true, tenantId: undefined });
      const res = await request(createApp(coreReader, false)).get(
        `/value/v1/event-resources/distinct-count?${pdfTemplates}`,
      );
      expect(res.status).toBe(400);
    });

    // The rollup only has rows for its own sources, so anything else would undercount rather than fail.
    it('responds 400 for a namespace and context key that are not rolled up', async () => {
      const res = await request(createApp(reader)).get(
        `/value/v1/event-resources/distinct-count?namespace=test-service&contextKey=templateId&${period}`,
      );
      expect(res.status).toBe(400);
      // tenant-management-gateway falls back to the event log on this wording, and only on this.
      expect(res.body.errorMessage).toContain('not rolled up');
      expect(eventResourceRollupRepositoryMock.countDistinct).not.toHaveBeenCalled();
    });

    it('responds 400 for an event the rollup does not maintain', async () => {
      const res = await request(createApp(reader)).get(
        `/value/v1/event-resources/distinct-count?${pdfTemplates}&names=pdf-generated,pdf-deleted`,
      );
      expect(res.status).toBe(400);
      expect(res.body.errorMessage).toContain('pdf-deleted');
      expect(res.body.errorMessage).toContain('not rolled up');
    });

    it('responds 400 when the period is missing', async () => {
      const res = await request(createApp(reader)).get(
        '/value/v1/event-resources/distinct-count?namespace=pdf-service&contextKey=templateId',
      );
      expect(res.status).toBe(400);
    });

    it('responds 400 for an empty period', async () => {
      const res = await request(createApp(reader)).get(
        '/value/v1/event-resources/distinct-count?namespace=pdf-service&contextKey=templateId' +
          '&intervalMin=2026-11-01T00:00:00.000Z&intervalMax=2026-11-01T00:00:00.000Z',
      );
      expect(res.status).toBe(400);
    });

    // A report can reach back years, and the rolled up days cost the same however many there are.
    it('counts a period longer than two years', async () => {
      const res = await request(createApp(reader)).get(
        '/value/v1/event-resources/distinct-count?namespace=pdf-service&contextKey=templateId' +
          '&intervalMin=2023-01-01T00:00:00.000Z&intervalMax=2026-01-01T00:00:00.000Z',
      );
      expect(res.status).toBe(200);
      expect(eventResourceRollupRepositoryMock.countDistinct).toHaveBeenCalledWith(
        expect.objectContaining({
          from: new Date('2023-01-01T00:00:00.000Z'),
          to: new Date('2026-01-01T00:00:00.000Z'),
        }),
      );
    });
  });

  describe('GET /:namespace/values/:name/count', () => {
    it('responds with the count for a value-reader', async () => {
      repositoryMock.countValues.mockResolvedValueOnce(1024);
      const res = await request(createApp(reader)).get('/value/v1/test-service/values/test-value/count');
      expect(res.status).toBe(200);
      expect(res.body).toEqual({ namespace: 'test-service', name: 'test-value', count: 1024 });
    });

    it('responds 403 without the value-reader role', async () => {
      const res = await request(createApp(noRole)).get('/value/v1/test-service/values/test-value/count');
      expect(res.status).toBe(403);
    });

    it('responds 400 without a tenant context, even for a core user', async () => {
      const coreReader = user([ServiceUserRoles.Reader], { isCore: true, tenantId: undefined });
      const res = await request(createApp(coreReader, false)).get('/value/v1/test-service/values/test-value/count');
      expect(res.status).toBe(400);
    });

    it('responds 400 for a timestampMax that is not ISO 8601', async () => {
      const res = await request(createApp(reader)).get(
        '/value/v1/test-service/values/test-value/count?timestampMax=tomorrow',
      );
      expect(res.status).toBe(400);
    });

    it('responds 400 for a context that is not valid JSON', async () => {
      const res = await request(createApp(reader)).get(
        '/value/v1/test-service/values/test-value/count?context=not-json',
      );
      expect(res.status).toBe(400);
    });
  });

  // criteria is parsed from a query string, so neither the JSON itself nor the interval bounds inside it
  // are checked by the route schema.
  const invalidCriteria: [string, string][] = [
    ['criteria that is not JSON', 'not-json'],
    ['criteria that is not a JSON object', '"a string"'],
    ['an intervalMin that is not a date', '{"intervalMin":"yesterday"}'],
    ['an intervalMax that is not a date', '{"intervalMax":"yesterday"}'],
  ];

  describe('GET /:namespace/values/:name/metrics', () => {
    it('defaults interval to daily and top to 100', async () => {
      const res = await request(createApp(reader)).get('/value/v1/test-service/values/test-value/metrics');
      expect(res.status).toBe(200);
      expect(repositoryMock.readMetrics).toHaveBeenCalledWith(
        tenantId,
        'test-service',
        'test-value',
        100,
        undefined,
        expect.objectContaining({ interval: 'daily' }),
      );
    });

    it.each(['0', '5001'])('responds 400 for top=%s', async (top) => {
      const res = await request(createApp(reader)).get(`/value/v1/test-service/values/test-value/metrics?top=${top}`);
      expect(res.status).toBe(400);
    });

    it('responds 403 without the value-reader role', async () => {
      const res = await request(createApp(noRole)).get('/value/v1/test-service/values/test-value/metrics');
      expect(res.status).toBe(403);
    });

    it('responds 400 without a tenant context', async () => {
      const res = await request(createApp(reader, false)).get('/value/v1/test-service/values/test-value/metrics');
      expect(res.status).toBe(400);
    });

    it.each(invalidCriteria)('responds 400 for %s', async (_description, criteria) => {
      const res = await request(createApp(reader)).get(
        `/value/v1/test-service/values/test-value/metrics?criteria=${encodeURIComponent(criteria)}`,
      );
      expect(res.status).toBe(400);
      expect(repositoryMock.readMetrics).not.toHaveBeenCalled();
    });
  });

  describe('GET /:namespace/values/:name/metrics/:metric', () => {
    it('defaults interval to daily and top to 100', async () => {
      const res = await request(createApp(reader)).get('/value/v1/test-service/values/test-value/metrics/count');
      expect(res.status).toBe(200);
      expect(repositoryMock.readMetric).toHaveBeenCalledWith(
        tenantId,
        'test-service',
        'test-value',
        'count',
        100,
        undefined,
        expect.objectContaining({ interval: 'daily' }),
      );
    });

    it.each(['0', '5001'])('responds 400 for top=%s', async (top) => {
      const res = await request(createApp(reader)).get(
        `/value/v1/test-service/values/test-value/metrics/count?top=${top}`,
      );
      expect(res.status).toBe(400);
    });

    it('responds 403 without the value-reader role', async () => {
      const res = await request(createApp(noRole)).get('/value/v1/test-service/values/test-value/metrics/count');
      expect(res.status).toBe(403);
    });

    it('responds 400 without a tenant context', async () => {
      const res = await request(createApp(reader, false)).get('/value/v1/test-service/values/test-value/metrics/count');
      expect(res.status).toBe(400);
    });

    it.each(invalidCriteria)('responds 400 for %s', async (_description, criteria) => {
      const res = await request(createApp(reader)).get(
        `/value/v1/test-service/values/test-value/metrics/count?criteria=${encodeURIComponent(criteria)}`,
      );
      expect(res.status).toBe(400);
      expect(repositoryMock.readMetric).not.toHaveBeenCalled();
    });
  });

  describe('GET /:namespace/values/:name/platform-metrics', () => {
    it('allows a core user with the value-platform-metrics-reader role', async () => {
      const coreUser = user([ServiceUserRoles.PlatformMetricsReader], { isCore: true, tenantId: undefined });
      const res = await request(createApp(coreUser, false)).get(
        '/value/v1/test-service/values/test-value/platform-metrics',
      );
      expect(res.status).toBe(200);
    });

    it('responds 403 for a tenant user with the value-platform-metrics-reader role', async () => {
      const res = await request(createApp(user([ServiceUserRoles.PlatformMetricsReader]))).get(
        '/value/v1/test-service/values/test-value/platform-metrics',
      );
      expect(res.status).toBe(403);
      expect(res.body.errorMessage).toBeTruthy();
    });

    it('responds 400 for a value name longer than 50 characters', async () => {
      const coreUser = user([ServiceUserRoles.PlatformMetricsReader], { isCore: true, tenantId: undefined });
      const res = await request(createApp(coreUser, false)).get(
        `/value/v1/test-service/values/${'a'.repeat(51)}/platform-metrics`,
      );
      expect(res.status).toBe(400);
      expect(repositoryMock.readPlatformMetrics).not.toHaveBeenCalled();
    });

    it('responds 403 for a core user with only the value-reader role', async () => {
      const coreReader = user([ServiceUserRoles.Reader], { isCore: true, tenantId: undefined });
      const res = await request(createApp(coreReader, false)).get(
        '/value/v1/test-service/values/test-value/platform-metrics',
      );
      expect(res.status).toBe(403);
    });

    it.each(invalidCriteria)('responds 400 for %s', async (_description, criteria) => {
      const coreUser = user([ServiceUserRoles.PlatformMetricsReader], { isCore: true, tenantId: undefined });
      const res = await request(createApp(coreUser, false)).get(
        `/value/v1/test-service/values/test-value/platform-metrics?criteria=${encodeURIComponent(criteria)}`,
      );
      expect(res.status).toBe(400);
      expect(repositoryMock.readPlatformMetrics).not.toHaveBeenCalled();
    });
  });

  describe('POST /:namespace/values/:name', () => {
    it('writes a value envelope and responds with the written record', async () => {
      const res = await request(createApp(writer))
        .post('/value/v1/test-service/values/test-value')
        .send({
          correlationId: 'request-1',
          context: { endpoint: '/api' },
          timestamp: '2026-09-24T17:00:00.000Z',
          value: 120,
        });
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ correlationId: 'request-1', value: 120 });
      expect(res.body.tenantId).toBeUndefined();
    });

    it('writes a bare JSON object as the value', async () => {
      const res = await request(createApp(writer))
        .post('/value/v1/test-service/values/test-value')
        .send({ responseTime: 120 });
      expect(res.status).toBe(200);
      expect(res.body.value).toEqual({ responseTime: 120 });
    });

    it('responds with an array when the body is an array', async () => {
      const res = await request(createApp(writer))
        .post('/value/v1/test-service/values/test-value')
        .send([{ value: 120 }, { value: 95 }]);
      expect(res.status).toBe(200);
      expect(res.body).toHaveLength(2);
    });

    it('skips records that fail the definition schema', async () => {
      validationServiceMock.validate.mockImplementation((_ctx, _key, value) => {
        if (value === 'bad') throw new Error('invalid');
      });
      const res = await request(createApp(writer))
        .post('/value/v1/test-service/values/test-value')
        .send([{ value: 120 }, { value: 'bad' }]);
      expect(res.status).toBe(200);
      expect(res.body).toHaveLength(1);
      expect(res.body[0].value).toBe(120);
    });

    it('responds 403 without the value-writer role', async () => {
      const res = await request(createApp(reader)).post('/value/v1/test-service/values/test-value').send({ value: 1 });
      expect(res.status).toBe(403);
      expect(repositoryMock.writeValues).not.toHaveBeenCalled();
    });

    it('responds 403 for a tenant user writing to another tenant', async () => {
      const res = await request(createApp(writer))
        .post('/value/v1/test-service/values/test-value')
        .send({ value: 1, tenantId: otherTenantId.toString() });
      expect(res.status).toBe(403);
    });

    it('allows a core user to write to a tenant specified by tenantId in the body', async () => {
      const coreWriter = user([ServiceUserRoles.Writer], { isCore: true, tenantId: undefined });
      const res = await request(createApp(coreWriter, false))
        .post('/value/v1/test-service/values/test-value')
        .send({ value: 1, tenantId: otherTenantId.toString() });
      expect(res.status).toBe(200);
      expect(repositoryMock.writeValues.mock.calls[0][2].toString()).toBe(otherTenantId.toString());
    });

    it('responds 400 for a core user without a tenantId', async () => {
      const coreWriter = user([ServiceUserRoles.Writer], { isCore: true, tenantId: undefined });
      const res = await request(createApp(coreWriter, false))
        .post('/value/v1/test-service/values/test-value')
        .send({ value: 1 });
      expect(res.status).toBe(400);
      expect(res.body.errorMessage).toBe('Cannot write value without tenant context');
      expect(repositoryMock.writeValues).not.toHaveBeenCalled();
    });

    it('responds 400 for a timestamp that is not ISO 8601', async () => {
      const res = await request(createApp(writer))
        .post('/value/v1/test-service/values/test-value')
        .send({ value: 1, timestamp: 'now' });
      expect(res.status).toBe(400);
      expect(res.body.errorMessage).toContain('timestamp');
    });

    it('responds 400 for a context that is not an object', async () => {
      const res = await request(createApp(writer))
        .post('/value/v1/test-service/values/test-value')
        .send({ value: 1, context: 'not-an-object' });
      expect(res.status).toBe(400);
    });

    it.each([
      ['a number', 123],
      ['a urn with more segments than a resource', 'urn:ads:platform:tenant-service:v2:/tenants/test:extra'],
    ])('responds 400 for a tenantId that is %s', async (_description, tenantId) => {
      const coreWriter = user([ServiceUserRoles.Writer], { isCore: true, tenantId: undefined });
      const res = await request(createApp(coreWriter, false))
        .post('/value/v1/test-service/values/test-value')
        .send({ value: 1, tenantId });
      expect(res.status).toBe(400);
      expect(repositoryMock.writeValues).not.toHaveBeenCalled();
    });
  });

  describe('POST /service-metric-rollups/run', () => {
    const yesterday = () => new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
    const today = () => new Date().toISOString().slice(0, 10);

    it('accepts the requested range as a job for a value-writer', async () => {
      const res = await request(createApp(writer))
        .post('/value/v1/service-metric-rollups/run')
        .send({ start: '2026-09-01', end: '2026-09-07' });
      expect(res.status).toBe(202);
      expect(res.headers.location).toBe(`/value/v1/service-metric-rollups/jobs/${jobId}`);
      expect(res.body).toEqual({
        urn: `urn:ads:platform:value-service:v1:/service-metric-rollups/jobs/${jobId}`,
        id: jobId,
        status: 'queued',
        result: null,
      });
      expect(jobRepositoryMock.create).toHaveBeenCalledWith(
        expect.objectContaining({ tenant: tenantId.toString() }),
      );
    });

    it('restricts a tenant user to their own tenant, ignoring tenantId', async () => {
      const res = await request(createApp(writer))
        .post('/value/v1/service-metric-rollups/run')
        .send({ start: yesterday(), tenantId: otherTenantId.toString() });
      expect(res.status).toBe(202);
      expect(jobRepositoryMock.create).toHaveBeenCalledWith(
        expect.objectContaining({ tenant: tenantId.toString() }),
      );
    });

    it('allows a core user to roll up a specific tenant', async () => {
      const coreWriter = user([ServiceUserRoles.Writer], { isCore: true, tenantId: undefined });
      const res = await request(createApp(coreWriter, false))
        .post('/value/v1/service-metric-rollups/run')
        .send({ start: yesterday(), tenantId: otherTenantId.toString() });
      expect(res.status).toBe(202);
      expect(jobRepositoryMock.create).toHaveBeenCalledWith(
        expect.objectContaining({ tenant: otherTenantId.toString() }),
      );
    });

    it('rolls up all tenants for a core user without tenantId', async () => {
      const coreWriter = user([ServiceUserRoles.Writer], { isCore: true, tenantId: undefined });
      const res = await request(createApp(coreWriter, false))
        .post('/value/v1/service-metric-rollups/run')
        .send({ start: yesterday() });
      expect(res.status).toBe(202);
      expect(jobRepositoryMock.create).toHaveBeenCalledWith(expect.objectContaining({ tenant: undefined }));
    });

    it('responds 409 while an overlapping run is in progress', async () => {
      jobRepositoryMock.findActiveOverlap.mockResolvedValueOnce({ id: jobId });
      const res = await request(createApp(writer)).post('/value/v1/service-metric-rollups/run').send({});
      expect(res.status).toBe(409);
      expect(jobRepositoryMock.create).not.toHaveBeenCalled();
    });

    it('responds 400 for the current partial day', async () => {
      const res = await request(createApp(writer)).post('/value/v1/service-metric-rollups/run').send({ end: today() });
      expect(res.status).toBe(400);
    });

    it('responds 400 when start is after end', async () => {
      const res = await request(createApp(writer))
        .post('/value/v1/service-metric-rollups/run')
        .send({ start: '2026-09-07', end: '2026-09-01' });
      expect(res.status).toBe(400);
    });

    it('responds 400 for a start that is not ISO 8601', async () => {
      const res = await request(createApp(writer))
        .post('/value/v1/service-metric-rollups/run')
        .send({ start: 'last week' });
      expect(res.status).toBe(400);
    });

    it('responds 403 without the value-writer role', async () => {
      const res = await request(createApp(reader)).post('/value/v1/service-metric-rollups/run').send({});
      expect(res.status).toBe(403);
    });
  });

  describe('GET /service-metric-rollups/jobs/:jobId', () => {
    const day = new Date('2026-09-01T00:00:00.000Z');
    const job = {
      id: jobId,
      tenant: tenantId.toString(),
      createdBy: { id: 'tester', name: 'Tester' },
      range: { start: day, end: day },
      status: 'completed',
      rollups: 42,
      createdAt: day,
      updatedAt: day,
    };

    it('returns the job to a value-writer in the tenant', async () => {
      jobRepositoryMock.get.mockResolvedValueOnce(job);
      const res = await request(createApp(writer)).get(`/value/v1/service-metric-rollups/jobs/${jobId}`);
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ id: jobId, status: 'completed', result: { rollups: 42 }, error: null });
    });

    it('responds 400 for a jobId that is not a UUID', async () => {
      const res = await request(createApp(writer)).get('/value/v1/service-metric-rollups/jobs/not-a-uuid');
      expect(res.status).toBe(400);
      expect(jobRepositoryMock.get).not.toHaveBeenCalled();
    });

    it('responds 403 for a tenant user who is neither the creator nor a value-writer', async () => {
      jobRepositoryMock.get.mockResolvedValueOnce({ ...job, createdBy: { id: 'someone-else', name: 'Someone' } });
      const res = await request(createApp(reader)).get(`/value/v1/service-metric-rollups/jobs/${jobId}`);
      expect(res.status).toBe(403);
    });

    it("responds 404 for another tenant's job", async () => {
      jobRepositoryMock.get.mockResolvedValueOnce({ ...job, tenant: otherTenantId.toString() });
      const res = await request(createApp(writer)).get(`/value/v1/service-metric-rollups/jobs/${jobId}`);
      expect(res.status).toBe(404);
    });

    it('responds 404 for an unknown job', async () => {
      jobRepositoryMock.get.mockResolvedValueOnce(null);
      const res = await request(createApp(writer)).get(`/value/v1/service-metric-rollups/jobs/${jobId}`);
      expect(res.status).toBe(404);
    });
  });
});
