import type { User } from '@abgov/adsp-service-sdk';
import type { Logger } from 'winston';
import { MemoryAgentJobRepository } from './memory';
import { AgentQueueService, TemplateChangedError, type JobNotifier } from './service';
import type { TemplateStore } from './templates';
import type { JobTarget } from './types';

const logger = { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() } as unknown as Logger;
const tenantId = 'urn:ads:platform:tenant-service:v2:/tenants/test';
const pdfTarget: JobTarget = { type: 'pdf-template', id: 'invoice', name: 'Invoice' };
const formTarget: JobTarget = { type: 'form', id: 'income-support' };

function userOf(id: string, roles: string[] = []): User {
  return {
    id,
    name: `User ${id}`,
    email: `${id}@gov.ab.ca`,
    roles,
    tenantId: { toString: () => tenantId } as never,
    isCore: false,
    token: {} as never,
  };
}

const owner = userOf('owner');
const admin = userOf('admin', ['urn:ads:platform:tenant-service:tenant-admin']);
const someoneElse = userOf('someone-else');

describe('AgentQueueService', () => {
  let repository: MemoryAgentJobRepository;
  let live: Record<string, unknown>;
  let templates: jest.Mocked<TemplateStore>;
  let notifier: jest.Mocked<JobNotifier>;
  let service: AgentQueueService;

  const submit = (target: JobTarget = pdfTarget, user = owner) =>
    service.submit({
      tenant: { id: tenantId, name: 'test' },
      user,
      agentId: target.type === 'form' ? 'formGenerationAgent' : 'pdfGenerationAgent',
      threadId: `thread-${Math.random()}`,
      content: [{ type: 'text', text: 'Redesign the invoice header' }],
      context: { pdfDefinitionId: 'invoice' },
      timing: 'soon',
      check: { estimateTokens: 40_000, target, reason: 'Big.' },
    });

  beforeEach(async () => {
    repository = new MemoryAgentJobRepository();
    live = { template: '<h1>Invoice</h1>', header: 'Old header' };
    templates = {
      read: jest.fn(async (_tenant: string, _target: JobTarget, _context: Record<string, unknown>) => ({ ...live })),
      write: jest.fn(async (_tenant: string, _target: JobTarget, _context: Record<string, unknown>, fields: Record<string, unknown>) => {
        live = { ...live, ...fields };
      }),
    };
    notifier = { updated: jest.fn(), finished: jest.fn() };
    service = new AgentQueueService({
      repository,
      templates,
      notifier,
      logger,
      ledger: { limits: { per5Minutes: 100_000 }, recentTokens: async () => ({ last5Minutes: 0 }) },
    });
    await service.initialize();
  });

  describe('submit', () => {
    it('queues the request with a copy of the template to edit, and tells the owner', async () => {
      const view = await submit();

      const job = await repository.get(view.id);
      expect(job).toMatchObject({
        status: 'queued',
        title: 'Redesign the invoice header',
        draft: { base: live, current: live, changedFields: [] },
      });
      expect(view).toMatchObject({ agentName: 'PDF template AI', position: 1, estimatedStart: expect.any(String) });
      expect(notifier.updated).toHaveBeenCalledWith(expect.objectContaining({ id: view.id }), view);
    });

    it('emails the owner when it finishes only if they asked to be emailed', async () => {
      await service.setEmailOnFinish(owner, tenantId, true);

      const view = await submit();

      expect((await repository.get(view.id)).notifyEmail).toBe(true);
    });

    it('turns away a request beyond the number one person may have waiting', async () => {
      await service.saveSettings({ maxWaitingPerUser: 1 }, admin);
      await submit(formTarget);

      await expect(submit(formTarget)).rejects.toThrow('You already have 1 AI requests waiting');
    });

    it('places each waiting request after the tokens ahead of it', async () => {
      await submit(formTarget);
      const second = await submit(formTarget);

      expect(second.position).toBe(2);
      expect(Date.parse(second.estimatedStart)).toBeGreaterThan(Date.now());
    });
  });

  describe('apply', () => {
    async function reviewJob() {
      const view = await submit();
      const job = await repository.get(view.id);
      await repository.update(job.id, {
        status: 'review',
        draft: { ...job.draft, current: { ...live, header: 'New header' }, changedFields: ['header'] },
      });
      return repository.get(job.id);
    }

    it('writes the draft to the live template and marks the request applied, by whom', async () => {
      const job = await reviewJob();

      const view = await service.operate(job, admin, 'apply');

      expect(live.header).toBe('New header');
      expect(view).toMatchObject({
        status: 'done',
        result: { resolution: 'applied', resolvedBy: { id: 'admin', name: admin.name } },
      });
    });

    it('refuses with a conflict when the live template changed since queued, unless forced', async () => {
      const job = await reviewJob();
      live = { ...live, template: '<h1>Edited by someone</h1>' };

      await expect(service.operate(job, owner, 'apply')).rejects.toBeInstanceOf(TemplateChangedError);
      expect(templates.write).not.toHaveBeenCalled();

      await service.operate(await repository.get(job.id), owner, 'apply', true);
      expect(live).toMatchObject({ header: 'New header', template: '<h1>Invoice</h1>' });
    });

    it('discards the draft without touching the live template', async () => {
      const job = await reviewJob();

      const view = await service.operate(job, owner, 'discard');

      expect(view.result.resolution).toBe('discarded');
      expect(templates.write).not.toHaveBeenCalled();
    });
  });

  describe('cancel', () => {
    it('cancels a waiting request at once', async () => {
      const view = await submit();

      const cancelled = await service.operate(await repository.get(view.id), owner, 'cancel');

      expect(cancelled.status).toBe('cancelled');
    });

    it('asks the worker to stop a running request', async () => {
      const view = await submit();
      await repository.claimNext({ owner: 'worker', leaseMs: 60_000, includeTonight: false, maxRunning: 1 });

      await service.operate(await repository.get(view.id), owner, 'cancel');

      expect(await repository.get(view.id)).toMatchObject({ status: 'running', cancelRequested: true });
    });
  });

  it("finds the request a chat still needs until it's applied or discarded", async () => {
    const view = await submit();
    const { threadId } = await repository.get(view.id);

    await repository.update(view.id, { status: 'review' });
    expect(await service.findOpenInThread(owner, tenantId, threadId)).toMatchObject({ id: view.id });

    await repository.update(view.id, { status: 'done' });
    expect(await service.findOpenInThread(owner, tenantId, threadId)).toBeUndefined();
  });

  it('retries a failed request on the latest template, at the back of the line', async () => {
    const view = await submit();
    await repository.update(view.id, { status: 'failed', error: 'Someone changed the template.', attempts: 3 });
    live = { ...live, header: 'Changed meanwhile' };

    const retried = await service.operate(await repository.get(view.id), owner, 'retry');

    expect(retried).toMatchObject({ status: 'queued', error: undefined });
    expect(await repository.get(view.id)).toMatchObject({ attempts: 0, draft: { base: { header: 'Changed meanwhile' } } });
  });

  describe('access', () => {
    it("lets a tenant administrator see someone else's request, but not another user", async () => {
      const view = await submit();

      await expect(service.getForUser(view.id, admin, tenantId)).resolves.toMatchObject({ id: view.id });
      await expect(service.getForUser(view.id, someoneElse, tenantId)).rejects.toThrow('not permitted');
    });

    it('hides a request from another tenant', async () => {
      const view = await submit();

      await expect(service.getForUser(view.id, owner, 'urn:ads:platform:tenant-service:v2:/tenants/other')).rejects.toThrow(
        'could not be found',
      );
    });

    it("lists the tenant's requests only for a tenant administrator", async () => {
      await submit(pdfTarget, owner);

      await expect(service.list(admin, tenantId, { scope: 'tenant' })).resolves.toMatchObject({
        results: [expect.objectContaining({ user: { id: 'owner', name: 'User owner' } })],
      });
      await expect(service.list(someoneElse, tenantId, { scope: 'tenant' })).rejects.toThrow('not permitted');
    });
  });

  it('rejects settings that would stop the queue working', async () => {
    await expect(service.saveSettings({ backgroundShare: { day: 2 } }, admin)).rejects.toThrow('backgroundShare.day');
    await expect(service.saveSettings({ quietHours: { start: '7pm' } }, admin)).rejects.toThrow('quietHours.start');
  });
});
