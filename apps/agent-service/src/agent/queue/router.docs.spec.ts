import { AdspId, adspId, TenantService, User } from '@abgov/adsp-service-sdk';
import { assertAuthenticatedHandler, createErrorHandler } from '@core-services/core-common';
import { createDocumentedResponseRecorder } from '@core-services/core-common/testing';
import * as express from 'express';
import { Express } from 'express';
import { join } from 'path';
import * as request from 'supertest';
import { Logger } from 'winston';
import { AgentBroker } from '../model';
import { createAgentRouter } from '../router';
import { MemoryUsageLedger } from '../usage/ledger';
import type { AgentQueue } from './index';
import { MemoryAgentJobRepository } from './memory';
import { AgentQueueService } from './service';
import type { JobTarget } from './types';

// Verifies the responses documented in queue.swagger.yml by sending requests through the agent router as mounted in
// main.ts, with a real queue service over the in-memory store.
describe('queue router documented behaviour', () => {
  const tenantId = adspId`urn:ads:platform:tenant-service:v2:/tenants/test`;
  const documented = createDocumentedResponseRecorder(join(__dirname, 'queue.swagger.yml'));
  const loggerMock = { debug: jest.fn(), info: jest.fn(), warn: jest.fn(), error: jest.fn() } as unknown as Logger;
  const tenantServiceMock = { getTenant: jest.fn() };
  const memoryMock = { getThreadById: jest.fn(), recall: jest.fn() };

  const pdfAgent = { id: 'pdfGenerationAgent', name: 'PDF agent', generate: jest.fn(), getMemory: async () => memoryMock };
  const brokers: Record<string, AgentBroker> = {
    pdfGenerationAgent: new AgentBroker(loggerMock, tenantId, [], pdfAgent as never, {}, undefined, undefined, 'pdfGenerationAgent'),
  };
  const configurationMock = { getAgent: jest.fn(async (agentId: string) => brokers[agentId]) };

  const user = (id: string, roles: string[] = [], overrides: Partial<User> = {}) =>
    ({ id, name: `User ${id}`, tenantId, isCore: false, roles, token: {}, ...overrides }) as User;
  const owner = user('7d2b6c3e-1f4a-4b8e-9c0d-2a5e6f7b8c9d');
  const otherUser = user('someone-else');
  const tenantAdmin = user('admin', ['urn:ads:platform:tenant-service:tenant-admin']);
  const coreUser = user('core', [], { isCore: true, tenantId: undefined });
  const pdfTarget: JobTarget = { type: 'pdf-template', id: 'invoice', name: 'Invoice' };

  let live: Record<string, unknown>;
  let repository: MemoryAgentJobRepository;
  let service: AgentQueueService;

  function createApp(currentUser: User | null): Express {
    const queue = { service, createAttachmentReader: () => async () => null } as unknown as AgentQueue;
    const app = express();
    app.use(documented.middleware);
    app.use(express.json());
    app.use((req, _res, next) => {
      req.user = currentUser;
      req.isAuthenticated = (() => !!currentUser) as typeof req.isAuthenticated;
      req.getServiceConfiguration = jest.fn().mockResolvedValue(configurationMock);
      next();
    });
    app.use('/agent', async (req, _res, next) => {
      try {
        const { tenantId: tenantIdValue } = req.query;
        const id = req.user?.isCore && tenantIdValue ? AdspId.parse(tenantIdValue as string) : (req.user?.tenantId ?? tenantId);
        req.tenant = await tenantServiceMock.getTenant(id);
        next();
      } catch (err) {
        next(err);
      }
    });
    app.use(
      '/agent/v1',
      assertAuthenticatedHandler,
      createAgentRouter([], {
        logger: loggerMock,
        tenantService: tenantServiceMock as unknown as TenantService,
        usageLedger: new MemoryUsageLedger({ per5Minutes: 100000 }),
        queue,
      }),
    );
    app.use(createErrorHandler(loggerMock));
    return app;
  }

  const submit = (by = owner) =>
    service.submit({
      tenant: { id: tenantId.toString(), name: 'test' },
      user: by,
      agentId: 'pdfGenerationAgent',
      threadId: 'thread-1',
      content: [{ type: 'text', text: 'Redesign the invoice header' }],
      context: { pdfDefinitionId: 'invoice' },
      timing: 'soon',
      check: { estimateTokens: 40_000, target: pdfTarget },
    });

  beforeEach(async () => {
    jest.clearAllMocks();
    live = { header: 'Old header' };
    tenantServiceMock.getTenant.mockResolvedValue({ id: tenantId, name: 'autotest', realm: 'test-realm' });
    repository = new MemoryAgentJobRepository();
    service = new AgentQueueService({
      repository,
      templates: {
        read: async () => ({ ...live }),
        write: async (_tenant, _target, _context, fields) => {
          live = { ...live, ...fields };
        },
      },
      notifier: { updated: jest.fn(), finished: jest.fn() },
      ledger: new MemoryUsageLedger({ per5Minutes: 100000 }),
      logger: loggerMock,
    });
    await service.initialize();
  });

  afterEach(async () => {
    await documented.assertDocumented();
  });

  describe('POST /agent/v1/agents/:agentId/size', () => {
    const body = { content: [{ type: 'text', text: 'Make the title bold' }], context: { pdfDefinitionId: 'invoice' } };

    it('responds with the size of the request', async () => {
      const res = await request(createApp(owner)).post('/agent/v1/agents/pdfGenerationAgent/size').send(body);
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ size: 'small', queueable: true });
    });

    it('responds 400 when content is not a list of parts', async () => {
      const res = await request(createApp(owner)).post('/agent/v1/agents/pdfGenerationAgent/size').send({ content: 'hi' });
      expect(res.status).toBe(400);
    });

    it('responds 404 for an agent that is not configured', async () => {
      const res = await request(createApp(owner)).post('/agent/v1/agents/unknown/size').send(body);
      expect(res.status).toBe(404);
    });

    it('responds 401 when there is no authenticated user', async () => {
      const res = await request(createApp(null)).post('/agent/v1/agents/pdfGenerationAgent/size').send(body);
      expect(res.status).toBe(401);
    });
  });

  describe('GET /agent/v1/jobs', () => {
    it("lists the user's requests", async () => {
      await submit();
      const res = await request(createApp(owner)).get('/agent/v1/jobs').query({ status: 'queued,running' });
      expect(res.status).toBe(200);
      expect(res.body.results).toEqual([expect.objectContaining({ status: 'queued', position: 1 })]);
    });

    it("lists the tenant's requests for a tenant admin", async () => {
      await submit();
      const res = await request(createApp(tenantAdmin)).get('/agent/v1/jobs').query({ scope: 'tenant' });
      expect(res.status).toBe(200);
      expect(res.body.results).toHaveLength(1);
    });

    it('responds 400 for an unknown status', async () => {
      const res = await request(createApp(owner)).get('/agent/v1/jobs').query({ status: 'waiting' });
      expect(res.status).toBe(400);
    });

    it("responds 403 to a user who is not a tenant admin asking for the tenant's requests", async () => {
      const res = await request(createApp(owner)).get('/agent/v1/jobs').query({ scope: 'tenant' });
      expect(res.status).toBe(403);
    });

    it('responds 401 when there is no authenticated user', async () => {
      const res = await request(createApp(null)).get('/agent/v1/jobs');
      expect(res.status).toBe(401);
    });
  });

  describe('GET /agent/v1/jobs/summary', () => {
    it("responds with the user's counts", async () => {
      await submit();
      const res = await request(createApp(owner)).get('/agent/v1/jobs/summary');
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ enabled: true, counts: { queued: 1 }, emailOnFinish: false });
    });

    it('responds 400 when a core user sends a tenantId that is not an ADSP ID', async () => {
      const res = await request(createApp(coreUser)).get('/agent/v1/jobs/summary').query({ tenantId: 'my-tenant' });
      expect(res.status).toBe(400);
    });

    it('responds 401 when there is no authenticated user', async () => {
      const res = await request(createApp(null)).get('/agent/v1/jobs/summary');
      expect(res.status).toBe(401);
    });
  });

  describe('PUT /agent/v1/jobs/preferences', () => {
    it('saves the preference', async () => {
      const res = await request(createApp(owner)).put('/agent/v1/jobs/preferences').send({ emailOnFinish: true });
      expect(res.status).toBe(200);
      expect(res.body).toEqual({ emailOnFinish: true });
    });

    it('responds 400 when emailOnFinish is not true or false', async () => {
      const res = await request(createApp(owner)).put('/agent/v1/jobs/preferences').send({ emailOnFinish: 'yes' });
      expect(res.status).toBe(400);
    });

    it('responds 401 when there is no authenticated user', async () => {
      const res = await request(createApp(null)).put('/agent/v1/jobs/preferences').send({ emailOnFinish: true });
      expect(res.status).toBe(401);
    });
  });

  describe('GET /agent/v1/jobs/:jobId', () => {
    it('responds with the request and its draft to its owner', async () => {
      const job = await submit();
      const res = await request(createApp(owner)).get(`/agent/v1/jobs/${job.id}`);
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ id: job.id, draft: { base: { header: 'Old header' } } });
    });

    it('responds 403 to another user', async () => {
      const job = await submit();
      const res = await request(createApp(otherUser)).get(`/agent/v1/jobs/${job.id}`);
      expect(res.status).toBe(403);
    });

    it('responds 404 for a request that does not exist', async () => {
      const res = await request(createApp(owner)).get('/agent/v1/jobs/3b241101-e2bb-4255-8caf-4136c566a962');
      expect(res.status).toBe(404);
    });

    it('responds 401 when there is no authenticated user', async () => {
      const res = await request(createApp(null)).get('/agent/v1/jobs/3b241101-e2bb-4255-8caf-4136c566a962');
      expect(res.status).toBe(401);
    });
  });

  describe('POST /agent/v1/jobs/:jobId', () => {
    async function reviewJob() {
      const job = await submit();
      await repository.update(job.id, {
        status: 'review',
        draft: { base: { ...live }, current: { header: 'New header' }, changedFields: ['header'] },
      });
      return job;
    }

    it('cancels a waiting request', async () => {
      const job = await submit();
      const res = await request(createApp(owner)).post(`/agent/v1/jobs/${job.id}`).send({ operation: 'cancel' });
      expect(res.status).toBe(200);
      expect(res.body.status).toBe('cancelled');
    });

    it('applies a reviewed draft', async () => {
      const job = await reviewJob();
      const res = await request(createApp(owner)).post(`/agent/v1/jobs/${job.id}`).send({ operation: 'apply' });
      expect(res.status).toBe(200);
      expect(live.header).toBe('New header');
    });

    it('responds 409 when the template changed since the request was queued', async () => {
      const job = await reviewJob();
      live = { header: 'Edited meanwhile' };
      const res = await request(createApp(owner)).post(`/agent/v1/jobs/${job.id}`).send({ operation: 'apply' });
      expect(res.status).toBe(409);
    });

    it('responds 400 for an operation that does not fit the status', async () => {
      const job = await submit();
      const res = await request(createApp(owner)).post(`/agent/v1/jobs/${job.id}`).send({ operation: 'apply' });
      expect(res.status).toBe(400);
    });

    it('responds 400 for an unknown operation', async () => {
      const job = await submit();
      const res = await request(createApp(owner)).post(`/agent/v1/jobs/${job.id}`).send({ operation: 'pause' });
      expect(res.status).toBe(400);
    });

    it('responds 403 to another user', async () => {
      const job = await submit();
      const res = await request(createApp(otherUser)).post(`/agent/v1/jobs/${job.id}`).send({ operation: 'cancel' });
      expect(res.status).toBe(403);
    });

    it('responds 404 for a request that does not exist', async () => {
      const res = await request(createApp(owner))
        .post('/agent/v1/jobs/3b241101-e2bb-4255-8caf-4136c566a962')
        .send({ operation: 'cancel' });
      expect(res.status).toBe(404);
    });

    it('responds 401 when there is no authenticated user', async () => {
      const res = await request(createApp(null))
        .post('/agent/v1/jobs/3b241101-e2bb-4255-8caf-4136c566a962')
        .send({ operation: 'cancel' });
      expect(res.status).toBe(401);
    });
  });

  describe('GET /agent/v1/jobs/:jobId/messages', () => {
    it("responds with the request's conversation, to a tenant admin too", async () => {
      const job = await submit();
      memoryMock.getThreadById.mockResolvedValue({
        id: 'thread-1',
        resourceId: owner.id,
        metadata: { tenantId: tenantId.toString() },
      });
      memoryMock.recall.mockResolvedValue({
        messages: [
          { id: 'm1', role: 'user', createdAt: new Date(), content: { format: 2, parts: [{ type: 'text', text: 'Hi' }] } },
        ],
      });
      const res = await request(createApp(tenantAdmin)).get(`/agent/v1/jobs/${job.id}/messages`);
      expect(res.status).toBe(200);
      expect(res.body.messages).toEqual([expect.objectContaining({ text: 'Hi' })]);
    });

    it('responds 403 to another user', async () => {
      const job = await submit();
      const res = await request(createApp(otherUser)).get(`/agent/v1/jobs/${job.id}/messages`);
      expect(res.status).toBe(403);
    });

    it('responds 404 for a request that does not exist', async () => {
      const res = await request(createApp(owner)).get('/agent/v1/jobs/3b241101-e2bb-4255-8caf-4136c566a962/messages');
      expect(res.status).toBe(404);
    });

    it('responds 401 when there is no authenticated user', async () => {
      const res = await request(createApp(null)).get('/agent/v1/jobs/3b241101-e2bb-4255-8caf-4136c566a962/messages');
      expect(res.status).toBe(401);
    });
  });

  describe('GET /agent/v1/queue', () => {
    it('responds with the queue of every tenant to the platform team', async () => {
      await submit();
      const res = await request(createApp(tenantAdmin)).get('/agent/v1/queue');
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ usage: { per5Minutes: 100000 }, line: [expect.objectContaining({ position: 1 })] });
    });

    it('responds 403 to a user who is not on the platform team', async () => {
      const res = await request(createApp(owner)).get('/agent/v1/queue');
      expect(res.status).toBe(403);
    });

    it('responds 401 when there is no authenticated user', async () => {
      const res = await request(createApp(null)).get('/agent/v1/queue');
      expect(res.status).toBe(401);
    });
  });

  describe('PUT /agent/v1/queue/settings', () => {
    it('saves the settings', async () => {
      const res = await request(createApp(tenantAdmin))
        .put('/agent/v1/queue/settings')
        .send({ paused: true, quietHours: { start: '20:00' } });
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ paused: true, quietHours: { start: '20:00', end: '07:00' } });
    });

    it('responds 400 for a value that would stop the queue working', async () => {
      const res = await request(createApp(tenantAdmin)).put('/agent/v1/queue/settings').send({ retentionDays: 0 });
      expect(res.status).toBe(400);
    });

    it('responds 403 to a user who is not on the platform team', async () => {
      const res = await request(createApp(owner)).put('/agent/v1/queue/settings').send({ paused: true });
      expect(res.status).toBe(403);
    });

    it('responds 401 when there is no authenticated user', async () => {
      const res = await request(createApp(null)).put('/agent/v1/queue/settings').send({ paused: true });
      expect(res.status).toBe(401);
    });
  });

  describe('POST /agent/v1/queue/jobs/:jobId', () => {
    it('moves a waiting request up the line', async () => {
      const first = await submit();
      const second = await submit(otherUser);
      const res = await request(createApp(tenantAdmin))
        .post(`/agent/v1/queue/jobs/${second.id}`)
        .send({ operation: 'move-up' });
      expect(res.status).toBe(200);
      expect(res.body.line.map(({ id }) => id)).toEqual([second.id, first.id]);
    });

    it('responds 400 for an unknown operation, or a move that cannot happen', async () => {
      const job = await submit();
      const unknown = await request(createApp(tenantAdmin)).post(`/agent/v1/queue/jobs/${job.id}`).send({ operation: 'top' });
      const first = await request(createApp(tenantAdmin))
        .post(`/agent/v1/queue/jobs/${job.id}`)
        .send({ operation: 'move-up' });
      expect(unknown.status).toBe(400);
      expect(first.status).toBe(400);
    });

    it('responds 403 to a user who is not on the platform team', async () => {
      const job = await submit();
      const res = await request(createApp(owner)).post(`/agent/v1/queue/jobs/${job.id}`).send({ operation: 'cancel' });
      expect(res.status).toBe(403);
    });

    it('responds 404 when cancelling a request that does not exist', async () => {
      const res = await request(createApp(tenantAdmin))
        .post('/agent/v1/queue/jobs/3b241101-e2bb-4255-8caf-4136c566a962')
        .send({ operation: 'cancel' });
      expect(res.status).toBe(404);
    });

    it('responds 401 when there is no authenticated user', async () => {
      const res = await request(createApp(null))
        .post('/agent/v1/queue/jobs/3b241101-e2bb-4255-8caf-4136c566a962')
        .send({ operation: 'cancel' });
      expect(res.status).toBe(401);
    });
  });
});
