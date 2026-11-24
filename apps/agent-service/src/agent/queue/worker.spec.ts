import type { Logger } from 'winston';
import { MemoryAgentJobRepository } from './memory';
import type { JobOutcome, JobRun } from './runner';
import { defaultQueueSettings } from './settings';
import type { AgentJob, NewAgentJob, QueueSettings } from './types';
import { AgentJobWorker } from './worker';

const logger = { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() } as unknown as Logger;
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
/** A run that only ends when it is stopped, as an agent reply does. */
const runUntilStopped = ({ signal }: JobRun) =>
  new Promise<JobOutcome>((resolve) => {
    const stopped = () => resolve({ status: 'stopped', tokensUsed: 500 });
    if (signal.aborted) {
      stopped();
    } else {
      signal.addEventListener('abort', stopped);
    }
  });

function newJob(overrides: Partial<NewAgentJob> = {}): NewAgentJob {
  return {
    id: `job-${Math.random().toString(36).slice(2)}`,
    tenantId: 'urn:ads:platform:tenant-service:v2:/tenants/test',
    user: { id: 'user-1', name: 'Tester', roles: [] },
    agentId: 'pdfGenerationAgent',
    threadId: 'thread-1',
    title: 'Redesign the header',
    target: { type: 'pdf-template', id: 'invoice' },
    content: [{ type: 'text', text: 'Redesign the header' }],
    context: {},
    timing: 'soon',
    estimateTokens: 30000,
    maxAttempts: 3,
    notifyEmail: false,
    expiresAt: new Date(Date.now() + 86_400_000),
    ...overrides,
  };
}

interface Setup {
  run?: (run: JobRun) => Promise<JobOutcome>;
  settings?: Partial<QueueSettings>;
  quiet?: boolean;
  room?: boolean;
  leaseMs?: number;
  heartbeatMs?: number;
}

function createWorker(repository: MemoryAgentJobRepository, setup: Setup = {}) {
  const settings = { ...defaultQueueSettings(), ...setup.settings };
  const service = {
    getSettings: () => settings,
    refreshSettings: jest.fn(async () => settings),
    isQuietNow: () => setup.quiet ?? false,
    publish: jest.fn(async (job: AgentJob) => ({ id: job.id, status: job.status }) as never),
    prune: jest.fn(async () => 0),
  };
  const runner = {
    run: jest.fn(setup.run ?? (async () => ({ status: 'done', result: { text: 'Done.' }, tokensUsed: 1200 }) as JobOutcome)),
  };
  const worker = new AgentJobWorker({
    repository,
    runner,
    service,
    pacer: { hasRoom: async () => setup.room ?? true },
    logger,
    pollMs: 10_000,
    leaseMs: setup.leaseMs ?? 60_000,
    heartbeatMs: setup.heartbeatMs ?? 60_000,
    maxRunning: 1,
  });
  return { worker, service, runner };
}

/** Starts the next job and waits until its outcome is recorded. */
async function runNext(worker: AgentJobWorker, repository: MemoryAgentJobRepository): Promise<AgentJob> {
  const started = await worker.tick();
  expect(started).toBeDefined();
  await waitUntil(async () => (await repository.get(started.id)).status !== 'running');
  return repository.get(started.id);
}

async function waitUntil(condition: () => Promise<boolean>, timeoutMs = 2000): Promise<void> {
  const until = Date.now() + timeoutMs;
  while (!(await condition())) {
    if (Date.now() > until) {
      throw new Error('Timed out waiting for the condition.');
    }
    await sleep(10);
  }
}

describe('AgentJobWorker', () => {
  let repository: MemoryAgentJobRepository;

  beforeEach(() => {
    repository = new MemoryAgentJobRepository();
  });

  it('runs the next job and records its outcome', async () => {
    const job = await repository.create(newJob());
    const { worker, service } = createWorker(repository, {
      run: async () => ({
        status: 'review',
        result: { text: 'Redesigned.' },
        draft: { base: {}, current: { header: '<h1>New</h1>' }, changedFields: ['header'] },
        tokensUsed: 4000,
      }),
    });

    const finished = await runNext(worker, repository);

    expect(finished).toMatchObject({
      id: job.id,
      status: 'review',
      tokensUsed: 4000,
      leaseOwner: undefined,
      draft: { changedFields: ['header'] },
    });
    expect(service.publish).toHaveBeenLastCalledWith(expect.objectContaining({ status: 'review' }));
  });

  it('runs a job again after the worker running it crashed', async () => {
    const job = await repository.create(newJob());
    // A worker that took the job and died: it never renews the lease or records an outcome.
    await repository.claimNext({ owner: 'crashed-pod', leaseMs: 20, includeTonight: false, maxRunning: 1 });
    await sleep(50);
    const { worker, runner } = createWorker(repository);

    const finished = await runNext(worker, repository);

    expect(finished).toMatchObject({ id: job.id, status: 'done', attempts: 2 });
    expect(runner.run).toHaveBeenCalledWith(expect.objectContaining({ job: expect.objectContaining({ id: job.id }) }));
  });

  it('puts a running job back in line on shutdown without using up a try', async () => {
    const job = await repository.create(newJob());
    const { worker } = createWorker(repository, { run: runUntilStopped });
    await worker.tick();

    await worker.stop();

    expect(await repository.get(job.id)).toMatchObject({
      status: 'queued',
      attempts: 0,
      leaseOwner: undefined,
      tokensUsed: 500,
    });
  });

  it('stops a running job the user cancelled at its next heartbeat', async () => {
    const job = await repository.create(newJob());
    const { worker } = createWorker(repository, { heartbeatMs: 20, run: runUntilStopped });
    await worker.tick();
    await repository.update(job.id, { cancelRequested: true });

    await waitUntil(async () => (await repository.get(job.id)).status === 'cancelled');
    expect((await repository.get(job.id)).finishedAt).toBeDefined();
  });

  it('leaves a job alone once another worker has taken it over', async () => {
    const job = await repository.create(newJob());
    let release: (outcome: JobOutcome) => void;
    const { worker } = createWorker(repository, {
      leaseMs: 20,
      run: () => new Promise((resolve) => (release = resolve)),
    });
    await worker.tick();
    // The lease lapsed (say the process stalled) and another pod took the job.
    await sleep(50);
    await repository.recoverExpired();
    await repository.claimNext({ owner: 'other-pod', leaseMs: 60_000, includeTonight: false, maxRunning: 1 });

    release({ status: 'done', result: { text: 'Late answer' }, tokensUsed: 10 });
    await sleep(50);

    expect(await repository.get(job.id)).toMatchObject({ status: 'running', leaseOwner: 'other-pod' });
  });

  it('waits and tries again for the key limit without using up a try', async () => {
    const job = await repository.create(newJob());
    const runAfter = new Date(Date.now() + 60_000);
    const { worker } = createWorker(repository, {
      run: async () => ({ status: 'retry', runAfter, error: 'Waiting for room.', countAttempt: false, tokensUsed: 0 }),
    });

    const waiting = await runNext(worker, repository);

    expect(waiting).toMatchObject({ id: job.id, status: 'queued', attempts: 0, runAfter });
  });

  it('marks a job failed when its last try fails', async () => {
    await repository.create(newJob({ maxAttempts: 1 }));
    const { worker } = createWorker(repository, {
      run: async () => ({
        status: 'retry',
        runAfter: new Date(),
        error: "The AI service isn't responding.",
        countAttempt: true,
        tokensUsed: 0,
      }),
    });

    const failed = await runNext(worker, repository);

    expect(failed).toMatchObject({ status: 'failed', error: "The AI service isn't responding." });
  });

  it('starts nothing while paused or without room on the key', async () => {
    await repository.create(newJob());

    expect(await createWorker(repository, { settings: { paused: true } }).worker.tick()).toBeUndefined();
    expect(await createWorker(repository, { room: false }).worker.tick()).toBeUndefined();
    expect((await repository.line())[0].status).toBe('queued');
  });

  it('starts tonight jobs only in quiet hours', async () => {
    await repository.create(newJob({ timing: 'tonight' }));

    expect(await createWorker(repository, { quiet: false }).worker.tick()).toBeUndefined();
    expect(await createWorker(repository, { quiet: true }).worker.tick()).toBeDefined();
  });

  it('saves a form build checkpoint only while it still holds the job', async () => {
    const job = await repository.create(newJob({ target: { type: 'form', id: 'income-support' } }));
    let saveAfterLoss: Promise<void>;
    const { worker } = createWorker(repository, {
      run: async ({ saveCheckpoint }) => {
        await saveCheckpoint({ plan: { steps: [] }, savedIndexes: [1, 2] });
        await repository.update(job.id, { leaseOwner: 'other-pod' });
        saveAfterLoss = saveCheckpoint({ plan: { steps: [] }, savedIndexes: [1, 2, 3] });
        await saveAfterLoss.catch(() => undefined);
        return { status: 'stopped', tokensUsed: 0 };
      },
    });

    await worker.tick();
    await waitUntil(async () => !!saveAfterLoss);
    await expect(saveAfterLoss).rejects.toThrow();
    expect((await repository.get(job.id)).checkpoint).toEqual({ plan: { steps: [] }, savedIndexes: [1, 2] });
  });
});
