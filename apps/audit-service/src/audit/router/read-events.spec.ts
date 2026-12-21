import { adspId, AuditCategories, AuditSeverities, UnauthorizedUserError, User } from '@abgov/adsp-service-sdk';
import { createErrorHandler } from '@core-services/core-common';
import * as express from 'express';
import * as request from 'supertest';
import { createLogger, transports } from 'winston';
import { CatalogService, RetentionService } from '../model';
import { AuditServiceRoles } from '../roles';
import { EventReader, StoredEvent } from '../types';
import { createAuditRouter } from './index';
import { assertCanReadEvents, serializeEvent } from './read-events';
import { decodeEventCursor, encodeEventCursor } from '../utils/event-cursor';

const logger = createLogger({ transports: [new transports.Console({ silent: true })] });
const tenantA = adspId`urn:ads:platform:tenant-service:v2:/tenants/case-team`;
const tenantB = adspId`urn:ads:platform:tenant-service:v2:/tenants/payment-team`;
const eventId = '0b9f6a8e-5d8c-4f6f-9a52-7c2d1f0e4b11';

const stored: StoredEvent = {
  id: eventId,
  event_id: '6a1d1f8e-5d8c-4f6f-9a52-7c2d1f0e4b22',
  tenant_id: tenantA.toString(),
  namespace: 'case-service',
  written_by: 'urn:ads:platform:case-service',
  occurred_at: new Date('2026-10-01T10:00:00Z'),
  received_at: new Date('2026-10-01T10:00:01Z'),
  action: 'case.update.succeeded',
  action_version: 1,
  category: 'administrative',
  status: 'success',
  severity: 'info',
  actor_id: 'user-1',
  actor_type: 'user',
  actor_name: 'Jane Doe',
  actor_email: 'jane@example.test',
  actor_roles: ['case-worker'],
  resource_type: 'case',
  resource_id: 'c-1',
  resource_name: null,
  scope_ids: ['s-1'],
  correlation_id: null,
  session_id: null,
  change_set_before: null,
  change_set_after: { a: 1 },
  metadata: {},
  retention_class: 'compliance',
  retention_until: new Date('2033-10-01T10:00:00Z'),
};

describe('serializeEvent', () => {
  it('omits tenant_id', () => {
    const result = serializeEvent(stored);
    expect(JSON.stringify(result)).not.toContain(tenantA.toString());
    expect(result).not.toHaveProperty('tenant_id');
  });

  it('keeps actor name and email by default', () => {
    expect(serializeEvent(stored).actor).toMatchObject({ name: 'Jane Doe', email: 'jane@example.test' });
  });

  it('can redact actor name and email', () => {
    const { actor } = serializeEvent(stored, { redactActor: true });
    expect(actor).toEqual({ id: 'user-1', type: 'user', roles: ['case-worker'] });
  });
});

describe('assertCanReadEvents', () => {
  const proxyUser: User = {
    id: 'proxy-client',
    name: 'Proxy client',
    email: '',
    isCore: false,
    roles: [],
    tenantId: tenantA,
    isProxyAuthorized: true,
    token: { azp: 'app', aud: 'audit-service', iss: 'tenant-issuer', bearer: 'test', email_verified: false },
  };
  const tenant = { id: tenantA, name: 'Tenant', realm: 'tenant' };

  it('permits a proxy-authorized caller of the request tenant without audit-reader', () => {
    const req = { user: proxyUser, tenant } as express.Request;

    expect(assertCanReadEvents(req)).toBe(tenantA.toString());
  });

  it('refuses a proxy-authorized caller of another tenant', () => {
    const req = {
      user: { ...proxyUser, tenantId: adspId`urn:ads:platform:tenant-service:v2:/tenants/other` },
      tenant,
    } as express.Request;

    expect(() => assertCanReadEvents(req)).toThrow(UnauthorizedUserError);
  });
});

describe('read events', () => {
  const reader: jest.Mocked<EventReader> = {
    find: jest.fn(),
    findAcross: jest.fn(),
    get: jest.fn(),
    findNamespaces: jest.fn(),
  };
  const user: User = {
    id: 'reader',
    name: 'Reader',
    email: 'reader@example.test',
    isCore: false,
    roles: [AuditServiceRoles.Reader],
    tenantId: tenantA,
    token: { azp: 'ui', aud: 'audit-service', iss: 'tenant-issuer', bearer: 'test', email_verified: true },
  };

  function createApp(caller: User | null = user, withReader = true) {
    const app = express();
    app.use((req, _res, next) => {
      req.user = caller;
      req.tenant = { id: caller?.tenantId, name: 'Tenant', realm: 'tenant' };
      req.isAuthenticated = (): this is Express.AuthenticatedRequest => !!caller;
      next();
    });
    app.use(
      '/audit/v1',
      createAuditRouter({
        catalogs: {} as CatalogService,
        retention: {} as RetentionService,
        logger,
        reader: withReader ? reader : undefined,
      }),
    );
    app.use(createErrorHandler(logger));
    return app;
  }

  beforeEach(() => {
    jest.resetAllMocks();
    reader.find.mockResolvedValue([stored]);
    reader.get.mockResolvedValue(stored);
  });

  it('lists namespace events for the caller tenant with the Results envelope', async () => {
    const res = await request(createApp()).get('/audit/v1/case-service/events?top=1');
    expect(res.status).toBe(200);
    expect(res.body.results).toHaveLength(1);
    expect(res.body.results[0]).not.toHaveProperty('tenant_id');
    expect(res.body.page.size).toBe(1);
    expect(decodeEventCursor(res.body.page.next)).toEqual({ occurredAt: stored.occurred_at, id: stored.id });
    expect(reader.find).toHaveBeenCalledWith(
      expect.objectContaining({ tenantId: tenantA.toString(), namespace: 'case-service' }),
      1,
      undefined,
    );
  });

  it('applies after cursor and omits next on a short page', async () => {
    const after = encodeEventCursor(stored);
    const res = await request(createApp()).get(`/audit/v1/case-service/events?top=5&after=${after}`);
    expect(res.status).toBe(200);
    expect(reader.find).toHaveBeenCalledWith(expect.anything(), 5, { occurredAt: stored.occurred_at, id: stored.id });
    expect(res.body.page.next).toBeUndefined();
  });

  it('passes combined filters through', async () => {
    const res = await request(createApp()).get(
      '/audit/v1/case-service/events?actor=user-1&resourceType=case&resourceId=c-1&action=case.update.succeeded&status=success&category=administrative&scope=s-1&occurredFrom=2026-10-01T00:00:00Z&occurredTo=2026-10-02T00:00:00Z',
    );
    expect(res.status).toBe(200);
    expect(reader.find).toHaveBeenCalledWith(
      {
        tenantId: tenantA.toString(),
        namespace: 'case-service',
        actor: 'user-1',
        resourceType: 'case',
        resourceId: 'c-1',
        action: 'case.update.succeeded',
        status: 'success',
        category: 'administrative',
        scope: 's-1',
        occurredFrom: new Date('2026-10-01T00:00:00Z'),
        occurredTo: new Date('2026-10-02T00:00:00Z'),
      },
      10,
      undefined,
    );
  });

  it('lists across namespaces without a namespace criterion', async () => {
    const res = await request(createApp()).get('/audit/v1/events');
    expect(res.status).toBe(200);
    expect(reader.find.mock.calls[0][0].namespace).toBeUndefined();
    expect(reader.find.mock.calls[0][0].tenantId).toBe(tenantA.toString());
  });

  it.each(Object.values(AuditCategories))('accepts SDK category %s as a history filter', async (category) => {
    const res = await request(createApp()).get(`/audit/v1/events?category=${category}`);

    expect(res.status).toBe(200);
    expect(reader.find).toHaveBeenCalledWith(expect.objectContaining({ category }), 10, undefined);
  });

  it.each(Object.values(AuditSeverities))('accepts SDK severity %s as a history filter', async (severity) => {
    const res = await request(createApp()).get(`/audit/v1/events?severity=${severity}`);

    expect(res.status).toBe(200);
    expect(reader.find).toHaveBeenCalledWith(expect.objectContaining({ severity }), 10, undefined);
  });

  it('accepts a correlationId longer than 128 characters', async () => {
    const correlationId = 'c'.repeat(200);
    const res = await request(createApp()).get(`/audit/v1/events?correlationId=${correlationId}`);

    expect(res.status).toBe(200);
    expect(reader.find).toHaveBeenCalledWith(expect.objectContaining({ correlationId }), 10, undefined);
  });

  it('filters by correlation and session', async () => {
    const res = await request(createApp()).get('/audit/v1/events?correlationId=trace-1&sessionId=session-1');

    expect(res.status).toBe(200);
    expect(reader.find).toHaveBeenCalledWith(
      expect.objectContaining({ correlationId: 'trace-1', sessionId: 'session-1' }),
      10,
      undefined,
    );
  });

  it('leaves out the actions named in excludeActions, splitting each at its first colon', async () => {
    const res = await request(createApp()).get(
      '/audit/v1/events?excludeActions=audit-service:events.list-all,unified-workspace-service:tenant-data.viewed,case-service:case:closed',
    );

    expect(res.status).toBe(200);
    expect(reader.find).toHaveBeenCalledWith(
      expect.objectContaining({
        excludeActions: [
          { namespace: 'audit-service', action: 'events.list-all' },
          { namespace: 'unified-workspace-service', action: 'tenant-data.viewed' },
          { namespace: 'case-service', action: 'case:closed' },
        ],
      }),
      10,
      undefined,
    );
  });

  it('leaves out the actions only when the actor named in excludeActionsBy made them', async () => {
    const res = await request(createApp()).get(
      '/audit/v1/events?excludeActions=audit-service:events.list-all&excludeActionsBy=6527fcc4-02fc-4b5d-99ef-6ba0fc1b35c1',
    );

    expect(res.status).toBe(200);
    expect(reader.find).toHaveBeenCalledWith(
      expect.objectContaining({
        excludeActions: [{ namespace: 'audit-service', action: 'events.list-all' }],
        excludeActionsBy: '6527fcc4-02fc-4b5d-99ef-6ba0fc1b35c1',
      }),
      10,
      undefined,
    );
  });

  it.each([
    'top=0',
    'severity=bogus',
    'severity[]=info',
    `sessionId=${'s'.repeat(129)}`,
    'correlationId[]=a',
    'sessionId=',
    'top=5001',
    'after=abc',
    'status=bogus',
    'category=bogus',
    'occurredFrom=yesterday',
    'occurredFrom=2026-10-02T00:00:00Z&occurredTo=2026-10-01T00:00:00Z',
    'status[]=success',
    'status=success&status=failure',
    'category[]=administrative',
    'top[]=5',
    'after[]=MjA=',
    'actor[]=user-1',
    'occurredFrom[]=2026-10-01T00:00:00Z',
    'occurredTo[]=2026-10-01T00:00:00Z',
    'occurredFrom=2026-W42',
    'occurredFrom=2026-274',
    'occurredFrom=2026-02-30',
    'occurredTo=2026-13-01T00:00:00Z',
    `after=${Buffer.from('9'.repeat(400)).toString('base64')}`,
    `after=${Buffer.from('-5').toString('base64')}`,
    `after=${Buffer.from('1.5e3').toString('base64')}`,
    'excludeActions=',
    'excludeActions=events.list',
    'excludeActions=auditservice',
    'excludeActions=audit-service:',
    'excludeActions=Audit_Service:events.list',
    'excludeActions=audit-service:events.list,,case-service:case.update',
    'excludeActions[]=audit-service:events.list',
    `excludeActions=${Array.from({ length: 21 }, (_, i) => `service-${i}:read`).join(',')}`,
    'excludeActionsBy=user-1',
    'excludeActions=audit-service:events.list&excludeActionsBy=',
    `excludeActions=audit-service:events.list&excludeActionsBy=${'u'.repeat(257)}`,
    'excludeActions=audit-service:events.list&excludeActionsBy[]=user-1',
  ])('rejects invalid query %s', async (qs) => {
    const res = await request(createApp()).get(`/audit/v1/events?${qs}`);
    expect(res.status).toBe(400);
    expect(reader.find).not.toHaveBeenCalled();
  });

  it('requires audit-reader', async () => {
    const res = await request(createApp({ ...user, roles: [] })).get('/audit/v1/case-service/events');
    expect(res.status).toBe(403);
    const one = await request(createApp({ ...user, roles: [] })).get(`/audit/v1/case-service/events/${eventId}`);
    expect(one.status).toBe(403);
    const all = await request(createApp({ ...user, roles: [] })).get('/audit/v1/events');
    expect(all.status).toBe(403);
  });

  it.each([
    '/audit/v1/events',
    '/audit/v1/case-service/events',
    `/audit/v1/case-service/events/${eventId}`,
    '/audit/v1/namespaces',
  ])('permits a proxy-authorized caller without audit-reader on %s', async (path) => {
    reader.findNamespaces.mockResolvedValue(['case-service']);

    const res = await request(createApp({ ...user, roles: [], isProxyAuthorized: true })).get(path);

    expect(res.status).toBe(200);
  });

  it.each(['/audit/v1/events', '/audit/v1/case-service/events', `/audit/v1/case-service/events/${eventId}`, '/audit/v1/namespaces'])(
    'responds 400 to a Core caller without a tenant on %s',
    async (path) => {
      const res = await request(createApp({ ...user, isCore: true, tenantId: undefined })).get(path);
      expect(res.status).toBe(400);
      expect(reader.find).not.toHaveBeenCalled();
    },
  );

  it('lists the namespaces that have events for the caller tenant', async () => {
    reader.findNamespaces.mockResolvedValue(['case-service', 'mcp-gateway-service']);

    const res = await request(createApp()).get('/audit/v1/namespaces');

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ results: ['case-service', 'mcp-gateway-service'] });
    expect(reader.findNamespaces).toHaveBeenCalledWith(tenantA.toString());
  });

  it('requires audit-reader to list namespaces', async () => {
    const res = await request(createApp({ ...user, roles: [] })).get('/audit/v1/namespaces');
    expect(res.status).toBe(403);
    expect(reader.findNamespaces).not.toHaveBeenCalled();
  });

  it('returns 503 when storage is not configured', async () => {
    const res = await request(createApp(user, false)).get('/audit/v1/events');
    expect(res.status).toBe(503);
  });

  it('returns a single event by id', async () => {
    const res = await request(createApp()).get(`/audit/v1/case-service/events/${eventId}`);
    expect(res.status).toBe(200);
    expect(res.body.id).toBe(eventId);
    expect(res.body).not.toHaveProperty('tenant_id');
    expect(reader.get).toHaveBeenCalledWith(tenantA.toString(), 'case-service', eventId);
  });

  it('returns 404 for a missing event or one from another tenant', async () => {
    reader.get.mockResolvedValueOnce(null);
    expect((await request(createApp()).get(`/audit/v1/case-service/events/${eventId}`)).status).toBe(404);
    reader.get.mockResolvedValueOnce({ ...stored, tenant_id: tenantB.toString() });
    expect((await request(createApp()).get(`/audit/v1/case-service/events/${eventId}`)).status).toBe(404);
  });

  it('rejects a non-uuid id', async () => {
    const res = await request(createApp()).get('/audit/v1/case-service/events/not-a-uuid');
    expect(res.status).toBe(400);
  });

  describe('reading across tenants', () => {
    const core: User = { ...user, isCore: true, tenantId: undefined, roles: [AuditServiceRoles.Reader] };
    const range = 'occurredFrom=2026-10-01T00:00:00Z&occurredTo=2026-10-02T00:00:00Z';
    const post = (caller: User, body: object, qs = range) =>
      request(createApp(caller)).post(`/audit/v1/events/tenants?${qs}`).send(body);
    const both = { tenantIds: [tenantA.toString(), tenantB.toString(), tenantA.toString()] };

    beforeEach(() =>
      reader.findAcross.mockResolvedValue([stored, { ...stored, id: 'e2', tenant_id: tenantB.toString() }]),
    );

    it('reads each named tenant once, with the list filters and a service filter, newest first', async () => {
      const res = await post(core, both, `${range}&severity=critical&namespace=case-service&top=25`);

      expect(res.status).toBe(200);
      expect(reader.findAcross).toHaveBeenCalledWith(
        [tenantA.toString(), tenantB.toString()],
        expect.objectContaining({
          severity: 'critical',
          namespace: 'case-service',
          occurredFrom: new Date('2026-10-01T00:00:00Z'),
        }),
        25,
        undefined,
      );
    });

    it('says which tenant each event belongs to', async () => {
      const res = await post(core, both);

      expect(res.body.results.map((e: { tenantId: string }) => e.tenantId)).toEqual([
        tenantA.toString(),
        tenantB.toString(),
      ]);
    });

    it('refuses a tenant caller, even with audit-reader', async () => {
      const res = await post(user, both);

      expect(res.status).toBe(403);
      expect(reader.findAcross).not.toHaveBeenCalled();
    });

    it.each([
      ['no tenants', { tenantIds: [] }, range],
      ['a tenant that is not a tenant URN', { tenantIds: ['case-team'] }, range],
      [
        '1001 tenants',
        { tenantIds: Array.from({ length: 1001 }, (_, i) => `urn:ads:platform:tenant-service:v2:/tenants/t${i}`) },
        range,
      ],
      ['no time range', both, 'top=5'],
      ['more than 31 days', both, 'occurredFrom=2026-09-01T00:00:00Z&occurredTo=2026-10-02T00:00:01Z'],
      ['a service that is not a namespace', both, `${range}&namespace=Case_Service`],
    ])('rejects %s', async (_case, body, qs) => {
      const res = await post(core, body, qs);

      expect(res.status).toBe(400);
      expect(reader.findAcross).not.toHaveBeenCalled();
    });
  });
});
