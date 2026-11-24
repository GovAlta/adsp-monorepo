import type { Logger } from 'winston';
import type { AgentBroker } from '../model/broker';
import type { JobRunHandle } from './jobContext';
import type { JobRun } from './runner';
import { AgentJobRunner } from './runner';
import type { TemplateStore } from './templates';
import type { AgentJob, JobProgress, JobTarget } from './types';

const logger = { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() } as unknown as Logger;
const tenantId = 'urn:ads:platform:tenant-service:v2:/tenants/test';

function jobOf(overrides: Partial<AgentJob> = {}): AgentJob {
  return {
    id: 'job-1',
    tenantId,
    user: { id: 'user-1', name: 'Tester', email: 'tester@gov.ab.ca', roles: ['configuration-admin'] },
    agentId: 'pdfGenerationAgent',
    threadId: 'thread-1',
    title: 'Redesign the header',
    target: { type: 'pdf-template', id: 'invoice' },
    content: [
      { type: 'text', text: 'Redesign the header' },
      { type: 'file', data: 'urn:ads:platform:file-service:v1:/files/abc' },
    ],
    context: { pdfDefinitionId: 'invoice' },
    timing: 'soon',
    status: 'running',
    sortKey: 1,
    estimateTokens: 30000,
    runAfter: new Date(),
    attempts: 1,
    maxAttempts: 3,
    cancelRequested: false,
    draft: { base: { header: 'Old header' }, current: { header: 'Old header' }, changedFields: [] },
    tokensUsed: 0,
    notifyEmail: false,
    createdAt: new Date(),
    updatedAt: new Date(),
    expiresAt: new Date(Date.now() + 86_400_000),
    ...overrides,
  };
}

type Chunk = { type: string; payload?: Record<string, unknown> };

/** A broker whose reply streams the given chunks; act runs first, as the agent's tools would. */
function brokerReplying(chunks: Chunk[], act?: (handle: JobRunHandle) => void | Promise<void>) {
  const stream = jest.fn(async (...args: unknown[]) => {
    const turn = args[5] as { job: JobRunHandle };
    await act?.(turn.job);
    return {
      fullStream: (async function* () {
        yield* chunks;
      })(),
      steps: Promise.resolve([{ usage: { inputTokens: 1000, outputTokens: 200 } }]),
      totalUsage: Promise.resolve({ inputTokens: 1000, outputTokens: 200, totalTokens: 1200 }),
    };
  });
  return { stream } as unknown as AgentBroker & { stream: typeof stream };
}

function runnerWith(broker: AgentBroker | undefined, live: Record<string, unknown> = { header: 'Old header' }) {
  const templates: TemplateStore = { read: jest.fn(async () => ({ ...live })), write: jest.fn() };
  return new AgentJobRunner({
    logger,
    templates,
    tokenProvider: { getAccessToken: async () => 'service-token' },
    getBroker: async () => broker,
  });
}

function runOf(job: AgentJob, signal = new AbortController().signal) {
  const progress: JobProgress[] = [];
  const run: JobRun = {
    job,
    signal,
    reportProgress: (next) => progress.push(next),
    saveCheckpoint: jest.fn(async () => undefined),
  };
  return { run, progress };
}

describe('AgentJobRunner', () => {
  it("edits the job's draft, never the live template, and asks for review", async () => {
    const broker = brokerReplying([{ type: 'text-delta', payload: { text: 'I moved the logo left.' } }], (handle) =>
      handle.draft.write({ header: 'New header' }),
    );
    const runner = runnerWith(broker);

    const outcome = await runner.run(runOf(jobOf()).run);

    expect(outcome).toMatchObject({
      status: 'review',
      result: { text: 'I moved the logo left.' },
      draft: { base: { header: 'Old header' }, current: { header: 'New header' }, changedFields: ['header'] },
      tokensUsed: 1200,
    });
  });

  it('runs as the user who asked, with the service account, limited to the files they attached', async () => {
    let handle: JobRunHandle;
    const broker = brokerReplying([], (job) => {
      handle = job;
    });

    await runnerWith(broker).run(runOf(jobOf()).run);

    const [user, threadId, , context, , turn] = broker.stream.mock.calls[0] as unknown[];
    expect(user).toMatchObject({ id: 'user-1', roles: ['configuration-admin'], token: { bearer: 'service-token' } });
    expect(threadId).toBe('thread-1');
    expect(context).toEqual({ pdfDefinitionId: 'invoice' });
    expect(turn).toMatchObject({ timeoutMs: expect.any(Number), threadExpiresAt: expect.any(Number) });
    expect([...handle.attachmentUrns]).toEqual(['urn:ads:platform:file-service:v1:/files/abc']);
  });

  it('finishes as done when the agent changed nothing', async () => {
    const outcome = await runnerWith(brokerReplying([{ type: 'text-delta', payload: { text: 'Which logo?' } }])).run(
      runOf(jobOf()).run,
    );

    expect(outcome).toMatchObject({ status: 'done', result: { text: 'Which logo?' } });
  });

  it('fails without running when the template changed while the request waited', async () => {
    const broker = brokerReplying([]);

    const outcome = await runnerWith(broker, { header: 'Edited meanwhile' }).run(runOf(jobOf()).run);

    expect(outcome).toMatchObject({ status: 'failed', error: expect.stringContaining('changed the template') });
    expect(broker.stream).not.toHaveBeenCalled();
  });

  it("gives an email request's agent its draft as the editor's template", async () => {
    const target: JobTarget = { type: 'notification-template', id: 'status:form-service:form-submitted' };
    const broker = brokerReplying([]);

    await runnerWith(broker, { subject: 'Old subject' }).run(
      runOf(
        jobOf({
          agentId: 'notificationEmailTemplateAgent',
          target,
          context: { notificationTypeId: 'status', notificationType: 'form-service:form-submitted' },
          draft: { base: { subject: 'Old subject' }, current: { subject: 'Old subject' }, changedFields: [] },
        }),
      ).run,
    );

    expect(broker.stream.mock.calls[0][3]).toMatchObject({ emailTemplate: { subject: 'Old subject' } });
  });

  it("reports a form build's progress and passes on where an earlier run stopped", async () => {
    const checkpoint = { plan: { steps: [] }, savedIndexes: [1] };
    let handle: JobRunHandle;
    const broker = brokerReplying(
      [
        {
          type: 'tool-output',
          payload: {
            output: {
              type: 'form-generation-progress',
              phase: 'plan',
              steps: [
                { index: 1, label: 'Applicant' },
                { index: 2, label: 'Income' },
              ],
            },
          },
        },
        {
          type: 'tool-output',
          payload: {
            output: { type: 'form-generation-progress', phase: 'step', index: 1, label: 'Applicant', status: 'saved' },
          },
        },
        {
          type: 'tool-result',
          payload: {
            toolName: 'formGenerationRun',
            result: { saved: 2, total: 2, controlCount: 14, failures: [], validation: { ok: true } },
          },
        },
      ],
      (job) => {
        handle = job;
      },
    );
    const { run, progress } = runOf(
      jobOf({ agentId: 'formGenerationAgent', target: { type: 'form', id: 'income' }, draft: undefined, checkpoint }),
    );

    const outcome = await runnerWith(broker).run(run);

    expect(handle.formBuild.checkpoint).toEqual(checkpoint);
    expect(progress[progress.length - 1]).toMatchObject({ total: 2, saved: 1, message: 'Step 1 of 2 — Applicant' });
    expect(outcome).toMatchObject({ status: 'done', result: { summary: 'Built 2 of 2 steps, 14 questions.' } });
  });

  it("tries again later for the key's limit without using up a try", async () => {
    const limited = Object.assign(new Error('rate limit exceeded'), { statusCode: 429 });
    const broker = { stream: jest.fn().mockRejectedValue(limited) } as unknown as AgentBroker;

    const outcome = await runnerWith(broker).run(runOf(jobOf()).run);

    expect(outcome).toMatchObject({ status: 'retry', countAttempt: false });
  });

  it('reports a stop from outside as stopped', async () => {
    const controller = new AbortController();
    const broker = {
      stream: jest.fn(async () => {
        controller.abort();
        throw new Error('aborted');
      }),
    } as unknown as AgentBroker;

    const outcome = await runnerWith(broker).run(runOf(jobOf(), controller.signal).run);

    expect(outcome.status).toBe('stopped');
  });

  it('reports a stop from outside as stopped even when the stream ends quietly', async () => {
    const controller = new AbortController();
    const broker = brokerReplying([{ type: 'text-delta', payload: { text: 'Half an ans' } }], () => controller.abort());

    const outcome = await runnerWith(broker).run(runOf(jobOf(), controller.signal).run);

    expect(outcome.status).toBe('stopped');
  });

  it('fails a reply its own time or step limit stopped', async () => {
    const outcome = await runnerWith(brokerReplying([{ type: 'abort', payload: {} }])).run(runOf(jobOf()).run);

    expect(outcome).toMatchObject({ status: 'failed', error: expect.stringContaining('time or step limit') });
  });

  it("fails a request the safety check blocked, since trying again won't change it", async () => {
    const outcome = await runnerWith(brokerReplying([{ type: 'tripwire', payload: {} }])).run(runOf(jobOf()).run);

    expect(outcome).toMatchObject({ status: 'failed', error: expect.stringContaining('safety check') });
  });

  it('fails a request whose agent no longer exists', async () => {
    const outcome = await runnerWith(undefined).run(runOf(jobOf()).run);

    expect(outcome).toMatchObject({ status: 'failed', error: 'This AI assistant is no longer available.' });
  });
});
