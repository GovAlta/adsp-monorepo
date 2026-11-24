import axios from 'axios';
import type { UserContent } from '@core-services/app-common';
import { ErrorNotification } from '../notifications/actions';
import { agentQueueApi, jobUpdated } from '../agentJobs/api';
import type { AgentJobView, ThreadMessage, ThreadSummary } from '../agentJobs/model';
import {
  ACCESS_GUIDE_CAPTION,
  addLocalAnswer,
  AGENT_CONVERSATION_STATUS_ACTION,
  answerFromAccessGuide,
  AGENT_RESPONSE_ACTION,
  cancelQueuedRequest,
  checkRequestSize,
  CLEAR_THREAD_ACTION,
  connectAgent,
  discardThread,
  findActiveRequest,
  getAccessGuide,
  getAccessScope,
  listChats,
  LOAD_THREAD_ACTION,
  LOCAL_ANSWER_ACTION,
  MESSAGE_AGENT_ACTION,
  messageAgent,
  openChat,
  resetThread,
  sendToQueue,
  setQueuedTiming,
} from './actions';

jest.mock('axios');
jest.mock('@store/tenant/actions', () => ({
  getAccessToken: () => async () => 'user-token',
}));
jest.mock('../agentJobs/api', () => ({
  ...jest.requireActual('../agentJobs/api'),
  agentQueueApi: {
    checkSize: jest.fn(),
    getJobs: jest.fn(),
    updateJob: jest.fn(),
    getThreads: jest.fn(),
    getThreadMessages: jest.fn(),
  },
}));

const mockSocket = {
  connected: false,
  handlers: {} as Record<string, (...args: unknown[]) => void>,
  on: jest.fn((event: string, handler: (...args: unknown[]) => void) => {
    mockSocket.handlers[event] = handler;
  }),
  send: jest.fn(),
  connect: jest.fn(),
  disconnect: jest.fn(),
};
jest.mock('socket.io-client', () => ({ io: jest.fn(() => mockSocket) }));

const mockedGet = axios.get as jest.Mock;
const mockedDelete = axios.delete as jest.Mock;

function createDispatch(state: unknown) {
  const getState = () => state;
  const dispatch = jest.fn((action) => (typeof action === 'function' ? action(dispatch, getState) : action));
  return { dispatch, getState };
}

describe('getAccessScope', () => {
  beforeEach(() => {
    mockedGet.mockReset();
  });

  it("requests the scope from agent-service with the user's token", async () => {
    const scope = { status: 'available', message: 'You can inspect the realm-1 realm in Development (read-only).' };
    mockedGet.mockResolvedValueOnce({ data: scope });
    const { dispatch, getState } = createDispatch({
      config: { serviceUrls: { agentServiceApiUrl: 'https://agent-service.test' } },
    });

    const result = await getAccessScope()(dispatch as never, getState as never);

    expect(mockedGet).toHaveBeenCalledWith('https://agent-service.test/agent/v1/access/scope', {
      headers: { Authorization: 'Bearer user-token' },
    });
    expect(result).toEqual(scope);
  });

  it('falls back to the local agent-service URL', async () => {
    mockedGet.mockResolvedValueOnce({ data: {} });
    const { dispatch, getState } = createDispatch({ config: {} });

    await getAccessScope()(dispatch as never, getState as never);

    expect(mockedGet.mock.calls[0][0]).toBe('http://localhost:3380/agent/v1/access/scope');
  });

  it('propagates request failures to the caller', async () => {
    mockedGet.mockRejectedValueOnce(new Error('Network Error'));
    const { dispatch, getState } = createDispatch({ config: {} });

    await expect(getAccessScope()(dispatch as never, getState as never)).rejects.toThrow('Network Error');
  });
});

const TOKEN_EXPIRY_GUIDE = {
  topic: 'token-expiry',
  title: 'Token expiry',
  markdown:
    '## Token expiry\n\nAccess tokens last 5 minutes by default. Change **Access Token Lifespan** to adjust it.',
};

describe('getAccessGuide', () => {
  beforeEach(() => {
    mockedGet.mockReset();
  });

  it("requests the guide topic from agent-service with the user's token", async () => {
    // Arrange
    mockedGet.mockResolvedValueOnce({ data: TOKEN_EXPIRY_GUIDE });
    const { dispatch, getState } = createDispatch({
      config: { serviceUrls: { agentServiceApiUrl: 'https://agent-service.test' } },
    });

    // Act
    await getAccessGuide('token-expiry')(dispatch as never, getState as never);

    // Assert
    expect(mockedGet).toHaveBeenCalledWith('https://agent-service.test/agent/v1/access/guide/token-expiry', {
      headers: { Authorization: 'Bearer user-token' },
    });
  });

  it('returns the guide section agent-service serves', async () => {
    // Arrange
    mockedGet.mockResolvedValueOnce({ data: TOKEN_EXPIRY_GUIDE });
    const { dispatch, getState } = createDispatch({
      config: { serviceUrls: { agentServiceApiUrl: 'https://agent-service.test' } },
    });

    // Act
    const guide = await getAccessGuide('token-expiry')(dispatch as never, getState as never);

    // Assert
    expect(guide).toEqual(TOKEN_EXPIRY_GUIDE);
  });

  it('falls back to the local agent-service URL', async () => {
    // Arrange
    mockedGet.mockResolvedValueOnce({ data: TOKEN_EXPIRY_GUIDE });
    const { dispatch, getState } = createDispatch({ config: {} });

    // Act
    await getAccessGuide('disaster-recovery')(dispatch as never, getState as never);

    // Assert
    expect(mockedGet.mock.calls[0][0]).toBe('http://localhost:3380/agent/v1/access/guide/disaster-recovery');
  });

  it('propagates request failures to the caller', async () => {
    // Arrange
    mockedGet.mockRejectedValueOnce(new Error('Network Error'));
    const { dispatch, getState } = createDispatch({ config: {} });

    // Act
    const guide = getAccessGuide('token-expiry')(dispatch as never, getState as never);

    // Assert
    await expect(guide).rejects.toThrow('Network Error');
  });
});

describe('addLocalAnswer', () => {
  const question = [{ type: 'text' as const, text: 'Why is my token expiring too quickly?' }];

  it('adds the question as a user message of the thread', () => {
    // Act
    const action = addLocalAnswer('thread-1', question, TOKEN_EXPIRY_GUIDE.markdown, ACCESS_GUIDE_CAPTION);

    // Assert
    expect(action.question).toEqual({ id: expect.any(String), threadId: 'thread-1', from: 'user', content: question });
  });

  it('adds the answer as a finished agent reply with its caption', () => {
    // Act
    const action = addLocalAnswer('thread-1', question, TOKEN_EXPIRY_GUIDE.markdown, ACCESS_GUIDE_CAPTION);

    // Assert
    expect(action.answer).toEqual({
      id: expect.any(String),
      threadId: 'thread-1',
      from: 'agent',
      content: TOKEN_EXPIRY_GUIDE.markdown,
      caption: 'From the Access Service guide (no AI used)',
      streaming: false,
      toolCalls: [],
    });
  });

  it('gives the question and the answer their own IDs', () => {
    // Act
    const action = addLocalAnswer('thread-1', question, TOKEN_EXPIRY_GUIDE.markdown, ACCESS_GUIDE_CAPTION);

    // Assert
    expect(action.question.id).not.toBe(action.answer.id);
  });

  it('is a local answer action for the thread', () => {
    // Act
    const action = addLocalAnswer('thread-1', question, TOKEN_EXPIRY_GUIDE.markdown, ACCESS_GUIDE_CAPTION);

    // Assert
    expect(action).toMatchObject({ type: LOCAL_ANSWER_ACTION, threadId: 'thread-1' });
  });
});

describe('answerFromAccessGuide', () => {
  const question = [{ type: 'text' as const, text: 'Why is my token expiring too quickly?' }];
  const context = { agentContext: { context: 'tokens', subtopic: 'token-expiry', agent: 'AccessServiceAgent' } };
  const state = {
    config: { serviceUrls: { agentServiceApiUrl: 'https://agent-service.test' } },
    agent: { threads: { 'thread-1': { id: 'thread-1', agent: 'AccessServiceAgent' } } },
  };

  function messageAgentDispatches(dispatch: jest.Mock) {
    return dispatch.mock.calls.filter(([action]) => action?.type === MESSAGE_AGENT_ACTION);
  }

  beforeEach(async () => {
    mockedGet.mockReset();
    mockSocket.send.mockClear();
    mockSocket.connected = true;
    const { dispatch, getState } = createDispatch(state);
    await connectAgent()(dispatch as never, getState as never);
  });

  it('reads the guide topic the question is about', async () => {
    // Arrange
    mockedGet.mockResolvedValueOnce({ data: TOKEN_EXPIRY_GUIDE });
    const { dispatch, getState } = createDispatch(state);

    // Act
    await answerFromAccessGuide('thread-1', 'token-expiry', context, question)(dispatch as never, getState as never);

    // Assert
    expect(mockedGet.mock.calls[0][0]).toBe('https://agent-service.test/agent/v1/access/guide/token-expiry');
  });

  it('adds the question and the guide section to the chat, captioned as answered without AI', async () => {
    // Arrange
    mockedGet.mockResolvedValueOnce({ data: TOKEN_EXPIRY_GUIDE });
    const { dispatch, getState } = createDispatch(state);

    // Act
    await answerFromAccessGuide('thread-1', 'token-expiry', context, question)(dispatch as never, getState as never);

    // Assert
    expect(dispatch).toHaveBeenCalledWith({
      type: LOCAL_ANSWER_ACTION,
      threadId: 'thread-1',
      question: expect.objectContaining({ threadId: 'thread-1', from: 'user', content: question }),
      answer: expect.objectContaining({
        threadId: 'thread-1',
        from: 'agent',
        content: TOKEN_EXPIRY_GUIDE.markdown,
        caption: ACCESS_GUIDE_CAPTION,
      }),
    });
  });

  it('does not add the question to the agent conversation when the guide answers it', async () => {
    // Arrange
    mockedGet.mockResolvedValueOnce({ data: TOKEN_EXPIRY_GUIDE });
    const { dispatch, getState } = createDispatch(state);

    // Act
    await answerFromAccessGuide('thread-1', 'token-expiry', context, question)(dispatch as never, getState as never);

    // Assert
    expect(messageAgentDispatches(dispatch)).toEqual([]);
  });

  it('does not send anything to the agent when the guide answers the question', async () => {
    // Arrange
    mockedGet.mockResolvedValueOnce({ data: TOKEN_EXPIRY_GUIDE });
    const { dispatch, getState } = createDispatch(state);

    // Act
    await answerFromAccessGuide('thread-1', 'token-expiry', context, question)(dispatch as never, getState as never);

    // Assert
    expect(mockSocket.send).not.toHaveBeenCalled();
  });

  it('asks the agent instead when the guide cannot be read', async () => {
    // Arrange
    mockedGet.mockRejectedValueOnce(new Error('Request failed with status code 503'));
    const { dispatch, getState } = createDispatch(state);

    // Act
    await answerFromAccessGuide('thread-1', 'token-expiry', context, question)(dispatch as never, getState as never);

    // Assert
    expect(dispatch).toHaveBeenCalledWith(
      expect.objectContaining({ type: MESSAGE_AGENT_ACTION, threadId: 'thread-1', context, content: question }),
    );
  });

  it('sends the question to the Access Service agent when the guide cannot be read', async () => {
    // Arrange
    mockedGet.mockRejectedValueOnce(new Error('Request failed with status code 503'));
    const { dispatch, getState } = createDispatch(state);

    // Act
    await answerFromAccessGuide('thread-1', 'token-expiry', context, question)(dispatch as never, getState as never);

    // Assert
    expect(mockSocket.send).toHaveBeenCalledWith(
      expect.objectContaining({ threadId: 'thread-1', agent: 'AccessServiceAgent', context, content: question }),
    );
  });

  it('adds no local answer when the guide cannot be read', async () => {
    // Arrange
    mockedGet.mockRejectedValueOnce(new Error('Network Error'));
    const { dispatch, getState } = createDispatch(state);

    // Act
    await answerFromAccessGuide('thread-1', 'token-expiry', context, question)(dispatch as never, getState as never);

    // Assert
    expect(dispatch).not.toHaveBeenCalledWith(expect.objectContaining({ type: LOCAL_ANSWER_ACTION }));
  });

  it('does not surface the failed guide read to the caller', async () => {
    // Arrange
    mockedGet.mockRejectedValueOnce(new Error('Network Error'));
    const { dispatch, getState } = createDispatch(state);

    // Act
    const answered = answerFromAccessGuide(
      'thread-1',
      'token-expiry',
      context,
      question,
    )(dispatch as never, getState as never);

    // Assert
    await expect(answered).resolves.toBeUndefined();
  });
});

describe('discardThread', () => {
  const agentState = {
    threads: {
      'thread-1': { id: 'thread-1', agent: 'AccessServiceAgent' },
      'thread-2': { id: 'thread-2', agent: 'AccessServiceAgent' },
    },
  };
  const state = { config: { serviceUrls: { agentServiceApiUrl: 'https://agent-service.test' } }, agent: agentState };

  beforeEach(() => {
    mockedDelete.mockReset().mockResolvedValue({ data: { deleted: true } });
    mockSocket.send.mockClear();
  });

  it('clears the thread and deletes it on the server with the user token', async () => {
    const { dispatch, getState } = createDispatch(state);

    await discardThread('thread-1', { deleteOnServer: true })(dispatch as never, getState as never);

    expect(dispatch).toHaveBeenCalledWith({ type: CLEAR_THREAD_ACTION, threadId: 'thread-1' });
    expect(mockedDelete).toHaveBeenCalledWith(
      'https://agent-service.test/agent/v1/agents/AccessServiceAgent/threads/thread-1',
      { headers: { Authorization: 'Bearer user-token' } },
    );
  });

  it('only clears the thread when it should be left to expire on the server', async () => {
    const { dispatch, getState } = createDispatch(state);

    await discardThread('thread-1', { deleteOnServer: false })(dispatch as never, getState as never);

    expect(dispatch).toHaveBeenCalledWith({ type: CLEAR_THREAD_ACTION, threadId: 'thread-1' });
    expect(mockedDelete).not.toHaveBeenCalled();
  });

  it('does not call the server for a thread it does not know', async () => {
    const { dispatch, getState } = createDispatch(state);

    await discardThread('unknown', { deleteOnServer: true })(dispatch as never, getState as never);

    expect(dispatch).toHaveBeenCalledWith({ type: CLEAR_THREAD_ACTION, threadId: 'unknown' });
    expect(mockedDelete).not.toHaveBeenCalled();
  });

  it('still clears the thread when the server cannot delete it', async () => {
    mockedDelete.mockRejectedValueOnce(new Error('Network Error'));
    const { dispatch, getState } = createDispatch(state);

    await expect(
      discardThread('thread-1', { deleteOnServer: true })(dispatch as never, getState as never),
    ).resolves.toBeUndefined();
    expect(dispatch).toHaveBeenCalledWith({ type: CLEAR_THREAD_ACTION, threadId: 'thread-1' });
  });

  it('drops messages for the thread that are still waiting to be sent', async () => {
    const { dispatch, getState } = createDispatch(state);
    mockSocket.connected = false;
    await connectAgent()(dispatch as never, getState as never);
    messageAgent('thread-1', {}, [{ type: 'text', text: 'Old question' }])(dispatch as never, getState as never);
    messageAgent('thread-2', {}, [{ type: 'text', text: 'Other question' }])(dispatch as never, getState as never);

    await discardThread('thread-1', { deleteOnServer: false })(dispatch as never, getState as never);
    mockSocket.connected = true;
    mockSocket.handlers.connect();

    expect(mockSocket.send).toHaveBeenCalledTimes(1);
    expect(mockSocket.send).toHaveBeenCalledWith(expect.objectContaining({ threadId: 'thread-2' }));
  });
});

describe('conversation status from agent-service', () => {
  const state = {
    config: { serviceUrls: { agentServiceApiUrl: 'https://agent-service.test' } },
    agent: { threads: {} },
  };

  it('stores the status with the message limit of a notice', async () => {
    // Arrange
    const { dispatch, getState } = createDispatch(state);
    await connectAgent()(dispatch as never, getState as never);

    // Act
    mockSocket.handlers['conversation-status']({
      agent: 'formGenerationAgent',
      threadId: 'thread-1',
      contextTokens: 13600,
      contextWindowTokens: 256000,
      state: 'notice',
      reason: 'older-messages-dropped',
      messageLimit: 20,
    });

    // Assert
    expect(dispatch).toHaveBeenCalledWith({
      type: AGENT_CONVERSATION_STATUS_ACTION,
      threadId: 'thread-1',
      status: {
        contextTokens: 13600,
        contextWindowTokens: 256000,
        state: 'notice',
        reason: 'older-messages-dropped',
        messageLimit: 20,
      },
    });
  });
});

describe('resetThread', () => {
  const question = {
    id: 'question-1',
    threadId: 'thread-1',
    from: 'user',
    content: [{ type: 'text', text: 'Which clients?' }],
  };
  const reply = {
    id: 'reply-1',
    threadId: 'thread-1',
    from: 'agent',
    content: 'Three clients.',
    streaming: false,
    toolCalls: [],
  };

  function stateWith(lastReply: Record<string, unknown> | undefined) {
    const messages = lastReply ? { 'question-1': question, 'reply-1': lastReply } : { 'question-1': question };
    return {
      config: { serviceUrls: { agentServiceApiUrl: 'https://agent-service.test' } },
      agent: {
        threads: { 'thread-1': { id: 'thread-1', agent: 'AccessServiceAgent' } },
        threadMessages: { 'thread-1': Object.keys(messages) },
        messages,
      },
    };
  }

  beforeEach(() => {
    mockedDelete.mockReset().mockResolvedValue({ data: { deleted: true } });
  });

  it('deletes the thread on the server once the reply has finished', async () => {
    // Arrange
    const { dispatch, getState } = createDispatch(stateWith(reply));

    // Act
    await resetThread('thread-1')(dispatch as never, getState as never);

    // Assert
    expect(mockedDelete).toHaveBeenCalledWith(
      'https://agent-service.test/agent/v1/agents/AccessServiceAgent/threads/thread-1',
      expect.anything(),
    );
  });

  it('leaves the thread to expire on the server while a reply is still in progress', async () => {
    // Arrange
    const { dispatch, getState } = createDispatch(stateWith({ ...reply, streaming: true }));

    // Act
    await resetThread('thread-1')(dispatch as never, getState as never);

    // Assert
    expect(dispatch).toHaveBeenCalledWith({ type: CLEAR_THREAD_ACTION, threadId: 'thread-1' });
    expect(mockedDelete).not.toHaveBeenCalled();
  });

  it('leaves the thread to expire on the server when a reply was cut off by a reconnect', async () => {
    // Arrange
    const { dispatch, getState } = createDispatch(stateWith({ ...reply, interrupted: true }));

    // Act
    await resetThread('thread-1')(dispatch as never, getState as never);

    // Assert
    expect(mockedDelete).not.toHaveBeenCalled();
  });

  it('leaves the thread to expire on the server while the question has no reply yet', async () => {
    // Arrange
    const { dispatch, getState } = createDispatch(stateWith(undefined));

    // Act
    await resetThread('thread-1')(dispatch as never, getState as never);

    // Assert
    expect(mockedDelete).not.toHaveBeenCalled();
  });

  it('keeps the thread on the server when a request queued from it still uses it', async () => {
    // Arrange
    const queuedReply = {
      ...reply,
      content: '',
      queued: { job: { id: 'job-form-build-1', status: 'queued', timing: 'soon' }, reason: 'This form has 12 pages.' },
    };
    const { dispatch, getState } = createDispatch(stateWith(queuedReply));

    // Act
    await resetThread('thread-1')(dispatch as never, getState as never);

    // Assert
    expect(mockedDelete).not.toHaveBeenCalled();
  });

  it('still clears a chat with a queued request from the store', async () => {
    // Arrange
    const queuedReply = {
      ...reply,
      content: '',
      queued: { job: { id: 'job-form-build-1', status: 'done', timing: 'soon' } },
    };
    const { dispatch, getState } = createDispatch(stateWith(queuedReply));

    // Act
    await resetThread('thread-1')(dispatch as never, getState as never);

    // Assert
    expect(dispatch).toHaveBeenCalledWith({ type: CLEAR_THREAD_ACTION, threadId: 'thread-1' });
  });
});

const FORM_ID = 'benefits-application';

const formBuild: AgentJobView = {
  id: 'job-form-build-1',
  agentId: 'formGenerationAgent',
  agentName: 'Form AI',
  threadId: 'thread-1',
  title: 'Build a benefits application form from the attached guide',
  target: { type: 'form', id: FORM_ID, name: 'Benefits application' },
  status: 'queued',
  timing: 'soon',
  position: 1,
  estimatedStart: '2026-11-23T21:40:00.000Z',
  estimateTokens: 180000,
  tokensUsed: 0,
  user: { id: 'user-jordan', name: 'Jordan Lee' },
  createdAt: '2026-11-23T21:05:00.000Z',
  expiresAt: '2026-12-07T21:05:00.000Z',
};

const formContext = { formDefinitionId: FORM_ID, targetName: 'Benefits application' };
const buildRequest: UserContent = [
  { type: 'text', text: 'Build a benefits application form from the attached guide.' },
  { type: 'file', data: 'urn:ads:platform:file-service:v1:/files/benefits-guide' },
];

const queueApi = jest.mocked(agentQueueApi);

function resetQueueApi() {
  Object.values(queueApi).forEach((call) => (call as jest.Mock).mockReset());
}

describe('checkRequestSize', () => {
  afterEach(resetQueueApi);

  it('asks agent-service how big the message would be for the agent and context', async () => {
    // Arrange
    queueApi.checkSize.mockResolvedValueOnce({ size: 'big', queueable: true, estimateTokens: 180000 });
    const { dispatch, getState } = createDispatch({});

    // Act
    await checkRequestSize('formGenerationAgent', buildRequest, formContext)(dispatch as never, getState as never);

    // Assert
    expect(queueApi.checkSize).toHaveBeenCalledWith(
      dispatch,
      getState,
      'formGenerationAgent',
      buildRequest,
      formContext,
    );
  });

  it('returns the size agent-service expects', async () => {
    // Arrange
    const size = { size: 'big' as const, queueable: true, estimateTokens: 180000, reason: 'This form has 12 pages.' };
    queueApi.checkSize.mockResolvedValueOnce(size);
    const { dispatch, getState } = createDispatch({});

    // Act
    const result = await checkRequestSize(
      'formGenerationAgent',
      buildRequest,
      formContext,
    )(dispatch as never, getState as never);

    // Assert
    expect(result).toEqual(size);
  });

  it('leaves a failed check to the caller', async () => {
    // Arrange
    queueApi.checkSize.mockRejectedValueOnce(new Error('Request failed with status code 503'));
    const { dispatch, getState } = createDispatch({});

    // Act
    const result = checkRequestSize('formGenerationAgent', buildRequest, formContext)(
      dispatch as never,
      getState as never,
    );

    // Assert
    await expect(result).rejects.toThrow('Request failed with status code 503');
  });
});

describe('setQueuedTiming', () => {
  afterEach(resetQueueApi);

  test.each([
    ['soon', 'run-soon'],
    ['tonight', 'run-tonight'],
  ] as const)('asks agent-service to run the request %s with the %s operation', async (timing, operation) => {
    // Arrange
    queueApi.updateJob.mockResolvedValueOnce({ ...formBuild, timing });
    const { dispatch, getState } = createDispatch({});

    // Act
    await setQueuedTiming('job-form-build-1', timing)(dispatch as never, getState as never);

    // Assert
    expect(queueApi.updateJob).toHaveBeenCalledWith(dispatch, getState, 'job-form-build-1', operation);
  });

  it('shows the request with the timing agent-service answers with', async () => {
    // Arrange
    const tonight: AgentJobView = { ...formBuild, timing: 'tonight', estimatedStart: '2026-11-24T02:00:00.000Z' };
    queueApi.updateJob.mockResolvedValueOnce(tonight);
    const { dispatch, getState } = createDispatch({});

    // Act
    await setQueuedTiming('job-form-build-1', 'tonight')(dispatch as never, getState as never);

    // Assert
    expect(dispatch).toHaveBeenCalledWith(jobUpdated(tonight));
  });

  it('tells the user when the timing could not be changed', async () => {
    // Arrange
    const error = new Error('Request failed with status code 409');
    queueApi.updateJob.mockRejectedValueOnce(error);
    const { dispatch, getState } = createDispatch({});

    // Act
    const changed = await setQueuedTiming('job-form-build-1', 'tonight')(dispatch as never, getState as never);

    // Assert
    expect(dispatch).toHaveBeenCalledWith(ErrorNotification({ message: "Couldn't change when the request runs", error }));
    expect(changed).toBe(false);
  });
});

describe('cancelQueuedRequest', () => {
  afterEach(resetQueueApi);

  it('asks agent-service to cancel the request', async () => {
    // Arrange
    queueApi.updateJob.mockResolvedValueOnce({ ...formBuild, status: 'cancelled' });
    const { dispatch, getState } = createDispatch({});

    // Act
    await cancelQueuedRequest('job-form-build-1')(dispatch as never, getState as never);

    // Assert
    expect(queueApi.updateJob).toHaveBeenCalledWith(dispatch, getState, 'job-form-build-1', 'cancel');
  });

  it('shows the cancelled request', async () => {
    // Arrange
    const cancelled: AgentJobView = { ...formBuild, status: 'cancelled', finishedAt: '2026-11-23T21:10:00.000Z' };
    queueApi.updateJob.mockResolvedValueOnce(cancelled);
    const { dispatch, getState } = createDispatch({});

    // Act
    await cancelQueuedRequest('job-form-build-1')(dispatch as never, getState as never);

    // Assert
    expect(dispatch).toHaveBeenCalledWith(jobUpdated(cancelled));
  });

  it('tells the user when the request could not be cancelled', async () => {
    // Arrange
    const error = new Error('Request failed with status code 404');
    queueApi.updateJob.mockRejectedValueOnce(error);
    const { dispatch, getState } = createDispatch({});

    // Act
    await cancelQueuedRequest('job-form-build-1')(dispatch as never, getState as never);

    // Assert
    expect(dispatch).toHaveBeenCalledWith(ErrorNotification({ message: "Couldn't cancel the request", error }));
  });

  it('reports a failed cancel to the caller without throwing', async () => {
    // Arrange
    queueApi.updateJob.mockRejectedValueOnce(new Error('Network Error'));
    const { dispatch, getState } = createDispatch({});

    // Act
    const cancelled = cancelQueuedRequest('job-form-build-1')(dispatch as never, getState as never);

    // Assert
    await expect(cancelled).resolves.toBe(false);
  });

  it('shows no request update when the cancel failed', async () => {
    // Arrange
    queueApi.updateJob.mockRejectedValueOnce(new Error('Network Error'));
    const { dispatch, getState } = createDispatch({});

    // Act
    await cancelQueuedRequest('job-form-build-1')(dispatch as never, getState as never);

    // Assert
    expect(dispatch).not.toHaveBeenCalledWith(expect.objectContaining({ type: jobUpdated(formBuild).type }));
  });
});

describe('findActiveRequest', () => {
  afterEach(resetQueueApi);

  it('asks for the newest request waiting or running for the form', async () => {
    // Arrange
    queueApi.getJobs.mockResolvedValueOnce({ results: [], page: { size: 0 } });
    const { dispatch, getState } = createDispatch({});

    // Act
    await findActiveRequest(FORM_ID)(dispatch as never, getState as never);

    // Assert
    expect(queueApi.getJobs).toHaveBeenCalledWith(dispatch, getState, {
      targetId: FORM_ID,
      status: ['queued', 'running'],
      top: 1,
    });
  });

  it('returns the request waiting or running for the form', async () => {
    // Arrange
    queueApi.getJobs.mockResolvedValueOnce({ results: [formBuild], page: { size: 1 } });
    const { dispatch, getState } = createDispatch({});

    // Act
    const active = await findActiveRequest(FORM_ID)(dispatch as never, getState as never);

    // Assert
    expect(active).toBe(formBuild);
  });

  it('returns nothing when no request is waiting or running for the form', async () => {
    // Arrange
    queueApi.getJobs.mockResolvedValueOnce({ results: [], page: { size: 0 } });
    const { dispatch, getState } = createDispatch({});

    // Act
    const active = await findActiveRequest(FORM_ID)(dispatch as never, getState as never);

    // Assert
    expect(active).toBeUndefined();
  });

  it('leaves a failed lookup to the caller', async () => {
    // Arrange
    queueApi.getJobs.mockRejectedValueOnce(new Error('Network Error'));
    const { dispatch, getState } = createDispatch({});

    // Act
    const active = findActiveRequest(FORM_ID)(dispatch as never, getState as never);

    // Assert
    await expect(active).rejects.toThrow('Network Error');
  });
});

describe('listChats', () => {
  afterEach(resetQueueApi);

  const chats: ThreadSummary[] = [
    { threadId: 'thread-2', title: 'Add a dependants page', targetId: FORM_ID, updatedAt: '2026-11-23T20:00:00.000Z' },
    {
      threadId: 'thread-1',
      title: 'Build a benefits application form',
      targetId: FORM_ID,
      updatedAt: '2026-11-22T15:22:00.000Z',
      jobId: 'job-form-build-1',
      jobStatus: 'done',
    },
  ];

  it("asks for the user's chats with the agent about the form", async () => {
    // Arrange
    queueApi.getThreads.mockResolvedValueOnce({ results: chats });
    const { dispatch, getState } = createDispatch({});

    // Act
    await listChats('formGenerationAgent', FORM_ID)(dispatch as never, getState as never);

    // Assert
    expect(queueApi.getThreads).toHaveBeenCalledWith(dispatch, getState, 'formGenerationAgent', FORM_ID);
  });

  it('returns the chats agent-service lists', async () => {
    // Arrange
    queueApi.getThreads.mockResolvedValueOnce({ results: chats });
    const { dispatch, getState } = createDispatch({});

    // Act
    const result = await listChats('formGenerationAgent', FORM_ID)(dispatch as never, getState as never);

    // Assert
    expect(result).toEqual(chats);
  });
});

describe('openChat', () => {
  afterEach(resetQueueApi);

  const history: ThreadMessage[] = [
    {
      id: 'earlier-question-1',
      role: 'user',
      createdAt: '2026-11-22T15:20:00.000Z',
      text: 'Add a dependants page.',
      files: [],
      toolCalls: [],
    },
    {
      id: 'earlier-reply-1',
      role: 'agent',
      createdAt: '2026-11-22T15:22:00.000Z',
      text: 'Added a dependants page after the applicant page.',
      files: [],
      toolCalls: [],
    },
  ];
  const chatMessages = [
    {
      id: 'earlier-question-1',
      threadId: 'thread-2',
      from: 'user',
      content: [{ type: 'text', text: 'Add a dependants page.' }],
    },
    {
      id: 'earlier-reply-1',
      threadId: 'thread-2',
      from: 'agent',
      content: 'Added a dependants page after the applicant page.',
      streaming: false,
      toolCalls: [],
    },
  ];

  it('reads the saved messages of the chat', async () => {
    // Arrange
    queueApi.getThreadMessages.mockResolvedValueOnce({ messages: history });
    const { dispatch, getState } = createDispatch({});

    // Act
    await openChat('formGenerationAgent', 'thread-2')(dispatch as never, getState as never);

    // Assert
    expect(queueApi.getThreadMessages).toHaveBeenCalledWith(dispatch, getState, 'formGenerationAgent', 'thread-2');
  });

  it('loads the chat into the store as the messages of its thread', async () => {
    // Arrange
    queueApi.getThreadMessages.mockResolvedValueOnce({ messages: history });
    const { dispatch, getState } = createDispatch({});

    // Act
    await openChat('formGenerationAgent', 'thread-2')(dispatch as never, getState as never);

    // Assert
    expect(dispatch).toHaveBeenCalledWith({
      type: LOAD_THREAD_ACTION,
      threadId: 'thread-2',
      agent: 'formGenerationAgent',
      messages: chatMessages,
    });
  });

  it('returns the messages as the chat shows them', async () => {
    // Arrange
    queueApi.getThreadMessages.mockResolvedValueOnce({ messages: history });
    const { dispatch, getState } = createDispatch({});

    // Act
    const messages = await openChat('formGenerationAgent', 'thread-2')(dispatch as never, getState as never);

    // Assert
    expect(messages).toEqual(chatMessages);
  });

  it('leaves a failed read to the caller', async () => {
    // Arrange
    queueApi.getThreadMessages.mockRejectedValueOnce(new Error('Request failed with status code 404'));
    const { dispatch, getState } = createDispatch({});

    // Act
    const opened = openChat('formGenerationAgent', 'thread-2')(dispatch as never, getState as never);

    // Assert
    await expect(opened).rejects.toThrow('Request failed with status code 404');
  });

  it('leaves the store alone when the chat cannot be read', async () => {
    // Arrange
    queueApi.getThreadMessages.mockRejectedValueOnce(new Error('Request failed with status code 404'));
    const { dispatch, getState } = createDispatch({});

    // Act
    await openChat('formGenerationAgent', 'thread-2')(dispatch as never, getState as never).catch(() => undefined);

    // Assert
    expect(dispatch).not.toHaveBeenCalled();
  });
});

describe('messageAgent and the request queue', () => {
  const state = {
    config: { serviceUrls: { agentServiceApiUrl: 'https://agent-service.test' } },
    agent: {
      threads: { 'thread-1': { id: 'thread-1', agent: 'formGenerationAgent' } },
      messages: {
        'question-1': { id: 'question-1', threadId: 'thread-1', from: 'user', content: buildRequest },
        'busy-reply-1': {
          id: 'busy-reply-1',
          threadId: 'thread-1',
          from: 'agent',
          content: '',
          streaming: false,
          toolCalls: [],
          errors: [{ type: 'error', code: 'RATE_LIMITED', message: 'The AI service is busy right now.' }],
        },
      },
    },
  };

  function sentPayload() {
    return mockSocket.send.mock.calls[0][0];
  }

  beforeEach(async () => {
    mockSocket.send.mockClear();
    mockSocket.connected = true;
    const { dispatch, getState } = createDispatch(state);
    await connectAgent()(dispatch as never, getState as never);
  });

  it('sends a message without a queue timing to be answered now', async () => {
    // Arrange
    const { dispatch, getState } = createDispatch(state);

    // Act
    await messageAgent('thread-1', formContext, buildRequest)(dispatch as never, getState as never);

    // Assert
    expect(sentPayload()).toEqual({
      threadId: 'thread-1',
      messageId: expect.any(String),
      agent: 'formGenerationAgent',
      content: buildRequest,
      context: formContext,
      rawChunks: true,
    });
  });

  it('sends a message with a queue timing straight to the queue', async () => {
    // Arrange
    const { dispatch, getState } = createDispatch(state);

    // Act
    await messageAgent('thread-1', formContext, buildRequest, { queue: 'tonight' })(
      dispatch as never,
      getState as never,
    );

    // Assert
    expect(sentPayload()).toEqual({
      threadId: 'thread-1',
      messageId: expect.any(String),
      agent: 'formGenerationAgent',
      content: buildRequest,
      context: formContext,
      queue: 'tonight',
      rawChunks: true,
    });
  });

  test.each([
    ['no options are given', undefined],
    ['no queue timing is chosen', {}],
  ])('leaves the queue timing out of the message when %s', async (_case, options) => {
    // Arrange
    const { dispatch, getState } = createDispatch(state);

    // Act
    await messageAgent('thread-1', formContext, buildRequest, options)(dispatch as never, getState as never);

    // Assert
    expect(sentPayload()).not.toHaveProperty('queue');
  });

  it('adds a message sent to the queue to the chat like any other', async () => {
    // Arrange
    const { dispatch, getState } = createDispatch(state);

    // Act
    await messageAgent('thread-1', formContext, buildRequest, { queue: 'soon' })(dispatch as never, getState as never);

    // Assert
    expect(dispatch).toHaveBeenCalledWith({
      type: MESSAGE_AGENT_ACTION,
      threadId: 'thread-1',
      messageId: sentPayload().messageId,
      content: buildRequest,
      context: formContext,
    });
  });

  it('keeps the queue timing of a message sent while briefly disconnected', async () => {
    // Arrange
    const { dispatch, getState } = createDispatch(state);
    mockSocket.connected = false;
    await messageAgent('thread-1', formContext, buildRequest, { queue: 'tonight' })(
      dispatch as never,
      getState as never,
    );

    // Act
    mockSocket.connected = true;
    mockSocket.handlers.connect();

    // Assert
    expect(sentPayload()).toMatchObject({ threadId: 'thread-1', queue: 'tonight', rawChunks: true });
  });

  it('sends a question the busy AI service could not answer again, to run as soon as there is room', async () => {
    // Arrange
    const { dispatch, getState } = createDispatch(state);

    // Act
    await sendToQueue('thread-1', 'question-1', formContext)(dispatch as never, getState as never);

    // Assert
    expect(sentPayload()).toMatchObject({
      threadId: 'thread-1',
      agent: 'formGenerationAgent',
      content: buildRequest,
      context: formContext,
      queue: 'soon',
    });
  });

  it('sends the queued question as a new message', async () => {
    // Arrange
    const { dispatch, getState } = createDispatch(state);

    // Act
    await sendToQueue('thread-1', 'question-1', formContext)(dispatch as never, getState as never);

    // Assert
    expect(sentPayload().messageId).not.toBe('question-1');
  });

  test.each([
    ['an agent reply', 'busy-reply-1'],
    ['a message the store no longer holds', 'question-cleared'],
  ])('sends nothing to the queue for %s', async (_case, messageId) => {
    // Arrange
    const { dispatch, getState } = createDispatch(state);

    // Act
    await sendToQueue('thread-1', messageId, formContext)(dispatch as never, getState as never);

    // Assert
    expect(mockSocket.send).not.toHaveBeenCalled();
  });
});

describe('request updates from agent-service', () => {
  it('passes an update about one of the user’s requests on to the store', async () => {
    // Arrange
    const { dispatch, getState } = createDispatch({ config: {}, agent: { threads: {} } });
    await connectAgent()(dispatch as never, getState as never);
    const running: AgentJobView = { ...formBuild, status: 'running', startedAt: '2026-11-23T21:41:00.000Z' };

    // Act
    mockSocket.handlers['job-update'](running);

    // Assert
    expect(dispatch).toHaveBeenCalledWith(jobUpdated(running));
  });

  it('applies the queued reply before a newer update that arrives in the same frame', async () => {
    // Arrange
    const { dispatch, getState } = createDispatch({ config: {}, agent: { threads: {} } });
    await connectAgent()(dispatch as never, getState as never);
    const queuedChunk = { type: 'queued', payload: { ...formBuild, reason: 'Big.' } };
    const running: AgentJobView = { ...formBuild, status: 'running', startedAt: '2026-11-23T21:41:00.000Z' };

    // Act
    mockSocket.handlers['stream']({ threadId: 'thread-1', messageId: 'reply-1', chunk: queuedChunk, done: true });
    mockSocket.handlers['job-update'](running);

    // Assert
    const types = dispatch.mock.calls.map(([action]) => action?.type);
    expect(types.indexOf(AGENT_RESPONSE_ACTION)).toBeGreaterThanOrEqual(0);
    expect(types.indexOf(AGENT_RESPONSE_ACTION)).toBeLessThan(types.lastIndexOf(jobUpdated(running).type));
  });
});
