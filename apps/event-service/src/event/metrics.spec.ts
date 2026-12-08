import { AdspId, adspId, User } from '@abgov/adsp-service-sdk';
import { AjvValidationService, createErrorHandler } from '@core-services/core-common';
import {
  AggregationTemporality,
  InMemoryMetricExporter,
  MeterProvider,
  PeriodicExportingMetricReader,
} from '@opentelemetry/sdk-metrics';
import * as express from 'express';
import * as request from 'supertest';
import { Logger } from 'winston';
import { createEventMetrics, EventMetrics } from './metrics';
import { NamespaceEntity } from './model';
import { EventServiceRoles } from './role';
import { createEventRouter } from './router';
import { DomainEventService } from './service';

describe('event metrics', () => {
  const tenantId = adspId`urn:ads:platform:tenant-service:v2:/tenants/64d4eef5abc788a358dece8c`;
  const otherTenantId = adspId`urn:ads:platform:tenant-service:v2:/tenants/other`;
  const loggerMock = { debug: jest.fn(), info: jest.fn(), warn: jest.fn(), error: jest.fn() } as unknown as Logger;
  const eventServiceMock = { send: jest.fn() };
  const validationService = new AjvValidationService(loggerMock);

  // Combined as in main.ts: tenant namespaces are converted with the tenant ID, core namespaces without one.
  const namespaces = {
    'case-events': new NamespaceEntity(
      validationService,
      {
        name: 'case-events',
        definitions: { 'case-opened': { name: 'case-opened', description: null, payloadSchema: {} } },
      },
      tenantId,
    ),
    'form-service': new NamespaceEntity(validationService, {
      name: 'form-service',
      definitions: {
        'form-submitted': {
          name: 'form-submitted',
          description: null,
          payloadSchema: { type: 'object', properties: { formId: { type: 'string' } }, required: ['formId'] },
        },
      },
    }),
  };

  const tenantSender = { id: 'sender', name: 'Sender', tenantId, isCore: false, roles: [EventServiceRoles.sender] };
  const coreSender = { id: 'form-service', name: 'Form service', isCore: true, roles: [EventServiceRoles.sender] };

  let provider: MeterProvider;
  let reader: PeriodicExportingMetricReader;
  let metrics: EventMetrics;

  beforeEach(() => {
    jest.clearAllMocks();
    eventServiceMock.send.mockResolvedValue(undefined);
    reader = new PeriodicExportingMetricReader({
      exporter: new InMemoryMetricExporter(AggregationTemporality.CUMULATIVE),
      exportIntervalMillis: 60000,
    });
    provider = new MeterProvider({ readers: [reader] });
    metrics = createEventMetrics(provider.getMeter('event-service'));
  });

  afterEach(async () => {
    await provider.shutdown();
  });

  async function dataPoints(name: string) {
    const { resourceMetrics } = await reader.collect();
    const metric = resourceMetrics.scopeMetrics
      .flatMap(({ metrics }) => metrics)
      .find(({ descriptor }) => descriptor.name === name);
    return (metric?.dataPoints ?? []).map(({ value, attributes }) => ({ value, attributes }));
  }

  // Mirrors the SDK tenant handler: core users act on the tenantId query parameter, other users on their token's tenant.
  function createApp(user: Partial<User>) {
    const app = express();
    app.use(express.json());
    app.use((req, _res, next) => {
      req.user = user as User;
      req.tenant = user.isCore ? undefined : ({ id: user.tenantId } as typeof req.tenant);
      req.isAuthenticated = (() => true) as typeof req.isAuthenticated;
      req.getConfiguration = jest.fn().mockResolvedValue(namespaces);
      next();
    });
    app.use(
      '/event/v1',
      createEventRouter({
        logger: loggerMock,
        eventService: eventServiceMock as unknown as DomainEventService,
        directory: { getServiceUrl: jest.fn(), getResourceUrl: jest.fn() },
        tokenProvider: { getAccessToken: jest.fn() },
        metrics,
      }),
    );
    app.use(createErrorHandler(loggerMock));
    return app;
  }

  const event = (namespace: string, name: string, payload: Record<string, unknown> = {}, tenantId?: AdspId) => ({
    namespace,
    name,
    timestamp: '2026-12-04T17:00:00.000Z',
    payload,
    ...(tenantId ? { tenantId: tenantId.toString() } : {}),
  });

  function send(user: Partial<User>, body: Record<string, unknown>) {
    return request(createApp(user)).post('/event/v1/events').send(body);
  }

  describe('adsp.event.events.issued', () => {
    it('counts a tenant-defined event as an application event of its type', async () => {
      await send(tenantSender, event('case-events', 'case-opened')).expect(200);

      expect(await dataPoints('adsp.event.events.issued')).toEqual([
        {
          value: 1,
          attributes: {
            adsp_tenant_id: '64d4eef5abc788a358dece8c',
            event_class: 'application',
            event_type: 'case-events:case-opened',
          },
        },
      ]);
    });

    it('counts a core-defined event sent by a platform service for a tenant as a core event', async () => {
      await send(coreSender, event('form-service', 'form-submitted', { formId: 'form-1' }, tenantId)).expect(200);

      expect(await dataPoints('adsp.event.events.issued')).toEqual([
        {
          value: 1,
          attributes: {
            adsp_tenant_id: '64d4eef5abc788a358dece8c',
            event_class: 'core',
            event_type: 'form-service:form-submitted',
          },
        },
      ]);
    });

    it.each([
      ['an unknown namespace', 'unknown-namespace', 'anything'],
      ['an undefined name in a configured namespace', 'case-events', 'not-defined'],
    ])('labels an event in %s as an ad hoc application event', async (_, namespace, name) => {
      await send(tenantSender, event(namespace, name)).expect(200);

      expect(await dataPoints('adsp.event.events.issued')).toEqual([
        { value: 1, attributes: expect.objectContaining({ event_class: 'application', event_type: '_adhoc' }) },
      ]);
    });

    it('counts each sent event exactly once, so application and core sum to the events sent', async () => {
      await send(tenantSender, event('case-events', 'case-opened')).expect(200);
      await send(tenantSender, event('case-events', 'case-opened')).expect(200);
      await send(tenantSender, event('ad-hoc', 'thing-happened')).expect(200);
      await send(coreSender, event('form-service', 'form-submitted', { formId: 'form-1' }, tenantId)).expect(200);

      const points = await dataPoints('adsp.event.events.issued');

      expect(points.reduce((total, { value }) => total + (value as number), 0)).toBe(
        eventServiceMock.send.mock.calls.length,
      );
      expect(points).toHaveLength(3);
      expect(await dataPoints('adsp.event.submissions.failed')).toEqual([]);
    });
  });

  describe('adsp.event.submissions.failed', () => {
    it('counts a failed send as send_error and not as issued', async () => {
      eventServiceMock.send.mockRejectedValueOnce(new Error('Channel closed.'));

      await send(tenantSender, event('case-events', 'case-opened')).expect(500);

      expect(await dataPoints('adsp.event.submissions.failed')).toEqual([
        { value: 1, attributes: { adsp_tenant_id: '64d4eef5abc788a358dece8c', reason: 'send_error' } },
      ]);
      expect(await dataPoints('adsp.event.events.issued')).toEqual([]);
    });

    it('counts a payload that fails its definition schema as validation', async () => {
      await send(coreSender, event('form-service', 'form-submitted', {}, tenantId)).expect(400);

      expect(await dataPoints('adsp.event.submissions.failed')).toEqual([
        { value: 1, attributes: { adsp_tenant_id: '64d4eef5abc788a358dece8c', reason: 'validation' } },
      ]);
      expect(eventServiceMock.send).not.toHaveBeenCalled();
      expect(await dataPoints('adsp.event.events.issued')).toEqual([]);
    });

    it('counts a request rejected by request validation as validation', async () => {
      const { payload: _payload, ...withoutPayload } = event('case-events', 'case-opened');

      await send(tenantSender, withoutPayload).expect(400);

      expect(await dataPoints('adsp.event.submissions.failed')).toEqual([
        { value: 1, attributes: { adsp_tenant_id: '64d4eef5abc788a358dece8c', reason: 'validation' } },
      ]);
    });

    it('counts a tenant user sending for another tenant as unauthorized against its own tenant', async () => {
      await send(tenantSender, event('case-events', 'case-opened', {}, otherTenantId)).expect(403);

      expect(await dataPoints('adsp.event.submissions.failed')).toEqual([
        { value: 1, attributes: { adsp_tenant_id: '64d4eef5abc788a358dece8c', reason: 'unauthorized' } },
      ]);
    });

    it('counts a tenant user without the sender role as unauthorized', async () => {
      await send({ ...tenantSender, roles: [] }, event('case-events', 'case-opened')).expect(403);

      expect(await dataPoints('adsp.event.submissions.failed')).toEqual([
        { value: 1, attributes: { adsp_tenant_id: '64d4eef5abc788a358dece8c', reason: 'unauthorized' } },
      ]);
    });

    it('does not count a failure without a resolvable tenant', async () => {
      await send(coreSender, event('form-service', 'form-submitted', { formId: 'form-1' })).expect(400);

      expect(await dataPoints('adsp.event.submissions.failed')).toEqual([]);
    });
  });

  it('allows operation with telemetry disabled', () => {
    const disabled = createEventMetrics(undefined);

    expect(() => {
      disabled.recordEventIssued(tenantId, undefined);
      disabled.recordSubmissionFailed(tenantId, 'send_error');
    }).not.toThrow();
  });
});
