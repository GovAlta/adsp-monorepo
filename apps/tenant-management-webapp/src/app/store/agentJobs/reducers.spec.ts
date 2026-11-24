import { JOB_UPDATED_ACTION } from './api';
import {
  AgentJobsActionTypes,
  JOB_NOTICES_SHOWN_ACTION,
  LOAD_JOB_ACTION,
  LOAD_JOB_FAILED_ACTION,
  LOAD_JOB_MESSAGES_SUCCESS_ACTION,
  LOAD_JOB_SUCCESS_ACTION,
  LOAD_JOB_SUMMARY_FAILED_ACTION,
  LOAD_JOB_SUMMARY_SUCCESS_ACTION,
  LOAD_JOBS_ACTION,
  LOAD_JOBS_FAILED_ACTION,
  LOAD_JOBS_SUCCESS_ACTION,
  LOAD_QUEUE_SUCCESS_ACTION,
  UPDATE_EMAIL_ON_FINISH_SUCCESS_ACTION,
  UPDATE_JOB_SUCCESS_ACTION,
  UPDATE_QUEUE_LINE_SUCCESS_ACTION,
  UPDATE_QUEUE_SETTINGS_SUCCESS_ACTION,
} from './actions';
import { AgentJobDetail, AgentJobsState, AgentJobView, JobSummary, QueueOverview } from './model';
import reducer from './reducers';

const formBuild: AgentJobView = {
  id: 'job-income-support',
  agentId: 'formGenerationAgent',
  agentName: 'Form AI',
  threadId: 'thread-income-support',
  title: 'Build form from Income-Support-Application.docx',
  target: { type: 'form', id: 'income-support', name: 'Income Support Application' },
  status: 'running',
  timing: 'soon',
  estimateTokens: 180000,
  tokensUsed: 104000,
  user: { id: 'user-subbu', name: 'Subbu Mettu' },
  createdAt: '2026-11-23T21:12:00.000Z',
  expiresAt: '2026-12-07T21:12:00.000Z',
};

const builtForm: AgentJobView = { ...formBuild, status: 'done', finishedAt: '2026-11-23T21:58:00.000Z' };

const invoiceRedesign: AgentJobDetail = {
  ...formBuild,
  id: 'job-invoice',
  agentId: 'pdfGenerationAgent',
  agentName: 'PDF template AI',
  threadId: 'thread-invoice',
  title: 'Redesign the invoice header with our logo and a totals table',
  target: { type: 'pdf-template', id: 'invoice', name: 'invoice' },
  status: 'review',
  createdAt: '2026-11-22T23:58:00.000Z',
  finishedAt: '2026-11-23T09:05:00.000Z',
  draft: {
    base: { header: '<h2>Invoice</h2>' },
    current: { header: '<div class="hdr"><h2>Invoice {{invoiceNumber}}</h2></div>' },
    changedFields: ['header'],
  },
};

function summaryOf(latest: AgentJobView[]): JobSummary {
  return {
    enabled: true,
    counts: { queued: 0, running: 1, review: 1, done: 0, failed: 0, cancelled: 0 },
    latest,
    emailOnFinish: false,
    quietHours: { start: '19:00', end: '07:00', now: false },
  };
}

function reduceAll(actions: AgentJobsActionTypes[], state?: AgentJobsState): AgentJobsState {
  return actions.reduce<AgentJobsState>((reduced, action) => reducer(reduced, action), state);
}

const summaryLoaded = (summary: JobSummary): AgentJobsActionTypes => ({
  type: LOAD_JOB_SUMMARY_SUCCESS_ACTION,
  summary,
});

const jobsLoaded = (results: AgentJobView[], criteria = {}, append = false, next?: string): AgentJobsActionTypes => ({
  type: LOAD_JOBS_SUCCESS_ACTION,
  criteria,
  page: { results, page: { next, size: results.length } },
  append,
});

describe('agentJobs reducer summary', () => {
  it('keeps the summary the header shows', () => {
    // Act
    const state = reduceAll([summaryLoaded(summaryOf([invoiceRedesign]))]);

    // Assert
    expect(state.summary?.latest).toEqual([invoiceRedesign]);
  });

  it('forgets the summary when it can no longer be read, which hides the queue UI', () => {
    // Act
    const state = reduceAll([summaryLoaded(summaryOf([])), { type: LOAD_JOB_SUMMARY_FAILED_ACTION }]);

    // Assert
    expect(state.summary).toBeUndefined();
  });

  it("doesn't announce what had already finished before the first poll", () => {
    // Act
    const state = reduceAll([summaryLoaded(summaryOf([builtForm, invoiceRedesign]))]);

    // Assert
    expect(state.notices).toEqual([]);
  });

  it('announces a request that finished between polls', () => {
    // Act
    const state = reduceAll([
      summaryLoaded(summaryOf([invoiceRedesign])),
      summaryLoaded(summaryOf([builtForm, invoiceRedesign])),
    ]);

    // Assert
    expect(state.notices).toEqual([builtForm]);
  });

  it('keeps the email choice agent-service saved', () => {
    // Act
    const state = reduceAll([
      summaryLoaded(summaryOf([])),
      { type: UPDATE_EMAIL_ON_FINISH_SUCCESS_ACTION, emailOnFinish: true },
    ]);

    // Assert
    expect(state.summary?.emailOnFinish).toBe(true);
  });
});

describe('agentJobs reducer job updates', () => {
  it('announces a pushed finish of a request seen running', () => {
    // Act
    const state = reduceAll([jobsLoaded([formBuild]), { type: JOB_UPDATED_ACTION, job: builtForm }]);

    // Assert
    expect(state.notices).toEqual([builtForm]);
  });

  it('announces a finish once, even when the next poll lists it too', () => {
    // Act
    const state = reduceAll([
      summaryLoaded(summaryOf([invoiceRedesign])),
      { type: JOB_UPDATED_ACTION, job: builtForm },
      summaryLoaded(summaryOf([builtForm, invoiceRedesign])),
    ]);

    // Assert
    expect(state.notices).toEqual([builtForm]);
  });

  it('announces a request tried again when it finishes again', () => {
    // Arrange
    const failed: AgentJobView = { ...formBuild, status: 'failed', finishedAt: '2026-11-23T21:20:00.000Z' };

    // Act
    const state = reduceAll([
      { type: JOB_UPDATED_ACTION, job: failed },
      { type: JOB_NOTICES_SHOWN_ACTION, jobIds: [failed.id] },
      { type: UPDATE_JOB_SUCCESS_ACTION, job: { ...formBuild, status: 'queued' } },
      { type: JOB_UPDATED_ACTION, job: builtForm },
    ]);

    // Assert
    expect(state.notices).toEqual([builtForm]);
  });

  it("doesn't announce the user's own apply", () => {
    // Arrange
    const applied: AgentJobView = { ...invoiceRedesign, status: 'done', result: { resolution: 'applied' } };

    // Act
    const state = reduceAll([jobsLoaded([invoiceRedesign]), { type: UPDATE_JOB_SUCCESS_ACTION, job: applied }]);

    // Assert
    expect(state.notices).toEqual([]);
  });

  it('shows the change in the list', () => {
    // Act
    const state = reduceAll([jobsLoaded([formBuild, invoiceRedesign]), { type: JOB_UPDATED_ACTION, job: builtForm }]);

    // Assert
    expect(state.list.results).toEqual([builtForm, invoiceRedesign]);
  });

  it('shows the change on the open request, keeping its draft', () => {
    // Arrange
    const applied: AgentJobView = { ...invoiceRedesign, status: 'done', result: { resolution: 'applied' } };

    // Act
    const state = reduceAll([
      { type: LOAD_JOB_ACTION, jobId: invoiceRedesign.id },
      { type: LOAD_JOB_SUCCESS_ACTION, job: invoiceRedesign },
      { type: UPDATE_JOB_SUCCESS_ACTION, job: applied },
    ]);

    // Assert
    expect(state.detail.job).toEqual({ ...applied, draft: invoiceRedesign.draft });
  });

  it('counts a request seen running as ready once it finishes', () => {
    // Act
    const state = reduceAll([
      summaryLoaded(summaryOf([])),
      jobsLoaded([formBuild]),
      { type: JOB_UPDATED_ACTION, job: { ...formBuild, status: 'review', finishedAt: builtForm.finishedAt } },
    ]);

    // Assert
    expect(state.summary?.counts).toEqual({ queued: 0, running: 0, review: 2, done: 0, failed: 0, cancelled: 0 });
  });

  it('drops the notices the header announced', () => {
    // Act
    const state = reduceAll([
      jobsLoaded([formBuild]),
      { type: JOB_UPDATED_ACTION, job: builtForm },
      { type: JOB_NOTICES_SHOWN_ACTION, jobIds: [builtForm.id] },
    ]);

    // Assert
    expect(state.notices).toEqual([]);
  });
});

describe('agentJobs reducer list', () => {
  it('empties the list while loading other filters', () => {
    // Act
    const state = reduceAll([jobsLoaded([formBuild]), { type: LOAD_JOBS_ACTION, criteria: { status: ['review'] } }]);

    // Assert
    expect(state.list.results).toEqual([]);
  });

  it('keeps the list while refreshing the same filters', () => {
    // Act
    const state = reduceAll([jobsLoaded([formBuild]), { type: LOAD_JOBS_ACTION, criteria: {} }]);

    // Assert
    expect(state.list.results).toEqual([formBuild]);
  });

  it('ignores a page for filters no longer shown', () => {
    // Act
    const state = reduceAll([
      { type: LOAD_JOBS_ACTION, criteria: { status: ['review'] } },
      jobsLoaded([formBuild], { status: ['running'] }),
    ]);

    // Assert
    expect(state.list.results).toEqual([]);
  });

  it('adds the next page after the requests listed', () => {
    // Act
    const state = reduceAll([jobsLoaded([formBuild], {}, false, 'cursor-2'), jobsLoaded([invoiceRedesign], {}, true)]);

    // Assert
    expect(state.list.results).toEqual([formBuild, invoiceRedesign]);
  });

  it('remembers where the next page starts', () => {
    // Act
    const state = reduceAll([jobsLoaded([formBuild], {}, false, 'cursor-2')]);

    // Assert
    expect(state.list.next).toBe('cursor-2');
  });

  it('keeps the requests listed when a refresh fails, with the reason', () => {
    // Act
    const state = reduceAll([
      jobsLoaded([formBuild]),
      { type: LOAD_JOBS_FAILED_ACTION, criteria: {}, error: 'Agent service is unavailable.' },
    ]);

    // Assert
    expect(state.list).toMatchObject({ results: [formBuild], error: 'Agent service is unavailable.' });
  });
});

describe('agentJobs reducer detail', () => {
  it('keeps the open request and its conversation', () => {
    // Arrange
    const messages = [
      {
        id: 'message-1',
        role: 'user' as const,
        createdAt: formBuild.createdAt,
        text: 'Redesign',
        files: [],
        toolCalls: [],
      },
    ];

    // Act
    const state = reduceAll([
      { type: LOAD_JOB_ACTION, jobId: invoiceRedesign.id },
      { type: LOAD_JOB_SUCCESS_ACTION, job: invoiceRedesign },
      { type: LOAD_JOB_MESSAGES_SUCCESS_ACTION, jobId: invoiceRedesign.id, messages },
    ]);

    // Assert
    expect(state.detail).toMatchObject({ job: invoiceRedesign, messages });
  });

  it('forgets the previous request when another one opens', () => {
    // Act
    const state = reduceAll([
      { type: LOAD_JOB_ACTION, jobId: invoiceRedesign.id },
      { type: LOAD_JOB_SUCCESS_ACTION, job: invoiceRedesign },
      { type: LOAD_JOB_ACTION, jobId: formBuild.id },
    ]);

    // Assert
    expect(state.detail.job).toBeUndefined();
  });

  it('ignores a request that arrives after another one opened', () => {
    // Act
    const state = reduceAll([
      { type: LOAD_JOB_ACTION, jobId: formBuild.id },
      { type: LOAD_JOB_SUCCESS_ACTION, job: invoiceRedesign },
    ]);

    // Assert
    expect(state.detail.job).toBeUndefined();
  });

  it('keeps why the request could not be opened', () => {
    // Act
    const state = reduceAll([
      { type: LOAD_JOB_ACTION, jobId: formBuild.id },
      { type: LOAD_JOB_FAILED_ACTION, jobId: formBuild.id, error: "This request doesn't exist any more." },
    ]);

    // Assert
    expect(state.detail.error).toBe("This request doesn't exist any more.");
  });
});

describe('agentJobs reducer queue', () => {
  const queue: QueueOverview = {
    settings: {
      paused: false,
      quietHours: { start: '19:00', end: '07:00' },
      autoQueueTokens: 25000,
      autoQueuePages: 4,
      autoQueueCharacters: 8000,
      backgroundShare: { day: 0.3, quiet: 0.9 },
      maxWaitingPerUser: 5,
      retentionDays: 14,
    },
    quietNow: false,
    share: 0.3,
    usage: { last5Minutes: 61300, per5Minutes: 100000 },
    line: [formBuild],
  };

  it('keeps the queue settings agent-service saved', () => {
    // Act
    const state = reduceAll([
      { type: LOAD_QUEUE_SUCCESS_ACTION, queue },
      { type: UPDATE_QUEUE_SETTINGS_SUCCESS_ACTION, settings: { ...queue.settings, paused: true } },
    ]);

    // Assert
    expect(state.queue?.settings.paused).toBe(true);
  });

  it('keeps the reordered line', () => {
    // Act
    const state = reduceAll([
      { type: LOAD_QUEUE_SUCCESS_ACTION, queue },
      { type: UPDATE_QUEUE_LINE_SUCCESS_ACTION, line: [] },
    ]);

    // Assert
    expect(state.queue?.line).toEqual([]);
  });
});
