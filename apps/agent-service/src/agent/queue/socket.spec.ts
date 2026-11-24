import { AdspId, type Tenant, type User } from '@abgov/adsp-service-sdk';
import type { Logger } from 'winston';
import type { AgentQueue } from './index';
import { MemoryAgentJobRepository } from './memory';
import { AgentQueueService } from './service';
import type { AttachmentSize } from './sizeCheck';
import { routeMessage, type QueueMessage } from './socket';

const logger = { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() } as unknown as Logger;
const tenant = { id: AdspId.parse('urn:ads:platform:tenant-service:v2:/tenants/test'), name: 'test' } as Tenant;
const user = {
  id: 'user-1',
  name: 'Tester',
  roles: [],
  tenantId: tenant.id,
  isCore: false,
  token: {},
} as unknown as User;
const bigDocument: AttachmentSize = { filename: 'Income-Support.docx', characters: 40_000, pages: 14, images: 0 };

describe('routeMessage', () => {
  let repository: MemoryAgentJobRepository;
  let queue: AgentQueue;
  let attachment: AttachmentSize | null;
  let live: Record<string, unknown>;

  const message = (overrides: Partial<QueueMessage> = {}): QueueMessage => ({
    tenant,
    user,
    agent: 'formGenerationAgent',
    threadId: 'thread-1',
    content: [
      { type: 'text', text: 'Build this form' },
      { type: 'file', data: 'urn:ads:platform:file-service:v1:/files/abc' },
    ],
    context: { formDefinitionId: 'income-support' },
    turnEstimate: 6000,
    ...overrides,
  });

  beforeEach(async () => {
    repository = new MemoryAgentJobRepository();
    attachment = bigDocument;
    live = { header: 'Old header' };
    const service = new AgentQueueService({
      repository,
      templates: { read: async () => ({ ...live }), write: jest.fn() },
      notifier: { updated: jest.fn(), finished: jest.fn() },
      ledger: { limits: { per5Minutes: 100_000 }, recentTokens: async () => ({ last5Minutes: 0 }) },
      logger,
    });
    await service.initialize();
    queue = { service, createAttachmentReader: () => async () => attachment } as unknown as AgentQueue;
  });

  it('queues a big request and answers with the queued job', async () => {
    const routing = await routeMessage(queue, message());

    expect(routing).toMatchObject({ queued: true, job: { status: 'queued' }, reason: expect.stringContaining('14 pages') });
    expect(await repository.line()).toHaveLength(1);
  });

  it('runs a small request live', async () => {
    attachment = null;

    const routing = await routeMessage(queue, message());

    expect(routing).toMatchObject({ queued: false, context: { formDefinitionId: 'income-support' } });
  });

  it('queues a small request the user asked to queue, for tonight', async () => {
    attachment = null;

    const routing = await routeMessage(queue, message({ queue: 'tonight' }));

    expect(routing).toMatchObject({ queued: true, job: { timing: 'tonight' } });
  });

  it('runs everything live without a queue', async () => {
    expect(await routeMessage(undefined, message())).toMatchObject({ queued: false });
  });

  it('keeps a chat whose request is waiting from taking another message', async () => {
    await routeMessage(queue, message());

    await expect(routeMessage(queue, message({ content: [{ type: 'text', text: 'And another' }] }))).rejects.toThrow(
      'waiting in the queue',
    );
  });

  describe('a follow-up about a request in review', () => {
    async function reviewJob() {
      const routing = await routeMessage(
        queue,
        message({ agent: 'pdfGenerationAgent', context: { pdfDefinitionId: 'invoice' }, queue: 'soon' }),
      );
      const id = (routing as { job: { id: string } }).job.id;
      await repository.update(id, {
        status: 'review',
        draft: { base: live, current: { header: 'Draft header' }, changedFields: ['header'] },
      });
      return id;
    }

    it("edits the request's draft and saves it after the reply", async () => {
      const jobId = await reviewJob();

      const routing = await routeMessage(
        queue,
        message({ agent: 'pdfGenerationAgent', context: { jobId }, jobId, content: [{ type: 'text', text: 'Smaller' }] }),
      );
      if (routing.queued === true) {
        throw new Error('Expected a live turn.');
      }
      expect(routing.context).toEqual({ pdfDefinitionId: 'invoice' });
      expect(routing.turn.job.draft.read()).toEqual({ header: 'Draft header' });

      routing.turn.job.draft.write({ header: 'Smaller header' });
      await routing.afterReply();

      expect((await repository.get(jobId)).draft).toEqual({
        base: { header: 'Old header' },
        current: { header: 'Smaller header' },
        changedFields: ['header'],
      });
    });

    it('refuses a follow-up once the request is no longer in review', async () => {
      const jobId = await reviewJob();
      await repository.update(jobId, { status: 'done' });

      await expect(
        routeMessage(queue, message({ agent: 'pdfGenerationAgent', jobId, content: [{ type: 'text', text: 'Hi' }] })),
      ).rejects.toThrow('no longer waiting for review');
    });
  });

  it('uses the size limits the platform team saved', async () => {
    await queue.service.saveSettings({ autoQueuePages: 20, autoQueueCharacters: 100_000 }, user);

    expect(await routeMessage(queue, message())).toMatchObject({ queued: false });
  });
});
