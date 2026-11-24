import {
  AGENT_CONVERSATION_STATUS_ACTION,
  AGENT_RESPONSE_ACTION,
  AgentActionTypes,
  CLEAR_THREAD_ACTION,
  CONNECT_AGENT_SUCCESS_ACTION,
  LOAD_THREAD_ACTION,
  LOCAL_ANSWER_ACTION,
  MESSAGE_AGENT_ACTION,
  START_THREAD_ACTION,
} from './actions';
import reducer from './reducers';
import { AgentMessage, Message, UserMessage } from '@core-services/app-common';
import { AgentState } from './model';
import { jobUpdated } from '../agentJobs/api';
import type { AgentJobView } from '../agentJobs/model';

const THREAD_ID = 'thread-1';
const MESSAGE_ID = 'message-1';

function responseAction(chunk: unknown, done = false): AgentActionTypes {
  return {
    type: AGENT_RESPONSE_ACTION,
    threadId: THREAD_ID,
    messageId: MESSAGE_ID,
    chunk,
    done,
  } as AgentActionTypes;
}

type ReducerAction = Parameters<typeof reducer>[1];

function reduceAll(actions: ReducerAction[]): AgentState {
  const started = [
    { type: START_THREAD_ACTION, threadId: THREAD_ID, agent: 'formGenerationAgent' },
    { type: MESSAGE_AGENT_ACTION, threadId: THREAD_ID, messageId: 'user-1', context: {}, content: 'build a form' },
  ].reduce<AgentState>((state, action) => reducer(state, action as AgentActionTypes), undefined);

  return actions.reduce<AgentState>((state, action) => reducer(state, action), started);
}

describe('agent reducer response chunks', () => {
  it('keeps the tool call args when the result chunk omits them', () => {
    const state = reduceAll([
      responseAction({ type: 'tool-call', payload: { toolCallId: 'call-1', toolName: 'increment-form-schema' } }),
      responseAction({
        type: 'tool-result',
        payload: {
          toolCallId: 'call-1',
          toolName: 'increment-form-schema',
          args: { incrementIndex: 1 },
          result: { success: true },
        },
      }),
      responseAction({
        type: 'tool-result',
        payload: { toolCallId: 'call-1', toolName: 'increment-form-schema', result: { success: true } },
      }),
    ]);

    const message = state.messages[MESSAGE_ID] as AgentMessage;
    expect(message.toolCalls[0].args).toEqual({ incrementIndex: 1 });
    expect(message.toolCalls[0].result).toEqual({ success: true });
  });

  it('falls back to a readable message when the error chunk has none', () => {
    const state = reduceAll([responseAction({ type: 'error', payload: {} }, true)]);

    const message = state.messages[MESSAGE_ID] as AgentMessage;
    expect(message.errors[0].message).toContain('already saved is in the editor');
  });

  it('keeps the mapped stream error message and code', () => {
    const state = reduceAll([
      responseAction({ type: 'error', payload: { code: 'INCREMENT_STOPPED', message: 'Generation stopped.' } }, true),
    ]);

    const message = state.messages[MESSAGE_ID] as AgentMessage;
    expect(message.errors[0].message).toBe('Generation stopped.');
    expect(message.errors[0].code).toBe('INCREMENT_STOPPED');
    expect(message.errors[0].details).toBeUndefined();
  });

  it('shows the reply waiting for the AI service limit until it carries on', () => {
    const waiting = reduceAll([responseAction({ type: 'model-waiting', payload: { waitMs: 30000 } })]);
    const resumed = reduceAll([
      responseAction({ type: 'model-waiting', payload: { waitMs: 30000 } }),
      responseAction({ type: 'model-resumed', payload: {} }),
    ]);

    expect((waiting.messages[MESSAGE_ID] as AgentMessage).waitingMs).toBe(30000);
    expect((resumed.messages[MESSAGE_ID] as AgentMessage).waitingMs).toBeUndefined();
  });

  it('stops showing the wait when the reply sends anything else', () => {
    const state = reduceAll([
      responseAction({ type: 'model-waiting', payload: { waitMs: 30000 } }),
      responseAction({ type: 'text-delta', payload: { text: 'Building your form.' } }),
    ]);

    const message = state.messages[MESSAGE_ID] as AgentMessage;
    expect(message.waitingMs).toBeUndefined();
    expect(message.content).toBe('Building your form.');
  });
});

describe('agent reducer reconnect', () => {
  const reconnect = { type: CONNECT_AGENT_SUCCESS_ACTION } as AgentActionTypes;

  it('completes a reply cut off by a reconnect and marks it interrupted', () => {
    const state = reduceAll([responseAction({ type: 'text-delta', payload: { text: 'Partial' } }), reconnect]);

    expect(state.messages[MESSAGE_ID]).toMatchObject({ streaming: false, interrupted: true, content: 'Partial' });
    expect(state.connected).toBe(true);
  });

  it('does not mark a reply that finished before the reconnect', () => {
    const state = reduceAll([
      responseAction({ type: 'text-delta', payload: { text: 'Complete' } }),
      responseAction(undefined, true),
      reconnect,
    ]);

    expect(state.messages[MESSAGE_ID]).toMatchObject({ streaming: false, content: 'Complete' });
    expect(state.messages[MESSAGE_ID]).not.toHaveProperty('interrupted');
  });
});

describe('agent reducer usage and conversation status', () => {
  const usage = {
    contextTokens: 36000,
    contextWindowTokens: 256000,
    totalTokens: 111000,
    outputTokens: 1400,
    modelCalls: 3,
  };
  const longStatus = {
    contextTokens: 36000,
    contextWindowTokens: 256000,
    state: 'notice',
    reason: 'summarised',
  } as const;

  function statusAction(threadId = THREAD_ID): AgentActionTypes {
    return { type: AGENT_CONVERSATION_STATUS_ACTION, threadId, status: longStatus };
  }

  it('keeps the usage of a finished reply on the reply', () => {
    // Arrange
    const done = { ...responseAction(undefined, true), usage } as AgentActionTypes;

    // Act
    const state = reduceAll([responseAction({ type: 'text-delta', payload: { text: 'Three clients.' } }), done]);

    // Assert
    expect((state.messages[MESSAGE_ID] as AgentMessage).usage).toEqual(usage);
  });

  it('keeps the conversation status of a thread', () => {
    // Act
    const state = reduceAll([statusAction()]);

    // Assert
    expect(state.conversationStatus[THREAD_ID]).toEqual(longStatus);
  });

  it('ignores the conversation status of a thread it no longer tracks', () => {
    // Act
    const state = reduceAll([statusAction('discarded-thread')]);

    // Assert
    expect(state.conversationStatus['discarded-thread']).toBeUndefined();
  });

  it('drops the conversation status with its thread', () => {
    // Act
    const state = reduceAll([statusAction(), { type: CLEAR_THREAD_ACTION, threadId: THREAD_ID } as AgentActionTypes]);

    // Assert
    expect(state.conversationStatus[THREAD_ID]).toBeUndefined();
  });
});

describe('agent reducer local answers', () => {
  const question: UserMessage = {
    id: 'guide-question-1',
    threadId: THREAD_ID,
    from: 'user',
    content: [{ type: 'text', text: 'Why is my token expiring too quickly?' }],
  };
  const answer: AgentMessage = {
    id: 'guide-answer-1',
    threadId: THREAD_ID,
    from: 'agent',
    content: '## Token expiry\n\nAccess tokens last 5 minutes by default.',
    caption: 'From the Access Service guide (no AI used)',
    streaming: false,
    toolCalls: [],
  };

  function localAnswer(threadId = THREAD_ID): AgentActionTypes {
    return {
      type: LOCAL_ANSWER_ACTION,
      threadId,
      question: { ...question, threadId },
      answer: { ...answer, threadId },
    };
  }

  it('adds the question and then the answer after the earlier messages of the thread', () => {
    // Act
    const state = reduceAll([localAnswer()]);

    // Assert
    expect(state.threadMessages[THREAD_ID]).toEqual(['user-1', 'guide-question-1', 'guide-answer-1']);
  });

  it('keeps the question as it was asked', () => {
    // Act
    const state = reduceAll([localAnswer()]);

    // Assert
    expect(state.messages['guide-question-1']).toEqual(question);
  });

  it('keeps the answer with its caption', () => {
    // Act
    const state = reduceAll([localAnswer()]);

    // Assert
    expect(state.messages['guide-answer-1']).toEqual(answer);
  });

  it('starts the message list of a thread that has none yet', () => {
    // Arrange
    const started = reducer(undefined, {
      type: START_THREAD_ACTION,
      threadId: 'thread-2',
      agent: 'AccessServiceAgent',
    } as AgentActionTypes);

    // Act
    const state = reducer(started, localAnswer('thread-2'));

    // Assert
    expect(state.threadMessages['thread-2']).toEqual(['guide-question-1', 'guide-answer-1']);
  });

  it('ignores an answer that arrives after the user reset the chat', () => {
    // Arrange
    const reset = reduceAll([{ type: CLEAR_THREAD_ACTION, threadId: THREAD_ID } as AgentActionTypes]);

    // Act
    const state = reducer(reset, localAnswer());

    // Assert
    expect(state).toBe(reset);
  });
});

describe('agent reducer Access Service guide fallback', () => {
  const guide = {
    topic: 'token-expiry',
    title: 'Token expiry',
    markdown: '## Token expiry\n\nAccess tokens last 5 minutes by default.',
  };

  function reduceAccessReply(actions: AgentActionTypes[]): AgentMessage {
    const started = [
      { type: START_THREAD_ACTION, threadId: THREAD_ID, agent: 'AccessServiceAgent' },
      {
        type: MESSAGE_AGENT_ACTION,
        threadId: THREAD_ID,
        messageId: 'user-1',
        context: {},
        content: [{ type: 'text', text: 'Why is my token expiring too quickly?' }],
      },
    ].reduce<AgentState>((state, action) => reducer(state, action as AgentActionTypes), undefined);

    const state = actions.reduce<AgentState>((current, action) => reducer(current, action), started);
    return state.messages[MESSAGE_ID] as AgentMessage;
  }

  const guideResult = responseAction({
    type: 'tool-result',
    payload: { toolCallId: 'call-1', toolName: 'getAccessGuide', args: { topic: 'token-expiry' }, result: guide },
  });

  it('shows the markdown of the guide the agent read when its reply has no text', () => {
    // Act
    const message = reduceAccessReply([guideResult, responseAction(undefined, true)]);

    // Assert
    expect(message.content).toBe(guide.markdown);
  });

  it('shows the markdown of a guide section given as the reply output when the reply has no text', () => {
    // Arrange
    const done = { ...responseAction(undefined, true), output: guide } as AgentActionTypes;

    // Act
    const message = reduceAccessReply([done]);

    // Assert
    expect(message.content).toBe(guide.markdown);
  });

  it('keeps the agent’s own text over the guide it read', () => {
    // Act
    const message = reduceAccessReply([
      guideResult,
      responseAction({ type: 'text-delta', payload: { text: 'Tokens last 5 minutes; raise the lifespan.' } }),
      responseAction(undefined, true),
    ]);

    // Assert
    expect(message.content).toBe('Tokens last 5 minutes; raise the lifespan.');
  });
});

const FORM_ID = 'benefits-application';

const formBuild: AgentJobView = {
  id: 'job-form-build-1',
  agentId: 'formGenerationAgent',
  agentName: 'Form AI',
  threadId: THREAD_ID,
  title: 'Build a benefits application form from the attached guide',
  target: { type: 'form', id: FORM_ID, name: 'Benefits application' },
  status: 'queued',
  timing: 'soon',
  position: 2,
  estimatedStart: '2026-11-23T21:40:00.000Z',
  estimateTokens: 180000,
  tokensUsed: 0,
  user: { id: 'user-jordan', name: 'Jordan Lee' },
  createdAt: '2026-11-23T21:05:00.000Z',
  expiresAt: '2026-12-07T21:05:00.000Z',
};

const runningBuild: AgentJobView = {
  ...formBuild,
  status: 'running',
  position: undefined,
  estimatedStart: undefined,
  startedAt: '2026-11-23T21:41:00.000Z',
  tokensUsed: 42000,
  progress: { message: 'Page 5 of 12 — Dependants', total: 12, saved: 4, updatedAt: '2026-11-23T21:52:00.000Z' },
};

const QUEUE_REASON = 'This form has 12 pages, so it is built in the background.';

function queuedChunk(job: AgentJobView = formBuild, reason: string | undefined = QUEUE_REASON) {
  return responseAction({ type: 'queued', payload: { ...job, reason } }, true);
}

describe('agent reducer queued replies', () => {
  it('shows the reply as the request agent-service put in the queue, and why', () => {
    // Act
    const state = reduceAll([queuedChunk()]);

    // Assert
    expect((state.messages[MESSAGE_ID] as AgentMessage).queued).toEqual({
      job: {
        id: 'job-form-build-1',
        status: 'queued',
        timing: 'soon',
        position: 2,
        estimatedStart: '2026-11-23T21:40:00.000Z',
      },
      reason: QUEUE_REASON,
    });
  });

  it('finishes the reply once it is queued', () => {
    // Act
    const state = reduceAll([queuedChunk()]);

    // Assert
    expect((state.messages[MESSAGE_ID] as AgentMessage).streaming).toBe(false);
  });

  it('finishes the reply even when the queued chunk does not end the stream', () => {
    // Arrange
    const notDone = responseAction({ type: 'queued', payload: formBuild }, false);

    // Act
    const state = reduceAll([notDone]);

    // Assert
    expect((state.messages[MESSAGE_ID] as AgentMessage).streaming).toBe(false);
  });

  it('adds the queued reply after the question', () => {
    // Act
    const state = reduceAll([queuedChunk()]);

    // Assert
    expect(state.threadMessages[THREAD_ID]).toEqual(['user-1', MESSAGE_ID]);
  });

  it('records the queued request for its form so the form editor shows it right away', () => {
    // Act
    const state = reduceAll([queuedChunk()]);

    // Assert
    expect(state.targetJobs[FORM_ID]).toEqual({ ...formBuild, reason: QUEUE_REASON });
  });

  it('records nothing for a queued request without a target', () => {
    // Arrange
    const untargeted = { ...formBuild, target: undefined } as unknown as AgentJobView;

    // Act
    const state = reduceAll([queuedChunk(untargeted)]);

    // Assert
    expect(state.targetJobs).toEqual({});
  });

  it('leaves the recorded requests alone for replies answered right away', () => {
    // Arrange
    const queued = reduceAll([queuedChunk()]);

    // Act
    const state = reducer(queued, {
      ...responseAction({ type: 'text-delta', payload: { text: 'Added a date of birth field.' } }),
      messageId: 'message-2',
    } as AgentActionTypes);

    // Assert
    expect(state.targetJobs).toBe(queued.targetJobs);
  });
});

describe('agent reducer job updates', () => {
  function replyOf(state: AgentState, messageId = MESSAGE_ID): AgentMessage {
    return state.messages[messageId] as AgentMessage;
  }

  it('shows the latest state of the request in the reply it was queued from', () => {
    // Act
    const state = reduceAll([queuedChunk(), jobUpdated(runningBuild)]);

    // Assert
    expect(replyOf(state).queued?.job).toEqual({
      id: 'job-form-build-1',
      status: 'running',
      timing: 'soon',
      startedAt: '2026-11-23T21:41:00.000Z',
      progress: runningBuild.progress,
    });
  });

  it('keeps why the request was queued when it is updated', () => {
    // Act
    const state = reduceAll([queuedChunk(), jobUpdated(runningBuild)]);

    // Assert
    expect(replyOf(state).queued?.reason).toBe(QUEUE_REASON);
  });

  it('shows why a request did not finish', () => {
    // Arrange
    const failed: AgentJobView = { ...runningBuild, status: 'failed', error: 'The AI service stayed busy all night.' };

    // Act
    const state = reduceAll([queuedChunk(), jobUpdated(failed)]);

    // Assert
    expect(replyOf(state).queued?.job.error).toBe('The AI service stayed busy all night.');
  });

  it('updates every reply the same request was queued from', () => {
    // Arrange
    const queuedAgain = { ...queuedChunk(), messageId: 'message-2' } as AgentActionTypes;

    // Act
    const state = reduceAll([queuedChunk(), queuedAgain, jobUpdated(runningBuild)]);

    // Assert
    expect(replyOf(state, 'message-2').queued?.job.status).toBe('running');
  });

  it('leaves the replies of other requests unchanged', () => {
    // Arrange
    const queued = reduceAll([queuedChunk()]);
    const otherRequest: AgentJobView = { ...runningBuild, id: 'job-pdf-template-7' };

    // Act
    const state = reducer(queued, jobUpdated(otherRequest));

    // Assert
    expect(state.messages).toBe(queued.messages);
  });

  it('records the latest state of the request for its form', () => {
    // Act
    const state = reduceAll([queuedChunk(), jobUpdated(runningBuild)]);

    // Assert
    expect(state.targetJobs[FORM_ID]).toBe(runningBuild);
  });

  it('records a request that no chat of this session was queued from', () => {
    // Act
    const state = reducer(undefined, jobUpdated(runningBuild));

    // Assert
    expect(state.targetJobs).toEqual({ [FORM_ID]: runningBuild });
  });

  it('keeps the requests recorded for other forms and templates', () => {
    // Arrange
    const emailTemplateRequest: AgentJobView = {
      ...formBuild,
      id: 'job-email-template-3',
      agentId: 'notificationEmailTemplateAgent',
      agentName: 'Email template AI',
      target: { type: 'notification-template', id: 'application-received' },
    };

    // Act
    const state = reduceAll([
      jobUpdated(emailTemplateRequest),
      jobUpdated(runningBuild),
    ]);

    // Assert
    expect(Object.keys(state.targetJobs)).toEqual(['application-received', FORM_ID]);
  });

  it('records nothing for a request without a target', () => {
    // Arrange
    const untargeted = { ...runningBuild, target: undefined } as unknown as AgentJobView;
    const started = reducer(undefined, {
      type: START_THREAD_ACTION,
      threadId: THREAD_ID,
      agent: 'formGenerationAgent',
    } as AgentActionTypes);

    // Act
    const state = reducer(started, jobUpdated(untargeted));

    // Assert
    expect(state.targetJobs).toBe(started.targetJobs);
  });
});

describe('agent reducer loading an earlier chat', () => {
  const earlierQuestion: UserMessage = {
    id: 'earlier-question-1',
    threadId: THREAD_ID,
    from: 'user',
    content: [{ type: 'text', text: 'Build a benefits application form from the attached guide.' }],
  };
  const earlierReply: AgentMessage = {
    id: 'earlier-reply-1',
    threadId: THREAD_ID,
    from: 'agent',
    content: 'The form has 12 pages and is ready in the editor.',
    streaming: false,
    toolCalls: [],
  };

  function loadThread(threadId = THREAD_ID, messages: Message[] = [earlierQuestion, earlierReply]): AgentActionTypes {
    return { type: LOAD_THREAD_ACTION, threadId, agent: 'formGenerationAgent', messages };
  }

  function withSecondThread(): AgentState {
    return reduceAll([
      { type: START_THREAD_ACTION, threadId: 'thread-2', agent: 'pdfGenerationAgent' } as AgentActionTypes,
      {
        type: MESSAGE_AGENT_ACTION,
        threadId: 'thread-2',
        messageId: 'pdf-question-1',
        context: {},
        content: [{ type: 'text', text: 'Add a footer with the page number.' }],
      } as AgentActionTypes,
    ]);
  }

  it('lists the loaded messages as the messages of the thread', () => {
    // Act
    const state = reduceAll([loadThread()]);

    // Assert
    expect(state.threadMessages[THREAD_ID]).toEqual(['earlier-question-1', 'earlier-reply-1']);
  });

  it('keeps the loaded messages', () => {
    // Act
    const state = reduceAll([loadThread()]);

    // Assert
    expect(state.messages['earlier-reply-1']).toEqual(earlierReply);
  });

  it('drops the messages the store held for the thread before', () => {
    // Act
    const state = reduceAll([loadThread()]);

    // Assert
    expect(state.messages['user-1']).toBeUndefined();
  });

  it('tracks the loaded thread with its agent', () => {
    // Act
    const state = reducer(undefined, loadThread('thread-earlier'));

    // Assert
    expect(state.threads['thread-earlier']).toEqual({ id: 'thread-earlier', agent: 'formGenerationAgent' });
  });

  it('loads a chat the store did not hold yet', () => {
    // Act
    const state = reducer(undefined, loadThread('thread-earlier'));

    // Assert
    expect(state.threadMessages['thread-earlier']).toEqual(['earlier-question-1', 'earlier-reply-1']);
  });

  it('keeps the messages of other threads', () => {
    // Act
    const state = reducer(withSecondThread(), loadThread());

    // Assert
    expect(state.threadMessages['thread-2']).toEqual(['pdf-question-1']);
  });

  it('keeps the stored messages of other threads', () => {
    // Act
    const state = reducer(withSecondThread(), loadThread());

    // Assert
    expect(state.messages['pdf-question-1']).toBeDefined();
  });

  it('empties the thread when the loaded chat has no messages', () => {
    // Act
    const state = reduceAll([loadThread(THREAD_ID, [])]);

    // Assert
    expect(state.threadMessages[THREAD_ID]).toEqual([]);
  });
});

describe('agent reducer clearing a thread', () => {
  const clear = { type: CLEAR_THREAD_ACTION, threadId: THREAD_ID } as AgentActionTypes;

  it('drops the messages of the thread', () => {
    // Act
    const state = reduceAll([queuedChunk(), clear]);

    // Assert
    expect(state.messages).toEqual({});
  });

  it('stops tracking the thread', () => {
    // Act
    const state = reduceAll([clear]);

    // Assert
    expect(state.threads[THREAD_ID]).toBeUndefined();
  });

  it('drops the message list of the thread', () => {
    // Act
    const state = reduceAll([clear]);

    // Assert
    expect(state.threadMessages[THREAD_ID]).toBeUndefined();
  });

  it('keeps the request recorded for the form after the chat is cleared', () => {
    // Act
    const state = reduceAll([queuedChunk(), clear]);

    // Assert
    expect(state.targetJobs[FORM_ID]).toBeDefined();
  });

  it('keeps the messages of other threads', () => {
    // Arrange
    const started = reduceAll([
      { type: START_THREAD_ACTION, threadId: 'thread-2', agent: 'pdfGenerationAgent' } as AgentActionTypes,
      {
        type: MESSAGE_AGENT_ACTION,
        threadId: 'thread-2',
        messageId: 'pdf-question-1',
        context: {},
        content: [{ type: 'text', text: 'Add a footer with the page number.' }],
      } as AgentActionTypes,
    ]);

    // Act
    const state = reducer(started, clear);

    // Assert
    expect(Object.keys(state.messages)).toEqual(['pdf-question-1']);
  });
});
