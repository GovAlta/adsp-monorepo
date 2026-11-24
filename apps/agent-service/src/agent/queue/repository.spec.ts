import { Pool } from 'pg';
import { v4 as uuid } from 'uuid';
import { MemoryAgentJobRepository } from './memory';
import { PostgresAgentJobRepository } from './postgres';
import type { AgentJobRepository } from './repository';
import type { NewAgentJob } from './types';

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const claimOptions = { leaseMs: 60_000, includeTonight: false, maxRunning: 1 };

function newJob(overrides: Partial<NewAgentJob> = {}): NewAgentJob {
  return {
    id: uuid(),
    tenantId: 'urn:ads:platform:tenant-service:v2:/tenants/test',
    tenantName: 'test',
    user: { id: 'user-1', name: 'Tester', email: 'tester@gov.ab.ca', roles: ['configuration-admin'] },
    agentId: 'pdfGenerationAgent',
    threadId: uuid(),
    title: 'Redesign the invoice header',
    target: { type: 'pdf-template', id: 'invoice', name: 'Invoice' },
    content: [{ type: 'text', text: 'Redesign the invoice header' }],
    context: { pdfDefinitionId: 'invoice' },
    timing: 'soon',
    estimateTokens: 30000,
    maxAttempts: 3,
    notifyEmail: false,
    expiresAt: new Date(Date.now() + 86_400_000),
    ...overrides,
  };
}

function describeRepository(name: string, setup: () => Promise<AgentJobRepository>, teardown?: () => Promise<void>) {
  describe(name, () => {
    let repository: AgentJobRepository;

    beforeEach(async () => {
      repository = await setup();
    });

    afterAll(async () => {
      await teardown?.();
    });

    it('queues jobs in the order they arrive', async () => {
      const first = await repository.create(newJob());
      const second = await repository.create(newJob());

      expect(first.status).toBe('queued');
      expect(second.sortKey).toBeGreaterThan(first.sortKey);
      expect((await repository.line()).map((job) => job.id)).toEqual([first.id, second.id]);
    });

    it('leases the first job to one worker and starts no more than maxRunning', async () => {
      const first = await repository.create(newJob());
      await repository.create(newJob());

      const claimed = await repository.claimNext({ owner: 'worker-a', ...claimOptions });
      const blocked = await repository.claimNext({ owner: 'worker-b', ...claimOptions });

      expect(claimed).toMatchObject({ id: first.id, status: 'running', leaseOwner: 'worker-a', attempts: 1 });
      expect(blocked).toBeNull();
    });

    it('keeps tonight jobs back until quiet hours', async () => {
      const tonight = await repository.create(newJob({ timing: 'tonight' }));

      expect(await repository.claimNext({ owner: 'worker-a', ...claimOptions })).toBeNull();
      expect(await repository.claimNext({ owner: 'worker-a', ...claimOptions, includeTonight: true })).toMatchObject({
        id: tonight.id,
      });
    });

    it('does not start a job before its retry time', async () => {
      const job = await repository.create(newJob());
      await repository.update(job.id, { runAfter: new Date(Date.now() + 60_000) });

      expect(await repository.claimNext({ owner: 'worker-a', ...claimOptions })).toBeNull();
    });

    it('puts a job back in line when its worker stops renewing its lease', async () => {
      const job = await repository.create(newJob());
      await repository.claimNext({ owner: 'crashed-worker', ...claimOptions, leaseMs: 50 });
      await sleep(120);

      const recovered = await repository.recoverExpired();
      const reclaimed = await repository.claimNext({ owner: 'new-worker', ...claimOptions });

      expect(recovered).toEqual([expect.objectContaining({ id: job.id, status: 'queued', leaseOwner: undefined })]);
      expect(reclaimed).toMatchObject({ id: job.id, leaseOwner: 'new-worker', attempts: 2 });
    });

    it('keeps a lease that is renewed', async () => {
      const job = await repository.create(newJob());
      await repository.claimNext({ owner: 'worker-a', ...claimOptions, leaseMs: 80 });
      await sleep(50);
      const heartbeat = await repository.heartbeat(job.id, 'worker-a', 80, { message: 'Page 2', updatedAt: 'now' });
      await sleep(50);

      expect(heartbeat).toEqual({ held: true, cancelRequested: false });
      expect(await repository.recoverExpired()).toEqual([]);
      expect((await repository.get(job.id)).progress).toEqual({ message: 'Page 2', updatedAt: 'now' });
    });

    it('marks a job failed once it has lost its worker on every try', async () => {
      const job = await repository.create(newJob({ maxAttempts: 1 }));
      await repository.claimNext({ owner: 'crashed-worker', ...claimOptions, leaseMs: 10 });
      await sleep(60);

      await repository.recoverExpired();

      expect(await repository.get(job.id)).toMatchObject({ status: 'failed', error: expect.any(String) });
    });

    it('cancels a job whose worker crashed after the user cancelled it', async () => {
      const job = await repository.create(newJob());
      await repository.claimNext({ owner: 'crashed-worker', ...claimOptions, leaseMs: 10 });
      await repository.update(job.id, { cancelRequested: true });
      await sleep(60);

      await repository.recoverExpired();

      expect(await repository.get(job.id)).toMatchObject({ status: 'cancelled' });
    });

    it('stops a worker that lost its lease from overwriting the job', async () => {
      const job = await repository.create(newJob());
      await repository.claimNext({ owner: 'stalled-worker', ...claimOptions, leaseMs: 10 });
      await sleep(60);
      await repository.recoverExpired();
      await repository.claimNext({ owner: 'new-worker', ...claimOptions });

      const stale = await repository.update(job.id, { status: 'done' }, { leaseOwner: 'stalled-worker' });
      const heartbeat = await repository.heartbeat(job.id, 'stalled-worker', 60_000);

      expect(stale).toBeNull();
      expect(heartbeat.held).toBe(false);
      expect(await repository.get(job.id)).toMatchObject({ status: 'running', leaseOwner: 'new-worker' });
    });

    it('moves a waiting job up and down the line', async () => {
      const first = await repository.create(newJob());
      const second = await repository.create(newJob());

      expect(await repository.move(second.id, 'up')).toBe(true);
      expect((await repository.line()).map((job) => job.id)).toEqual([second.id, first.id]);
      expect(await repository.move(second.id, 'up')).toBe(false);
    });

    it('counts and finds a user’s jobs, newest first', async () => {
      const older = await repository.create(newJob());
      const newer = await repository.create(newJob());
      await repository.create(newJob({ user: { id: 'someone-else', name: 'Other', roles: [] } }));
      await repository.update(older.id, { status: 'review' });

      const criteria = { tenantId: older.tenantId, userId: 'user-1' };
      const counts = await repository.count(criteria);
      const page = await repository.find(criteria, 10);

      expect(counts).toMatchObject({ queued: 1, review: 1, running: 0 });
      expect(page.results.map((job) => job.id)).toEqual([newer.id, older.id]);
    });

    it('removes finished jobs past their retention but never waiting ones', async () => {
      const finished = await repository.create(newJob({ expiresAt: new Date(Date.now() - 1000) }));
      const waiting = await repository.create(newJob({ expiresAt: new Date(Date.now() - 1000) }));
      await repository.update(finished.id, { status: 'done' });

      expect(await repository.prune()).toBe(1);
      expect(await repository.get(finished.id)).toBeNull();
      expect(await repository.get(waiting.id)).not.toBeNull();
    });

    it('keeps settings and preferences', async () => {
      await repository.savePreferences('tenant', 'user', { emailOnFinish: true });
      expect(await repository.getPreferences('tenant', 'user')).toEqual({ emailOnFinish: true });
      expect(await repository.getPreferences('tenant', 'other')).toEqual({ emailOnFinish: false });
    });
  });
}

describeRepository('MemoryAgentJobRepository', async () => new MemoryAgentJobRepository());

// Runs against a real database when one is given, for example a throwaway local Postgres:
// AGENT_QUEUE_TEST_DB_URL=postgres://user@127.0.0.1:55432/agent_queue_test
const databaseUrl = process.env.AGENT_QUEUE_TEST_DB_URL;
const describeDatabase = databaseUrl ? describe : describe.skip;
describeDatabase('PostgresAgentJobRepository', () => {
  let pool: Pool;

  const setup = async () => {
    pool ??= new Pool({ connectionString: databaseUrl });
    const repository = new PostgresAgentJobRepository(pool);
    await repository.initialize();
    await pool.query('DELETE FROM agent_jobs');
    return repository;
  };

  describeRepository('contract', setup);

  afterAll(async () => {
    await pool?.end();
  });

  it('gives racing workers the job only once', async () => {
    const repository = await setup();
    const job = await repository.create(newJob());

    const claims = await Promise.all(
      ['worker-a', 'worker-b', 'worker-c'].map((owner) =>
        repository.claimNext({ owner, ...claimOptions, maxRunning: 3 }),
      ),
    );

    expect(claims.filter(Boolean)).toEqual([expect.objectContaining({ id: job.id })]);
  });

  it('starts no more than maxRunning jobs across racing workers', async () => {
    const repository = await setup();
    await Promise.all([1, 2, 3].map(() => repository.create(newJob())));

    const claims = await Promise.all(
      ['worker-a', 'worker-b', 'worker-c'].map((owner) =>
        repository.claimNext({ owner, ...claimOptions, maxRunning: 2 }),
      ),
    );

    const started = claims.filter(Boolean);
    expect(started).toHaveLength(2);
    expect(new Set(started.map((job) => job.id)).size).toBe(2);
  });
});
