import { agentQueueApi } from './api';
import {
  canSeeTenantJobs,
  JOBS_PAGE_SIZE,
  LiveTemplateChangedError,
  LOAD_JOB_FAILED_ACTION,
  LOAD_JOB_MESSAGES_SUCCESS_ACTION,
  LOAD_JOB_SUCCESS_ACTION,
  LOAD_JOB_SUMMARY_FAILED_ACTION,
  LOAD_JOB_SUMMARY_SUCCESS_ACTION,
  LOAD_JOBS_FAILED_ACTION,
  LOAD_JOBS_SUCCESS_ACTION,
  LOAD_QUEUE_SUCCESS_ACTION,
  loadJob,
  loadJobs,
  loadJobSummary,
  loadMoreJobs,
  loadQueue,
  refreshJob,
  refreshJobs,
  setEmailOnFinish,
  UPDATE_EMAIL_ON_FINISH_SUCCESS_ACTION,
  UPDATE_JOB_SUCCESS_ACTION,
  UPDATE_QUEUE_LINE_SUCCESS_ACTION,
  updateJob,
  updateQueueJob,
  updateQueueSettings,
} from './actions';
import { AgentJobView, JobSummary, QueueOverview } from './model';
import { ERROR_NOTIFICATION } from '@store/notifications/actions';

jest.mock('@store/tenant/actions', () => ({
  getAccessToken: () => async () => 'user-token',
}));

jest.mock('./api', () => ({
  ...jest.requireActual('./api'),
  agentQueueApi: {
    getSummary: jest.fn(),
    setPreferences: jest.fn(),
    getJobs: jest.fn(),
    getJob: jest.fn(),
    getJobMessages: jest.fn(),
    updateJob: jest.fn(),
    getQueue: jest.fn(),
    updateQueueSettings: jest.fn(),
    updateQueueJob: jest.fn(),
  },
}));

const api = agentQueueApi as jest.Mocked<typeof agentQueueApi>;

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

const summary: JobSummary = {
  enabled: true,
  counts: { queued: 0, running: 1, review: 0, done: 0, failed: 0, cancelled: 0 },
  latest: [],
  emailOnFinish: false,
  quietHours: { start: '19:00', end: '07:00', now: false },
};

function serviceError(status: number, errorMessage?: string) {
  return Object.assign(new Error(`Request failed with status code ${status}`), {
    response: { status, data: errorMessage ? { errorMessage } : {} },
  });
}

function createDispatch(list = { criteria: {}, results: [] as AgentJobView[], next: undefined as string }) {
  const state = { agentJobs: { list } };
  const getState = () => state;
  const dispatch = jest.fn((action) => (typeof action === 'function' ? action(dispatch, getState) : action));
  return { dispatch, getState };
}

function dispatchedTypes(dispatch: jest.Mock): string[] {
  return dispatch.mock.calls.map(([action]) => action.type).filter(Boolean);
}

beforeEach(() => {
  jest.resetAllMocks();
});

describe('loadJobSummary', () => {
  it('keeps the summary agent-service gives', async () => {
    // Arrange
    api.getSummary.mockResolvedValueOnce(summary);
    const { dispatch, getState } = createDispatch();

    // Act
    await loadJobSummary()(dispatch as never, getState as never);

    // Assert
    expect(dispatch).toHaveBeenCalledWith({ type: LOAD_JOB_SUMMARY_SUCCESS_ACTION, summary });
  });

  it('hides the queue UI when agent-service refuses', async () => {
    // Arrange
    api.getSummary.mockRejectedValueOnce(serviceError(403));
    const { dispatch, getState } = createDispatch();

    // Act
    await loadJobSummary()(dispatch as never, getState as never);

    // Assert
    expect(dispatch).toHaveBeenCalledWith({ type: LOAD_JOB_SUMMARY_FAILED_ACTION });
  });
});

describe('setEmailOnFinish', () => {
  it('keeps the choice agent-service saved', async () => {
    // Arrange
    api.setPreferences.mockResolvedValueOnce({ emailOnFinish: true });
    const { dispatch, getState } = createDispatch();

    // Act
    await setEmailOnFinish(true)(dispatch as never, getState as never);

    // Assert
    expect(dispatch).toHaveBeenCalledWith({ type: UPDATE_EMAIL_ON_FINISH_SUCCESS_ACTION, emailOnFinish: true });
  });

  it('tells the user when the choice could not be saved', async () => {
    // Arrange
    api.setPreferences.mockRejectedValueOnce(serviceError(500));
    const { dispatch, getState } = createDispatch();

    // Act
    await setEmailOnFinish(true)(dispatch as never, getState as never);

    // Assert
    expect(dispatchedTypes(dispatch)).toContain(ERROR_NOTIFICATION);
  });
});

describe('loadJobs', () => {
  it('asks for the first page of requests matching the filters', async () => {
    // Arrange
    api.getJobs.mockResolvedValueOnce({ results: [formBuild], page: { size: 1 } });
    const { dispatch, getState } = createDispatch();

    // Act
    await loadJobs({ status: ['running'], scope: 'mine' })(dispatch as never, getState as never);

    // Assert
    expect(api.getJobs).toHaveBeenCalledWith(dispatch, getState, {
      top: JOBS_PAGE_SIZE,
      status: ['running'],
      scope: 'mine',
    });
  });

  it('keeps the page loaded', async () => {
    // Arrange
    const page = { results: [formBuild], page: { size: 1 } };
    api.getJobs.mockResolvedValueOnce(page);
    const { dispatch, getState } = createDispatch();

    // Act
    await loadJobs({})(dispatch as never, getState as never);

    // Assert
    expect(dispatch).toHaveBeenCalledWith({ type: LOAD_JOBS_SUCCESS_ACTION, criteria: {}, page, append: false });
  });

  it("keeps agent-service's reason when the requests could not be loaded", async () => {
    // Arrange
    api.getJobs.mockRejectedValueOnce(serviceError(503, 'Agent service is starting up.'));
    const { dispatch, getState } = createDispatch();

    // Act
    await loadJobs({})(dispatch as never, getState as never);

    // Assert
    expect(dispatch).toHaveBeenCalledWith({
      type: LOAD_JOBS_FAILED_ACTION,
      criteria: {},
      error: 'Agent service is starting up.',
    });
  });
});

describe('loadMoreJobs', () => {
  it('asks for the page after the one listed and adds it', async () => {
    // Arrange
    const page = { results: [formBuild], page: { size: 1 } };
    api.getJobs.mockResolvedValueOnce(page);
    const { dispatch, getState } = createDispatch({ criteria: { scope: 'tenant' }, results: [], next: 'cursor-2' });

    // Act
    await loadMoreJobs()(dispatch as never, getState as never);

    // Assert
    expect(api.getJobs).toHaveBeenCalledWith(dispatch, getState, {
      top: JOBS_PAGE_SIZE,
      scope: 'tenant',
      after: 'cursor-2',
    });
  });
});

describe('refreshJobs', () => {
  it('reloads every request listed, even past the first page', async () => {
    // Arrange
    const listed = Array.from({ length: 25 }, (_, index) => ({ ...formBuild, id: `job-${index}` }));
    api.getJobs.mockResolvedValueOnce({ results: listed, page: { size: 25 } });
    const { dispatch, getState } = createDispatch({ criteria: {}, results: listed, next: undefined });

    // Act
    await refreshJobs()(dispatch as never, getState as never);

    // Assert
    expect(api.getJobs).toHaveBeenCalledWith(dispatch, getState, { top: 25 });
  });
});

describe('canSeeTenantJobs', () => {
  it("is true when agent-service lists everyone's requests", async () => {
    // Arrange
    api.getJobs.mockResolvedValueOnce({ results: [], page: { size: 0 } });
    const { dispatch, getState } = createDispatch();

    // Act
    const allowed = await canSeeTenantJobs()(dispatch as never, getState as never);

    // Assert
    expect(allowed).toBe(true);
  });

  it('is false when agent-service refuses a user who is not a tenant admin', async () => {
    // Arrange
    api.getJobs.mockRejectedValueOnce(serviceError(403));
    const { dispatch, getState } = createDispatch();

    // Act
    const allowed = await canSeeTenantJobs()(dispatch as never, getState as never);

    // Assert
    expect(allowed).toBe(false);
  });
});

describe('loadJob', () => {
  it('keeps the request and its conversation', async () => {
    // Arrange
    const messages = [
      {
        id: 'message-1',
        role: 'user' as const,
        createdAt: formBuild.createdAt,
        text: 'Build',
        files: [],
        toolCalls: [],
      },
    ];
    api.getJob.mockResolvedValueOnce(formBuild);
    api.getJobMessages.mockResolvedValueOnce({ messages });
    const { dispatch, getState } = createDispatch();

    // Act
    await loadJob(formBuild.id)(dispatch as never, getState as never);

    // Assert
    expect(dispatch.mock.calls.map(([action]) => action)).toEqual(
      expect.arrayContaining([
        { type: LOAD_JOB_SUCCESS_ACTION, job: formBuild },
        { type: LOAD_JOB_MESSAGES_SUCCESS_ACTION, jobId: formBuild.id, messages },
      ]),
    );
  });

  it('explains plainly that a deleted request is gone', async () => {
    // Arrange
    api.getJob.mockRejectedValueOnce(serviceError(404));
    api.getJobMessages.mockRejectedValueOnce(serviceError(404));
    const { dispatch, getState } = createDispatch();

    // Act
    await loadJob(formBuild.id)(dispatch as never, getState as never);

    // Assert
    expect(dispatch).toHaveBeenCalledWith({
      type: LOAD_JOB_FAILED_ACTION,
      jobId: formBuild.id,
      error: "This request doesn't exist any more. Finished requests are deleted after a while.",
    });
  });
});

describe('refreshJob', () => {
  it('reads the request again without its conversation', async () => {
    // Arrange
    api.getJob.mockResolvedValueOnce(formBuild);
    const { dispatch, getState } = createDispatch();

    // Act
    await refreshJob(formBuild.id)(dispatch as never, getState as never);

    // Assert
    expect(api.getJobMessages).not.toHaveBeenCalled();
  });
});

describe('updateJob', () => {
  it('resolves to the updated request and keeps it', async () => {
    // Arrange
    const cancelled: AgentJobView = { ...formBuild, status: 'cancelled' };
    api.updateJob.mockResolvedValueOnce(cancelled);
    const { dispatch, getState } = createDispatch();

    // Act
    const result = await updateJob(formBuild.id, 'cancel')(dispatch as never, getState as never);

    // Assert
    expect([result, dispatch.mock.calls[0][0]]).toEqual([
      cancelled,
      { type: UPDATE_JOB_SUCCESS_ACTION, job: cancelled },
    ]);
  });

  it('sends force when applying over a changed template', async () => {
    // Arrange
    api.updateJob.mockResolvedValueOnce({ ...formBuild, status: 'done' });
    const { dispatch, getState } = createDispatch();

    // Act
    await updateJob('job-invoice', 'apply', true)(dispatch as never, getState as never);

    // Assert
    expect(api.updateJob).toHaveBeenCalledWith(dispatch, getState, 'job-invoice', 'apply', true);
  });

  it('rejects with LiveTemplateChangedError when the live template changed since queued', async () => {
    // Arrange
    api.updateJob.mockRejectedValueOnce(serviceError(409, 'The template changed since this request was queued.'));
    const { dispatch, getState } = createDispatch();

    // Act
    const applying = updateJob('job-invoice', 'apply')(dispatch as never, getState as never);

    // Assert
    await expect(applying).rejects.toBeInstanceOf(LiveTemplateChangedError);
  });

  it('tells the user when agent-service refuses, and resolves to nothing', async () => {
    // Arrange
    api.updateJob.mockRejectedValueOnce(serviceError(400, 'Only waiting requests can be cancelled.'));
    const { dispatch, getState } = createDispatch();

    // Act
    const result = await updateJob(formBuild.id, 'cancel')(dispatch as never, getState as never);

    // Assert
    expect([result, dispatchedTypes(dispatch)]).toEqual([undefined, [ERROR_NOTIFICATION]]);
  });
});

describe('queue thunks', () => {
  const queue = { settings: {}, quietNow: false, share: 0.3, usage: {}, line: [] } as unknown as QueueOverview;

  it('keeps and resolves to the queue', async () => {
    // Arrange
    api.getQueue.mockResolvedValueOnce(queue);
    const { dispatch, getState } = createDispatch();

    // Act
    const result = await loadQueue()(dispatch as never, getState as never);

    // Assert
    expect([result, dispatch.mock.calls[0][0]]).toEqual([queue, { type: LOAD_QUEUE_SUCCESS_ACTION, queue }]);
  });

  it('rejects for anyone but the platform team, so the tab stays hidden', async () => {
    // Arrange
    api.getQueue.mockRejectedValueOnce(serviceError(403));
    const { dispatch, getState } = createDispatch();

    // Act
    const loading = loadQueue()(dispatch as never, getState as never);

    // Assert
    await expect(loading).rejects.toThrow();
  });

  it("rejects settings with agent-service's reason", async () => {
    // Arrange
    api.updateQueueSettings.mockRejectedValueOnce(serviceError(400, 'Quiet hours must be HH:mm.'));
    const { dispatch, getState } = createDispatch();

    // Act
    const saving = updateQueueSettings({ quietHours: { start: '7pm', end: '07:00' } })(
      dispatch as never,
      getState as never,
    );

    // Assert
    await expect(saving).rejects.toThrow('Quiet hours must be HH:mm.');
  });

  it('keeps the line after moving a request', async () => {
    // Arrange
    api.updateQueueJob.mockResolvedValueOnce({ line: [formBuild] });
    const { dispatch, getState } = createDispatch();

    // Act
    await updateQueueJob(formBuild.id, 'move-up')(dispatch as never, getState as never);

    // Assert
    expect(dispatch).toHaveBeenCalledWith({ type: UPDATE_QUEUE_LINE_SUCCESS_ACTION, line: [formBuild] });
  });
});
