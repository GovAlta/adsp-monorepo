import { environment } from '../environments/environment';
import { AgentConfigurations } from './configuration';
import { deleteThread, getAccessScope, onIoConnection } from './router';
import { WorkspaceChangeProjector } from './workspace';
import { TokenBudget, TokenBudgetConfig, UsageRecorder } from './model';
import { setUsageLedger, type UsageLedger } from './usage/ledger';

jest.mock('@abgov/adsp-service-sdk', () => ({
  ...jest.requireActual('@abgov/adsp-service-sdk'),
  isAllowedUser: jest.fn().mockReturnValue(true),
}));

// ---------------------------------------------------------------------------
// onIoConnection – workspace socket event handlers
// ---------------------------------------------------------------------------

describe('onIoConnection workspace socket events', () => {
  const logger = {
    debug: jest.fn(),
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
  };

  const mockUser = { id: 'user-1', name: 'Alice', isCore: false };
  const mockTenant = { id: 'urn:ads:platform:tenant-service:v2:/tenants/test', name: 'Test Tenant' };

  interface MockBrokerOverrides {
    initializeWorkspace?: jest.Mock;
    updateWorkspace?: jest.Mock;
    readWorkspace?: jest.Mock;
    createProjector?: jest.Mock;
    stream?: jest.Mock;
    getConversationStatus?: jest.Mock;
  }

  function buildSocketHarness(brokerOverrides: MockBrokerOverrides = {}, user: Record<string, unknown> = mockUser) {
    const mockBroker = {
      initializeWorkspace:
        brokerOverrides.initializeWorkspace ??
        jest.fn().mockResolvedValue({ revision: 1, updatedAt: '2026-03-23T00:00:00.000Z' }),
      updateWorkspace:
        brokerOverrides.updateWorkspace ??
        jest.fn().mockResolvedValue({
          revision: { revision: 2, updatedAt: '2026-03-23T00:01:00.000Z' },
          writeCount: 1,
          deleteCount: 0,
        }),
      readWorkspace:
        brokerOverrides.readWorkspace ??
        jest.fn().mockResolvedValue({
          revision: { revision: 2, updatedAt: '2026-03-23T00:01:00.000Z' },
          files: [{ path: 'src/app.ts', content: 'export default {};' }],
        }),
      createProjector:
        brokerOverrides.createProjector ??
        jest.fn().mockResolvedValue({
          onToolCall: jest.fn(),
          onToolResult: jest.fn().mockResolvedValue(undefined),
        }),
      stream:
        brokerOverrides.stream ??
        jest.fn().mockResolvedValue({
          fullStream: (async function* () {
            yield { type: 'text-delta', payload: { text: 'hello' } };
          })(),
          textStream: (async function* () {
            yield 'hello';
          })(),
          object: Promise.resolve(null),
        }),
      getConversationStatus:
        brokerOverrides.getConversationStatus ??
        jest.fn().mockResolvedValue({ contextTokens: 0, contextWindowTokens: 256000, state: 'ok' }),
      recordResponseCompleted: jest.fn(),
    };

    const getAgent = jest.fn().mockResolvedValue(mockBroker);
    const mockConfiguration = { getAgent };

    const eventHandlers: Record<string, (...args: unknown[]) => Promise<void>> = {};
    const socket = {
      request: {
        user,
        tenant: mockTenant,
        getServiceConfiguration: jest.fn().mockResolvedValue(mockConfiguration),
      },
      on: jest.fn((event: string, handler: (...args: unknown[]) => Promise<void>) => {
        eventHandlers[event] = handler;
      }),
      emit: jest.fn(),
      send: jest.fn(),
      join: jest.fn(),
      connected: true,
      disconnect: jest.fn(),
    };

    return { socket, eventHandlers, mockBroker, getAgent };
  }

  async function connect(brokerOverrides: MockBrokerOverrides = {}, user: Record<string, unknown> = mockUser) {
    const harness = buildSocketHarness(brokerOverrides, user);
    await onIoConnection(logger as never)(harness.socket as never);
    return harness;
  }

  beforeEach(() => {
    jest.clearAllMocks();
    // Reset isAllowedUser to default pass
    const { isAllowedUser } = jest.requireMock('@abgov/adsp-service-sdk');
    isAllowedUser.mockReturnValue(true);
  });

  // -------------------------------------------------------------------------
  // message / projected workspace changes
  // -------------------------------------------------------------------------

  describe('message workspace-change projection', () => {
    function connectWithProjector(projectCalls: boolean) {
      const projector = new WorkspaceChangeProjector();
      const createProjector = jest.fn().mockResolvedValue(projector);

      const stream = jest.fn().mockResolvedValue({
        fullStream: (async function* () {
          if (projectCalls) {
            yield {
              type: 'tool-call',
              payload: {
                toolName: 'mastra_workspace_write_file',
                toolCallId: 'call-1',
                args: { path: 'src/App.tsx', content: 'export default () => null;' },
              },
            };
            yield {
              type: 'tool-result',
              payload: {
                toolName: 'mastra_workspace_write_file',
                toolCallId: 'call-1',
                result: 'Wrote 26 bytes to src/App.tsx',
              },
            };
          } else {
            yield {
              type: 'tool-result',
              payload: {
                toolName: 'formDataUpdateTool',
                toolCallId: 'call-x',
                result: { id: 'form-1' },
              },
            };
          }
        })(),
        textStream: (async function* () {})(),
        object: Promise.resolve(null),
      });

      return connect({ createProjector, stream });
    }

    it('emits workspace-change for mastra write_file tool-call/result pair', async () => {
      const { socket, eventHandlers } = await connectWithProjector(true);

      await eventHandlers['message']({
        agent: 'builder',
        threadId: 'thread-1',
        messageId: 'user-message-1',
        content: 'Update the app',
        rawChunks: true,
      });

      expect(socket.emit).toHaveBeenCalledWith(
        'workspace-change',
        expect.objectContaining({
          agent: 'builder',
          threadId: 'thread-1',
          replyTo: 'user-message-1',
          toolName: 'mastra_workspace_write_file',
          writes: [{ path: 'src/App.tsx', content: 'export default () => null;' }],
          deletes: [],
          writeCount: 1,
          deleteCount: 0,
        }),
      );
    });

    it('does not emit workspace-change for unrelated tool-result chunks', async () => {
      const { socket, eventHandlers } = await connectWithProjector(false);

      await eventHandlers['message']({
        agent: 'builder',
        threadId: 'thread-1',
        messageId: 'user-message-1',
        content: 'Do something else',
        rawChunks: true,
      });

      expect(socket.emit).not.toHaveBeenCalledWith('workspace-change', expect.anything());
    });

    it('does not emit workspace-change after tool-error clears the pending call', async () => {
      const projector = new WorkspaceChangeProjector();
      const createProjector = jest.fn().mockResolvedValue(projector);
      const stream = jest.fn().mockResolvedValue({
        fullStream: (async function* () {
          yield {
            type: 'tool-call',
            payload: {
              toolName: 'mastra_workspace_write_file',
              toolCallId: 'call-error',
              args: { path: 'src/App.tsx', content: 'export default () => null;' },
            },
          };
          yield {
            type: 'tool-error',
            payload: {
              toolName: 'mastra_workspace_write_file',
              toolCallId: 'call-error',
              error: 'write failed',
            },
          };
          yield {
            type: 'tool-result',
            payload: {
              toolName: 'mastra_workspace_write_file',
              toolCallId: 'call-error',
              result: 'Wrote 26 bytes to src/App.tsx',
            },
          };
        })(),
        textStream: (async function* () {})(),
        object: Promise.resolve(null),
      });

      const { socket, eventHandlers } = await connect({ createProjector, stream });

      await eventHandlers['message']({
        agent: 'builder',
        threadId: 'thread-1',
        messageId: 'user-message-1',
        content: 'Update the app',
        rawChunks: true,
      });

      expect(socket.emit).not.toHaveBeenCalledWith('workspace-change', expect.anything());
    });

    it('emits workspace-change for one-level nested sub-agent workspace tool chunks', async () => {
      const projector = new WorkspaceChangeProjector();
      const createProjector = jest.fn().mockResolvedValue(projector);
      const stream = jest.fn().mockResolvedValue({
        fullStream: (async function* () {
          yield {
            type: 'tool-call',
            payload: {
              toolName: 'builderPrototypeCoderAgent',
              toolCallId: 'subagent-call-1',
              args: {},
            },
          };
          yield {
            type: 'tool-result',
            payload: {
              toolName: 'builderPrototypeCoderAgent',
              toolCallId: 'subagent-call-1',
              result: {
                chunks: [
                  {
                    type: 'tool-call',
                    payload: {
                      toolName: 'mastra_workspace_write_file',
                      toolCallId: 'nested-write-1',
                      args: { path: 'src/App.tsx', content: 'export default function App() { return null; }' },
                    },
                  },
                  {
                    type: 'tool-result',
                    payload: {
                      toolName: 'mastra_workspace_write_file',
                      toolCallId: 'nested-write-1',
                      result: 'Wrote file',
                    },
                  },
                ],
              },
            },
          };
        })(),
        textStream: (async function* () {})(),
        object: Promise.resolve(null),
      });

      const { socket, eventHandlers } = await connect({ createProjector, stream });

      await eventHandlers['message']({
        agent: 'builder',
        threadId: 'thread-1',
        messageId: 'user-message-1',
        content: 'Update app using sub-agent',
        rawChunks: true,
      });

      expect(socket.emit).toHaveBeenCalledWith(
        'workspace-change',
        expect.objectContaining({
          agent: 'builder',
          threadId: 'thread-1',
          replyTo: 'user-message-1',
          toolName: 'mastra_workspace_write_file',
          writes: [{ path: 'src/App.tsx', content: 'export default function App() { return null; }' }],
          deletes: [],
          writeCount: 1,
          deleteCount: 0,
        }),
      );
    });

    it('emits workspace-change for subAgentToolResults payload shape', async () => {
      const projector = new WorkspaceChangeProjector();
      const createProjector = jest.fn().mockResolvedValue(projector);
      const stream = jest.fn().mockResolvedValue({
        fullStream: (async function* () {
          yield {
            type: 'tool-result',
            payload: {
              toolName: 'builderPrototypeCoderAgent',
              toolCallId: 'subagent-call-2',
              result: {
                subAgentToolResults: [
                  {
                    toolName: 'mastra_workspace_write_file',
                    toolCallId: 'nested-write-2',
                    args: { path: 'src/main.tsx', content: 'console.log("updated");' },
                    result: 'Wrote file',
                  },
                ],
              },
            },
          };
        })(),
        textStream: (async function* () {})(),
        object: Promise.resolve(null),
      });

      const { socket, eventHandlers } = await connect({ createProjector, stream });

      await eventHandlers['message']({
        agent: 'builder',
        threadId: 'thread-1',
        messageId: 'user-message-1',
        content: 'Update app using sub-agent',
        rawChunks: true,
      });

      expect(socket.emit).toHaveBeenCalledWith(
        'workspace-change',
        expect.objectContaining({
          agent: 'builder',
          threadId: 'thread-1',
          replyTo: 'user-message-1',
          toolName: 'mastra_workspace_write_file',
          writes: [{ path: 'src/main.tsx', content: 'console.log("updated");' }],
          deletes: [],
          writeCount: 1,
          deleteCount: 0,
        }),
      );
    });

    it('emits a stream error chunk when the agent stream aborts', async () => {
      const abortError = Object.assign(new Error('aborted'), { name: 'AbortError' });
      const stream = jest.fn().mockResolvedValue({
        fullStream: (async function* () {
          yield { type: 'text-delta', payload: { text: 'hello' } };
          throw abortError;
        })(),
        textStream: (async function* () {})(),
        object: Promise.resolve(null),
      });
      const { socket, eventHandlers } = await connect({ stream });

      await eventHandlers['message']({
        agent: 'formGenerationAgent',
        threadId: 'thread-1',
        messageId: 'user-message-1',
        content: 'Build the form',
        rawChunks: true,
      });

      expect(socket.emit).toHaveBeenCalledWith(
        'stream',
        expect.objectContaining({
          done: true,
          chunk: {
            type: 'error',
            payload: expect.objectContaining({
              code: 'GENERATION_DEADLINE',
            }),
          },
        }),
      );
      expect(socket.emit).not.toHaveBeenCalledWith('error', expect.anything());
    });

    it('gives a Mastra error chunk a readable message', async () => {
      const stream = jest.fn().mockResolvedValue({
        fullStream: (async function* () {
          yield { type: 'error', payload: { error: new Error('model refused') } };
        })(),
        textStream: (async function* () {})(),
        object: Promise.resolve(null),
      });
      const { socket, eventHandlers } = await connect({ stream });

      await eventHandlers['message']({
        agent: 'formGenerationAgent',
        threadId: 'thread-1',
        messageId: 'user-message-1',
        content: 'Build the form',
        rawChunks: true,
      });

      expect(socket.emit).toHaveBeenCalledWith(
        'stream',
        expect.objectContaining({
          chunk: { type: 'error', payload: { message: 'model refused' } },
        }),
      );
    });
  });

  // -------------------------------------------------------------------------
  // reply usage and conversation status
  // -------------------------------------------------------------------------

  describe('reply usage and conversation status', () => {
    const omStatusPart = {
      type: 'data-om-status',
      data: {
        windows: {
          active: {
            messages: { tokens: 6000, threshold: 30000 },
            observations: { tokens: 1800, threshold: 40000 },
          },
        },
      },
    };

    function streamWith(chunks: unknown[], usage: { steps?: unknown[]; totalUsage?: unknown } = {}) {
      return jest.fn().mockResolvedValue({
        fullStream: (async function* () {
          yield* chunks;
        })(),
        textStream: (async function* () {})(),
        object: Promise.resolve(null),
        steps: Promise.resolve(usage.steps),
        totalUsage: Promise.resolve(usage.totalUsage),
      });
    }

    const sendMessage = (eventHandlers: Record<string, (...args: unknown[]) => Promise<void>>) =>
      eventHandlers['message']({
        agent: 'AccessServiceAgent',
        threadId: 'thread-1',
        messageId: 'user-message-1',
        content: 'Which clients are in the core realm?',
        rawChunks: true,
      });

    it('adds the reply usage to the done event', async () => {
      // Arrange
      const stream = streamWith([{ type: 'text-delta', payload: { text: 'Three clients.' } }], {
        steps: [
          { usage: { inputTokens: 9000, outputTokens: 200 } },
          { usage: { inputTokens: 11000, outputTokens: 450 } },
        ],
        totalUsage: { inputTokens: 20000, outputTokens: 650, totalTokens: 20650 },
      });
      const { socket, eventHandlers } = await connect({ stream });

      // Act
      await sendMessage(eventHandlers);

      // Assert
      expect(socket.emit).toHaveBeenCalledWith(
        'stream',
        expect.objectContaining({
          done: true,
          usage: {
            contextTokens: 11000,
            contextWindowTokens: 256000,
            totalTokens: 20650,
            outputTokens: 650,
            modelCalls: 2,
          },
        }),
      );
    });

    it('leaves usage off the done event when the provider reports none', async () => {
      // Arrange
      const stream = streamWith([{ type: 'text-delta', payload: { text: 'Three clients.' } }]);
      const { socket, eventHandlers } = await connect({ stream });

      // Act
      await sendMessage(eventHandlers);

      // Assert
      const done = socket.emit.mock.calls.find(([event, payload]) => event === 'stream' && payload.done)?.[1];
      expect(done).not.toHaveProperty('usage');
    });

    it('works out the conversation status from the memory status the stream reported', async () => {
      // Arrange
      const stream = streamWith([omStatusPart, { type: 'text-delta', payload: { text: 'Three clients.' } }], {
        steps: [{ usage: { inputTokens: 14000, outputTokens: 300 } }],
        totalUsage: { inputTokens: 14000, outputTokens: 300, totalTokens: 14300 },
      });
      const { eventHandlers, mockBroker } = await connect({ stream });

      // Act
      await sendMessage(eventHandlers);

      // Assert
      expect(mockBroker.getConversationStatus).toHaveBeenCalledWith(mockUser, 'thread-1', {
        contextTokens: 14000,
        memoryStatus: {
          messageTokens: 6000,
          messageThreshold: 30000,
          observationTokens: 1800,
          observationThreshold: 40000,
          generationCount: 0,
        },
      });
    });

    it('sends the conversation status to the client after the reply', async () => {
      // Arrange
      const status = { contextTokens: 14000, contextWindowTokens: 256000, state: 'notice', reason: 'summarised' };
      const getConversationStatus = jest.fn().mockResolvedValue(status);
      const stream = streamWith([{ type: 'text-delta', payload: { text: 'Three clients.' } }]);
      const { socket, eventHandlers } = await connect({ stream, getConversationStatus });

      // Act
      await sendMessage(eventHandlers);

      // Assert
      expect(socket.emit).toHaveBeenCalledWith('conversation-status', {
        agent: 'AccessServiceAgent',
        threadId: 'thread-1',
        ...status,
      });
    });

    it('does not forward the memory status part as a stream chunk', async () => {
      // Arrange
      const stream = streamWith([omStatusPart]);
      const { socket, eventHandlers } = await connect({ stream });

      // Act
      await sendMessage(eventHandlers);

      // Assert
      expect(socket.emit).not.toHaveBeenCalledWith(
        'stream',
        expect.objectContaining({ chunk: expect.objectContaining({ type: 'data-om-status' }) }),
      );
    });

    it('gives the agent a usage recorder for model calls made inside tools', async () => {
      // Arrange
      const stream = streamWith([]);
      const { eventHandlers } = await connect({ stream });

      // Act
      await sendMessage(eventHandlers);

      // Assert
      expect(stream.mock.calls[0][4]).toBeInstanceOf(UsageRecorder);
    });

    it('still completes the reply when the conversation status cannot be worked out', async () => {
      // Arrange
      const getConversationStatus = jest.fn().mockRejectedValue(new Error('storage unavailable'));
      const stream = streamWith([{ type: 'text-delta', payload: { text: 'Three clients.' } }]);
      const { socket, eventHandlers } = await connect({ stream, getConversationStatus });

      // Act
      await sendMessage(eventHandlers);

      // Assert
      expect(socket.emit).toHaveBeenCalledWith('stream', expect.objectContaining({ done: true }));
      expect(socket.emit).not.toHaveBeenCalledWith('error', expect.anything());
    });
  });

  // -------------------------------------------------------------------------
  // token budget and provider rate limits
  // -------------------------------------------------------------------------

  describe('token budget and provider rate limits', () => {
    const START_MS = Date.parse('2026-11-10T15:00:00.000Z');
    const userKey = `${mockTenant.id}:${mockUser.id}`;
    const message = {
      agent: 'AccessServiceAgent',
      threadId: 'thread-1',
      messageId: 'user-message-1',
      content: 'Which clients are in the core realm?',
      rawChunks: true,
    };
    const replyUsage = {
      steps: [
        { usage: { inputTokens: 9000, outputTokens: 200 } },
        { usage: { inputTokens: 11000, outputTokens: 450 } },
      ],
      totalUsage: { inputTokens: 20000, outputTokens: 650, totalTokens: 20650 },
    };

    /** A budget whose clock the tests move by hand, in milliseconds after START_MS. */
    function createBudget(config: Partial<TokenBudgetConfig> = {}) {
      let elapsedMs = 0;
      const budget = new TokenBudget(
        {
          limitPerMinute: 0,
          limitPer5Minutes: 0,
          agentShares: new Map(),
          userLimitPerMinute: 0,
          warnRatio: 0.8,
          ...config,
        },
        logger as never,
        () => START_MS + elapsedMs,
      );
      const moveClockTo = (ms: number) => {
        elapsedMs = ms;
      };
      return { budget, moveClockTo };
    }

    /**
     * A budget whose 5-minute key limit the agent's previous 9000-token reply, 20 seconds ago, nearly used up: it frees
     * up in 280 seconds, longer than a live reply waits in line, so the message is refused.
     */
    function createSpentBudget() {
      const { budget, moveClockTo } = createBudget({ limitPer5Minutes: 10_000 });
      budget.record({ agent: 'AccessServiceAgent', userKey, tokens: 9000 });
      moveClockTo(20_000);
      return budget;
    }

    // Each call answers with a fresh stream, so the same agent can be messaged more than once.
    function replyingStream(usage: { steps?: unknown[]; totalUsage?: unknown } = replyUsage) {
      return jest.fn().mockImplementation(async () => ({
        fullStream: (async function* () {
          yield { type: 'text-delta', payload: { text: 'The core realm has three clients.' } };
        })(),
        textStream: (async function* () {})(),
        object: Promise.resolve(null),
        steps: Promise.resolve(usage.steps),
        totalUsage: Promise.resolve(usage.totalUsage),
      }));
    }

    async function connectWithBudget(budget: TokenBudget, brokerOverrides: MockBrokerOverrides = {}) {
      const harness = buildSocketHarness(brokerOverrides);
      await onIoConnection(logger as never, budget)(harness.socket as never);
      return harness;
    }

    afterEach(() => {
      jest.resetAllMocks();
    });

    it('answers a message over the token budget with a RATE_LIMITED error chunk that ends the reply', async () => {
      // Arrange
      const { socket, eventHandlers } = await connectWithBudget(createSpentBudget(), { stream: replyingStream() });

      // Act
      await eventHandlers['message'](message);

      // Assert
      expect(socket.emit).toHaveBeenCalledWith('stream', {
        agent: 'AccessServiceAgent',
        threadId: 'thread-1',
        messageId: expect.any(String),
        replyTo: 'user-message-1',
        chunk: {
          type: 'error',
          payload: {
            code: 'RATE_LIMITED',
            message: 'The AI service is busy right now. Please try again in about 280 seconds.',
          },
        },
        done: true,
      });
    });

    it('does not call the agent when the message is over the token budget', async () => {
      // Arrange
      const stream = replyingStream();
      const { eventHandlers } = await connectWithBudget(createSpentBudget(), { stream });

      // Act
      await eventHandlers['message'](message);

      // Assert
      expect(stream).not.toHaveBeenCalled();
    });

    it("counts a message over the token budget in the key's usage, for its tenant, agent and user", async () => {
      // Arrange
      const record = jest.fn();
      setUsageLedger({ record } as unknown as UsageLedger);
      const { eventHandlers } = await connectWithBudget(createSpentBudget(), { stream: replyingStream() });

      // Act
      await eventHandlers['message'](message);

      // Assert
      expect(record).toHaveBeenCalledWith({
        tenantId: mockTenant.id,
        tenantName: 'Test Tenant',
        userId: 'user-1',
        agent: 'AccessServiceAgent',
        model: '',
        outcome: 'refused',
      });
      setUsageLedger(undefined);
    });

    it('does not report a socket error when the message is over the token budget', async () => {
      // Arrange
      const { socket, eventHandlers } = await connectWithBudget(createSpentBudget(), { stream: replyingStream() });

      // Act
      await eventHandlers['message'](message);

      // Assert
      expect(socket.emit).not.toHaveBeenCalledWith('error', expect.anything());
    });

    it('logs which token budget refused the message and how long to wait', async () => {
      // Arrange
      const { eventHandlers } = await connectWithBudget(createSpentBudget(), { stream: replyingStream() });

      // Act
      await eventHandlers['message'](message);

      // Assert
      expect(logger.info).toHaveBeenCalledWith(
        'Refused a message to agent AccessServiceAgent because its key token budget is used up.',
        expect.objectContaining({ agent: 'AccessServiceAgent', scope: 'key', retryAfterMs: 280_000 }),
      );
    });

    it("checks the budget for the user in the connection's tenant with the agent's estimate", async () => {
      // Arrange
      const { budget } = createBudget();
      const check = jest.spyOn(budget, 'check');
      const { eventHandlers } = await connectWithBudget(budget, { stream: replyingStream() });

      // Act
      await eventHandlers['message'](message);

      // Assert
      expect(check).toHaveBeenCalledWith({
        agent: 'AccessServiceAgent',
        userKey: 'urn:ads:platform:tenant-service:v2:/tenants/test:user-1',
        estimate: 6000,
      });
    });

    it('holds a message in line, telling the client, until the per-user limit frees up', async () => {
      // Arrange: a clock that follows real time, so the wait in line really frees up the limit.
      const realStart = Date.now();
      let offsetMs = 0;
      const budget = new TokenBudget(
        { limitPerMinute: 0, limitPer5Minutes: 0, agentShares: new Map(), userLimitPerMinute: 8000, warnRatio: 0.8 },
        logger as never,
        () => START_MS + offsetMs + (Date.now() - realStart),
      );
      budget.record({ agent: 'AccessServiceAgent', userKey, tokens: 7000 });
      // The user's earlier reply was 59.2 seconds ago, so their per-minute limit frees up in under a second.
      offsetMs = 59_200;
      const stream = replyingStream();
      const { socket, eventHandlers } = await connectWithBudget(budget, { stream });

      // Act
      await eventHandlers['message'](message);

      // Assert
      expect(socket.emit).toHaveBeenCalledWith(
        'stream',
        expect.objectContaining({ chunk: { type: 'model-waiting', payload: { waitMs: expect.any(Number) } } }),
      );
      expect(socket.emit).toHaveBeenCalledWith(
        'stream',
        expect.objectContaining({ chunk: { type: 'model-resumed', payload: {} } }),
      );
      expect(stream).toHaveBeenCalledTimes(1);
    });

    it("does not refuse a message because of another user's usage", async () => {
      // Arrange
      const { budget } = createBudget({ userLimitPerMinute: 8000 });
      budget.record({ agent: 'AccessServiceAgent', userKey: `${mockTenant.id}:user-2`, tokens: 7000 });
      const stream = replyingStream();
      const { eventHandlers } = await connectWithBudget(budget, { stream });

      // Act
      await eventHandlers['message'](message);

      // Assert
      expect(stream).toHaveBeenCalledTimes(1);
    });

    it("records the reply's total tokens against the agent and the user", async () => {
      // Arrange
      const { budget } = createBudget();
      const record = jest.spyOn(budget, 'record');
      const { eventHandlers } = await connectWithBudget(budget, { stream: replyingStream() });

      // Act
      await eventHandlers['message'](message);

      // Assert
      expect(record).toHaveBeenCalledWith(
        { agent: 'AccessServiceAgent', userKey, tokens: 20650 },
        expect.objectContaining({ id: expect.any(Number) }),
      );
    });

    it('logs the tokens and model calls the reply used', async () => {
      // Arrange
      const { budget } = createBudget();
      const { eventHandlers } = await connectWithBudget(budget, { stream: replyingStream() });

      // Act
      await eventHandlers['message'](message);

      // Assert
      expect(logger.info).toHaveBeenCalledWith(
        'Agent AccessServiceAgent reply used 20650 tokens in 2 model calls.',
        expect.objectContaining({
          context: 'AgentRouter',
          agent: 'AccessServiceAgent',
          totalTokens: 20650,
          modelCalls: 2,
        }),
      );
    });

    it('does not record usage when the provider reports none', async () => {
      // Arrange
      const { budget } = createBudget();
      const record = jest.spyOn(budget, 'record');
      const { eventHandlers } = await connectWithBudget(budget, { stream: replyingStream({}) });

      // Act
      await eventHandlers['message'](message);

      // Assert
      expect(record).not.toHaveBeenCalled();
    });

    it('refuses the next message once a recorded reply has used up the budget', async () => {
      // Arrange
      const { budget } = createBudget({ limitPer5Minutes: 30_000 });
      const { socket, eventHandlers } = await connectWithBudget(budget, { stream: replyingStream() });
      await eventHandlers['message'](message);

      // Act
      await eventHandlers['message']({ ...message, messageId: 'user-message-2' });

      // Assert
      expect(socket.emit).toHaveBeenCalledWith(
        'stream',
        expect.objectContaining({
          replyTo: 'user-message-2',
          chunk: {
            type: 'error',
            payload: {
              code: 'RATE_LIMITED',
              message: 'The AI service is busy right now. Please try again in about 300 seconds.',
            },
          },
          done: true,
        }),
      );
    });

    it('sends a RATE_LIMITED error chunk when the provider rate limits the agent before the stream starts', async () => {
      // Arrange
      const rateLimited = Object.assign(new Error('Provider request failed.'), {
        name: 'AI_APICallError',
        statusCode: 429,
      });
      const stream = jest.fn().mockRejectedValue(rateLimited);
      const { budget } = createBudget();
      const { socket, eventHandlers } = await connectWithBudget(budget, { stream });

      // Act
      await eventHandlers['message'](message);

      // Assert
      expect(socket.emit).toHaveBeenCalledWith('stream', {
        agent: 'AccessServiceAgent',
        threadId: 'thread-1',
        messageId: expect.any(String),
        replyTo: 'user-message-1',
        chunk: {
          type: 'error',
          payload: {
            code: 'RATE_LIMITED',
            message: 'The AI service is busy right now. Please try again in a minute.',
          },
        },
        done: true,
      });
    });

    it('does not report a socket error when the provider rate limits the agent before the stream starts', async () => {
      // Arrange
      const rateLimited = Object.assign(new Error('Provider request failed.'), { statusCode: 429 });
      const stream = jest.fn().mockRejectedValue(rateLimited);
      const { budget } = createBudget();
      const { socket, eventHandlers } = await connectWithBudget(budget, { stream });

      // Act
      await eventHandlers['message'](message);

      // Assert
      expect(socket.emit).not.toHaveBeenCalledWith('error', expect.anything());
    });

    it('still reports other failures before the stream starts as a socket error', async () => {
      // Arrange
      const stream = jest.fn().mockRejectedValue(new Error('model unavailable'));
      const { budget } = createBudget();
      const { socket, eventHandlers } = await connectWithBudget(budget, { stream });

      // Act
      await eventHandlers['message'](message);

      // Assert
      expect(socket.emit).toHaveBeenCalledWith('error', 'model unavailable');
    });

    it('sends a RATE_LIMITED error chunk that ends the reply when the stream is rate limited part way through', async () => {
      // Arrange
      const retryError = Object.assign(new Error('Failed after 3 attempts.'), {
        name: 'AI_RetryError',
        lastError: Object.assign(new Error('Provider request failed.'), { statusCode: 429 }),
      });
      const stream = jest.fn().mockResolvedValue({
        fullStream: (async function* () {
          yield { type: 'text-delta', payload: { text: 'The core realm has' } };
          throw retryError;
        })(),
        textStream: (async function* () {})(),
        object: Promise.resolve(null),
      });
      const { budget } = createBudget();
      const { socket, eventHandlers } = await connectWithBudget(budget, { stream });

      // Act
      await eventHandlers['message'](message);

      // Assert
      expect(socket.emit).toHaveBeenCalledWith('stream', {
        agent: 'AccessServiceAgent',
        threadId: 'thread-1',
        messageId: expect.any(String),
        replyTo: 'user-message-1',
        chunk: {
          type: 'error',
          payload: {
            code: 'RATE_LIMITED',
            message: 'The AI service is busy right now. Please try again in a minute.',
          },
        },
        done: true,
      });
    });

    it('forwards a rate-limit error chunk from the stream with the RATE_LIMITED code', async () => {
      // Arrange
      const stream = jest.fn().mockResolvedValue({
        fullStream: (async function* () {
          yield { type: 'error', payload: { error: new Error('Too Many Requests') } };
        })(),
        textStream: (async function* () {})(),
        object: Promise.resolve(null),
      });
      const { budget } = createBudget();
      const { socket, eventHandlers } = await connectWithBudget(budget, { stream });

      // Act
      await eventHandlers['message'](message);

      // Assert
      expect(socket.emit).toHaveBeenCalledWith(
        'stream',
        expect.objectContaining({
          chunk: {
            type: 'error',
            payload: {
              code: 'RATE_LIMITED',
              message: 'The AI service is busy right now. Please try again in a minute.',
            },
          },
        }),
      );
    });
  });

  // -------------------------------------------------------------------------
  // message latency logging
  // -------------------------------------------------------------------------

  describe('response audit', () => {
    function streamReplying(failWith?: Error) {
      return jest.fn().mockResolvedValue({
        fullStream: (async function* () {
          yield { type: 'text-delta', payload: { text: 'Done.' } };
          if (failWith) {
            throw failWith;
          }
        })(),
        textStream: (async function* () {
          yield 'Done.';
          if (failWith) {
            throw failWith;
          }
        })(),
        object: Promise.resolve({ status: 'ok' }),
      });
    }

    it.each([
      ['text', false],
      ['raw chunks', true],
    ])('records the finished %s reply with its stream result and structured output', async (_mode, rawChunks) => {
      // Arrange
      const stream = streamReplying();
      const { eventHandlers, mockBroker } = await connect({ stream });

      // Act
      await eventHandlers['message']({ agent: 'builder', threadId: 'thread-1', content: 'Build it', rawChunks });

      // Assert
      const result = await stream.mock.results[0].value;
      expect(mockBroker.recordResponseCompleted).toHaveBeenCalledTimes(1);
      expect(mockBroker.recordResponseCompleted).toHaveBeenCalledWith(mockUser, 'thread-1', result, {
        output: { status: 'ok' },
      });
    });

    it.each([
      ['text', false],
      ['raw chunks', true],
    ])('records a %s reply that fails while streaming', async (_mode, rawChunks) => {
      // Arrange
      const error = new Error('connection reset');
      const stream = streamReplying(error);
      const { socket, eventHandlers, mockBroker } = await connect({ stream });

      // Act
      await eventHandlers['message']({ agent: 'builder', threadId: 'thread-1', content: 'Build it', rawChunks });

      // Assert
      const result = await stream.mock.results[0].value;
      expect(socket.emit).toHaveBeenCalledWith('error', 'connection reset');
      expect(mockBroker.recordResponseCompleted).toHaveBeenCalledTimes(1);
      expect(mockBroker.recordResponseCompleted).toHaveBeenCalledWith(mockUser, 'thread-1', result, { error });
    });

    it('leaves a reply that cannot start to the broker to record', async () => {
      // Arrange
      const stream = jest.fn().mockRejectedValue(new Error('model unavailable'));
      const { socket, eventHandlers, mockBroker } = await connect({ stream });

      // Act
      await eventHandlers['message']({ agent: 'builder', threadId: 'thread-1', content: 'Build it' });

      // Assert
      expect(socket.emit).toHaveBeenCalledWith('error', expect.anything());
      expect(mockBroker.recordResponseCompleted).not.toHaveBeenCalled();
    });
  });

  describe('message latency logging', () => {
    const PRE_STREAM_DELAY_MS = 25;

    it('includes the time before the stream starts in the logged total', async () => {
      const streamResult = {
        fullStream: (async function* () {})(),
        textStream: (async function* () {
          yield 'hello';
        })(),
        object: Promise.resolve(null),
      };
      const stream = jest.fn(
        () => new Promise((resolve) => setTimeout(() => resolve(streamResult), PRE_STREAM_DELAY_MS)),
      );
      const { eventHandlers } = await connect({ stream });

      await eventHandlers['message']({
        agent: 'formGenerationAgent',
        threadId: 'thread-1',
        messageId: 'user-message-1',
        content: 'List the data registers',
      });

      expect(logger.info).toHaveBeenCalledWith(
        expect.stringMatching(/^Stream complete for agent formGenerationAgent: total=\d+ms, preStream=\d+ms, /),
        expect.objectContaining({
          preStreamDurationMs: expect.any(Number),
          totalDurationMs: expect.any(Number),
        }),
      );
      const [, meta] = logger.info.mock.calls.find(([message]) => String(message).startsWith('Stream complete'));
      expect(meta.preStreamDurationMs).toBeGreaterThanOrEqual(PRE_STREAM_DELAY_MS - 5);
      expect(meta.totalDurationMs).toBeGreaterThanOrEqual(meta.preStreamDurationMs + meta.streamLoopDurationMs);
    });
  });

  // -------------------------------------------------------------------------
  // token expiry while a message is in progress
  // -------------------------------------------------------------------------

  describe('token expiry while a message is in progress', () => {
    const EXPIRY_TIMER_MS = 40;

    // A token whose expiry disconnect (threshold before exp) fires EXPIRY_TIMER_MS after connecting.
    const expiringUser = () => ({
      ...mockUser,
      token: { exp: (Date.now() + environment.AGENT_TOKEN_EXPIRY_THRESHOLD_MS + EXPIRY_TIMER_MS) / 1000 },
    });
    const streamResult = () => ({
      fullStream: (async function* () {})(),
      textStream: (async function* () {
        yield 'The form is valid.';
      })(),
      object: Promise.resolve(null),
    });
    const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
    const message = {
      agent: 'formGenerationAgent',
      threadId: 'thread-1',
      messageId: 'user-message-1',
      content: 'Validate',
    };

    it('sends the reply before disconnecting when the token expires before the stream starts', async () => {
      let startStream: (result: unknown) => void = () => undefined;
      const stream = jest.fn(() => new Promise((resolve) => (startStream = resolve)));
      const { socket, eventHandlers } = await connect({ stream }, expiringUser());

      const handling = eventHandlers['message'](message);
      await wait(EXPIRY_TIMER_MS * 2);
      const disconnectedBeforeReply = socket.disconnect.mock.calls.length > 0;
      startStream(streamResult());
      await handling;

      expect(disconnectedBeforeReply).toBe(false);
      expect(socket.emit).toHaveBeenCalledWith(
        'stream',
        expect.objectContaining({ replyTo: 'user-message-1', done: true }),
      );
      expect(socket.disconnect).toHaveBeenCalledWith(true);
      expect(socket.emit).toHaveBeenLastCalledWith(
        'session-expired',
        expect.objectContaining({ code: 'USER_TOKEN_EXPIRED' }),
      );
    });

    it('reports the error before disconnecting when the agent fails before the stream starts', async () => {
      const stream = jest.fn(
        () =>
          new Promise((_resolve, reject) =>
            setTimeout(() => reject(new Error('model unavailable')), EXPIRY_TIMER_MS * 2),
          ),
      );
      const { socket, eventHandlers } = await connect({ stream }, expiringUser());

      await eventHandlers['message'](message);

      expect(socket.emit).toHaveBeenCalledWith('error', expect.anything());
      expect(socket.disconnect).toHaveBeenCalledWith(true);
      expect(socket.emit).toHaveBeenLastCalledWith(
        'session-expired',
        expect.objectContaining({ code: 'USER_TOKEN_EXPIRED' }),
      );
    });

    it('disconnects as soon as the token expires when no message is in progress', async () => {
      const { socket } = await connect({}, expiringUser());

      await wait(EXPIRY_TIMER_MS * 2);

      expect(socket.disconnect).toHaveBeenCalledWith(true);
    });
  });

  // -------------------------------------------------------------------------
  // workspace-init
  // -------------------------------------------------------------------------

  describe('workspace-init', () => {
    it('emits workspace-ready with revision and updatedAt on success', async () => {
      const { socket, eventHandlers } = await connect();

      await eventHandlers['workspace-init']({
        agent: 'builder',
        threadId: 'thread-1',
        workspaceTarball: 'urn:ads:platform:file-service:v1:/files/abc',
      });

      expect(socket.emit).toHaveBeenCalledWith('workspace-ready', {
        agent: 'builder',
        threadId: 'thread-1',
        revision: 1,
        updatedAt: '2026-03-23T00:00:00.000Z',
      });
    });

    it('passes the tarball URN to the broker', async () => {
      const { eventHandlers, mockBroker } = await connect();

      await eventHandlers['workspace-init']({
        agent: 'builder',
        threadId: 'thread-1',
        workspaceTarball: 'urn:ads:platform:file-service:v1:/files/abc',
      });

      expect(mockBroker.initializeWorkspace).toHaveBeenCalledWith(
        mockUser,
        'thread-1',
        'urn:ads:platform:file-service:v1:/files/abc',
      );
    });

    it('generates a threadId when none is provided', async () => {
      const { eventHandlers, mockBroker } = await connect();

      await eventHandlers['workspace-init']({
        agent: 'builder',
        workspaceTarball: 'urn:ads:platform:file-service:v1:/files/abc',
      });

      const calledThreadId = mockBroker.initializeWorkspace.mock.calls[0][1] as string;
      expect(typeof calledThreadId).toBe('string');
      expect(calledThreadId.length).toBeGreaterThan(0);
    });

    it('emits error when agent is not found', async () => {
      const { socket, eventHandlers, getAgent } = await connect();
      getAgent.mockResolvedValue(undefined);

      await eventHandlers['workspace-init']({
        agent: 'unknown-agent',
        threadId: 'thread-1',
        workspaceTarball: 'urn:ads:platform:file-service:v1:/files/abc',
      });

      expect(socket.emit).toHaveBeenCalledWith('error', expect.stringContaining('unknown-agent'));
    });

    it('emits error when workspaceTarball is missing', async () => {
      const { socket, eventHandlers } = await connect();

      await eventHandlers['workspace-init']({
        agent: 'builder',
        threadId: 'thread-1',
      });

      expect(socket.emit).toHaveBeenCalledWith('error', expect.any(String));
    });

    it('emits error when payload is not a JSON object', async () => {
      const { socket, eventHandlers } = await connect();

      await eventHandlers['workspace-init']('not-an-object');

      expect(socket.emit).toHaveBeenCalledWith('error', expect.any(String));
    });

    it('logs a warning when workspace initialization fails', async () => {
      const { socket, eventHandlers } = await connect({
        initializeWorkspace: jest.fn().mockRejectedValue(new Error('Invalid tar header')),
      });

      await eventHandlers['workspace-init']({
        agent: 'builder',
        threadId: 'thread-1',
        workspaceTarball: 'urn:ads:platform:file-service:v1:/files/abc',
      });

      expect(logger.warn).toHaveBeenCalledWith(
        'Workspace initialization failed for agent builder.',
        expect.objectContaining({
          context: 'AgentRouter',
          tenant: 'urn:ads:platform:tenant-service:v2:/tenants/test',
          user: 'Alice (ID: user-1)',
          threadId: 'thread-1',
          workspaceTarball: 'urn:ads:platform:file-service:v1:/files/abc',
          error: 'Invalid tar header',
        }),
      );
      expect(socket.emit).toHaveBeenCalledWith('error', 'Invalid tar header');
    });
  });

  // -------------------------------------------------------------------------
  // workspace-update
  // -------------------------------------------------------------------------

  describe('workspace-update', () => {
    it('emits workspace-updated with counts using new writes/deletes format', async () => {
      const { socket, eventHandlers } = await connect({
        updateWorkspace: jest.fn().mockResolvedValue({
          revision: { revision: 3, updatedAt: '2026-03-23T00:02:00.000Z' },
          writeCount: 2,
          deleteCount: 1,
        }),
      });

      await eventHandlers['workspace-update']({
        agent: 'builder',
        threadId: 'thread-1',
        writes: [
          { path: 'src/app.ts', content: 'export const x = 1;' },
          { path: 'src/util.ts', content: 'export const y = 2;' },
        ],
        deletes: ['src/old.ts'],
      });

      expect(socket.emit).toHaveBeenCalledWith('workspace-updated', {
        agent: 'builder',
        threadId: 'thread-1',
        revision: 3,
        updatedAt: '2026-03-23T00:02:00.000Z',
        writeCount: 2,
        deleteCount: 1,
      });
    });

    it('passes writes and deletes correctly to the broker', async () => {
      const { eventHandlers, mockBroker } = await connect();

      const writes = [{ path: 'src/app.ts', content: 'export const x = 1;' }];
      const deletes = ['src/old.ts'];

      await eventHandlers['workspace-update']({
        agent: 'builder',
        threadId: 'thread-1',
        writes,
        deletes,
      });

      expect(mockBroker.updateWorkspace).toHaveBeenCalledWith(mockUser, 'thread-1', { writes, deletes });
    });

    it('supports legacy files payload for backward compatibility', async () => {
      const { eventHandlers, mockBroker } = await connect();

      const files = [{ path: 'index.ts', content: 'export {}' }];

      await eventHandlers['workspace-update']({
        agent: 'builder',
        threadId: 'thread-1',
        files,
      });

      expect(mockBroker.updateWorkspace).toHaveBeenCalledWith(mockUser, 'thread-1', {
        writes: files,
        deletes: [],
      });
    });

    it('emits error when agent is not found', async () => {
      const { socket, eventHandlers, getAgent } = await connect();
      getAgent.mockResolvedValue(undefined);

      await eventHandlers['workspace-update']({
        agent: 'unknown-agent',
        threadId: 'thread-1',
        writes: [{ path: 'a.ts', content: '' }],
      });

      expect(socket.emit).toHaveBeenCalledWith('error', expect.stringContaining('unknown-agent'));
    });

    it('emits error when writes is not an array', async () => {
      const { socket, eventHandlers } = await connect();

      await eventHandlers['workspace-update']({
        agent: 'builder',
        threadId: 'thread-1',
        writes: 'not-an-array',
      });

      expect(socket.emit).toHaveBeenCalledWith('error', expect.any(String));
    });

    it('emits error when deletes is not an array', async () => {
      const { socket, eventHandlers } = await connect();

      await eventHandlers['workspace-update']({
        agent: 'builder',
        threadId: 'thread-1',
        deletes: 'not-an-array',
      });

      expect(socket.emit).toHaveBeenCalledWith('error', expect.any(String));
    });

    it('emits error when payload is not a JSON object', async () => {
      const { socket, eventHandlers } = await connect();

      await eventHandlers['workspace-update']('not-an-object');

      expect(socket.emit).toHaveBeenCalledWith('error', expect.any(String));
    });
  });

  // -------------------------------------------------------------------------
  // workspace-read
  // -------------------------------------------------------------------------

  describe('workspace-read', () => {
    it('emits workspace-state with revision and files on success', async () => {
      const files = [{ path: 'src/app.ts', content: 'export default {};' }];
      const { socket, eventHandlers } = await connect({
        readWorkspace: jest.fn().mockResolvedValue({
          revision: { revision: 4, updatedAt: '2026-03-23T00:03:00.000Z' },
          files,
        }),
      });

      await eventHandlers['workspace-read']({
        agent: 'builder',
        threadId: 'thread-1',
      });

      expect(socket.emit).toHaveBeenCalledWith('workspace-state', {
        agent: 'builder',
        threadId: 'thread-1',
        revision: 4,
        updatedAt: '2026-03-23T00:03:00.000Z',
        files,
      });
    });

    it('calls broker readWorkspace with correct user and threadId', async () => {
      const { eventHandlers, mockBroker } = await connect();

      await eventHandlers['workspace-read']({
        agent: 'builder',
        threadId: 'thread-1',
      });

      expect(mockBroker.readWorkspace).toHaveBeenCalledWith(mockUser, 'thread-1');
    });

    it('generates a threadId when none is provided', async () => {
      const { eventHandlers, mockBroker } = await connect();

      await eventHandlers['workspace-read']({ agent: 'builder' });

      const calledThreadId = mockBroker.readWorkspace.mock.calls[0][1] as string;
      expect(typeof calledThreadId).toBe('string');
      expect(calledThreadId.length).toBeGreaterThan(0);
    });

    it('emits error when agent is not found', async () => {
      const { socket, eventHandlers, getAgent } = await connect();
      getAgent.mockResolvedValue(undefined);

      await eventHandlers['workspace-read']({
        agent: 'unknown-agent',
        threadId: 'thread-1',
      });

      expect(socket.emit).toHaveBeenCalledWith('error', expect.stringContaining('unknown-agent'));
    });

    it('emits error when payload is not a JSON object', async () => {
      const { socket, eventHandlers } = await connect();

      await eventHandlers['workspace-read']('not-an-object');

      expect(socket.emit).toHaveBeenCalledWith('error', expect.any(String));
    });
  });
});

// ---------------------------------------------------------------------------
// Existing router contract tests
// ---------------------------------------------------------------------------

describe('Agent Router - Structured Output', () => {
  describe('REST POST response with structured output', () => {
    it('includes output field when agent returns structured output', async () => {
      // Mock agent broker that returns both text and object
      const mockBroker = {
        stream: jest.fn().mockResolvedValue({
          text: 'Sample response text',
          object: { result: 'success', data: [1, 2, 3] },
        }),
      };

      // Verify the output shape matches what client expects
      const result = await mockBroker.stream();
      expect(result).toHaveProperty('text');
      expect(result).toHaveProperty('object');
      expect(result.object).toBeDefined();
      expect(result.object.result).toBe('success');
    });

    it('includes null output when agent does not return structured output', async () => {
      const mockBroker = {
        stream: jest.fn().mockResolvedValue({
          text: 'Text-only response',
          object: null,
        }),
      };

      const result = await mockBroker.stream();
      expect(result).toHaveProperty('text');
      expect(result).toHaveProperty('object');
      expect(result.object).toBeNull();
    });
  });

  describe('WebSocket stream done event with structured output', () => {
    it('includes output field in done event', () => {
      const mockSocket = {
        emit: jest.fn(),
      };

      // Simulate the done event payload that agent router sends
      const donePayload = {
        agent: 'test-agent',
        threadId: 'thread-123',
        messageId: 'msg-456',
        replyTo: 'reply-789',
        output: { result: 'success', items: ['a', 'b'] },
        done: true,
      };

      mockSocket.emit('stream', donePayload);

      // Verify done event was emitted with output
      expect(mockSocket.emit).toHaveBeenCalledWith(
        'stream',
        expect.objectContaining({
          done: true,
          output: expect.any(Object),
        }),
      );
    });

    it('includes null output in done event when no structured output', () => {
      const mockSocket = {
        emit: jest.fn(),
      };

      const donePayload = {
        agent: 'test-agent',
        threadId: 'thread-123',
        messageId: 'msg-456',
        replyTo: 'reply-789',
        output: null,
        done: true,
      };

      mockSocket.emit('stream', donePayload);

      expect(mockSocket.emit).toHaveBeenCalledWith(
        'stream',
        expect.objectContaining({
          done: true,
          output: null,
        }),
      );
    });

    it('does not include full text concatenation in done event', () => {
      const mockSocket = {
        emit: jest.fn(),
      };

      const donePayload = {
        agent: 'test-agent',
        threadId: 'thread-123',
        messageId: 'msg-456',
        replyTo: 'reply-789',
        output: null,
        done: true,
      };

      mockSocket.emit('stream', donePayload);

      // Verify done event does NOT include a 'content' field with full text
      const callArgs = mockSocket.emit.mock.calls[0][1];
      expect(callArgs).not.toHaveProperty('content');
      expect(callArgs).not.toHaveProperty('fullText');
    });

    it('maintains thread context in done event', () => {
      const mockSocket = {
        emit: jest.fn(),
      };

      const threadId = 'thread-xyz-789';
      const messageId = 'msg-abc-456';
      const replyTo = 'parent-msg-123';

      const donePayload = {
        agent: 'test-agent',
        threadId,
        messageId,
        replyTo,
        output: { status: 'completed' },
        done: true,
      };

      mockSocket.emit('stream', donePayload);

      const callArgs = mockSocket.emit.mock.calls[0][1];
      expect(callArgs.threadId).toBe(threadId);
      expect(callArgs.messageId).toBe(messageId);
      expect(callArgs.replyTo).toBe(replyTo);
    });
  });

  describe('WebSocket text stream deltas', () => {
    it('emits text deltas during streaming without concatenation', () => {
      const mockSocket = {
        emit: jest.fn(),
      };

      // Simulate streamed text deltas (no full text accumulation)
      const textDeltas = [
        { content: 'Hello, ', delta: true },
        { content: 'this is ', delta: true },
        { content: 'streamed text.', delta: true },
      ];

      textDeltas.forEach((delta) => {
        mockSocket.emit('stream', delta);
      });

      // Verify all deltas were emitted
      expect(mockSocket.emit).toHaveBeenCalledTimes(3);
      expect(mockSocket.emit.mock.calls[0][1].content).toBe('Hello, ');
      expect(mockSocket.emit.mock.calls[1][1].content).toBe('this is ');
      expect(mockSocket.emit.mock.calls[2][1].content).toBe('streamed text.');
    });
  });

  describe('Agent configuration with outputSchema', () => {
    it('agent broker applies outputSchema from configuration', () => {
      const agentConfig: AgentConfigurations = {
        'test-agent': {
          name: 'Test Agent',
          instructions: 'Be helpful.',
          outputSchema: {
            type: 'object',
            properties: {
              answer: { type: 'string' },
              confidence: { type: 'number' },
            },
          },
        },
      };

      // Verify configuration includes outputSchema
      const agentDef = agentConfig['test-agent'];
      expect(agentDef.outputSchema).toBeDefined();
      expect(agentDef.outputSchema?.type).toBe('object');
      expect(agentDef.outputSchema?.properties).toHaveProperty('answer');
    });

    it('agent without outputSchema defaults to text-only output', () => {
      const agentConfig: AgentConfigurations = {
        'text-agent': {
          name: 'Text Agent',
          instructions: 'Give text responses.',
        },
      };

      const agentDef = agentConfig['text-agent'];
      expect(agentDef.outputSchema).toBeUndefined();
    });
  });
});

describe('getAccessScope', () => {
  const accessServiceUrl = new URL('https://access.adsp-dev.gov.ab.ca');
  const agentUserRole = 'urn:ads:platform:agent-service:agent-user';

  function callHandler(user: unknown) {
    const res = { send: jest.fn() };
    getAccessScope(accessServiceUrl)({ user } as never, res as never, jest.fn());
    return res.send.mock.calls[0][0];
  }

  it("returns the user's environment and realm without any AI involvement", () => {
    const scope = callHandler({
      id: 'user-1',
      roles: [agentUserRole],
      tenantId: { toString: () => 'urn:ads:platform:tenant-service:v2:/tenants/tenant-1' },
      isCore: false,
      token: { iss: 'https://access.adsp-dev.gov.ab.ca/auth/realms/realm-1', bearer: 'user-token' },
    });

    expect(scope).toMatchObject({
      status: 'available',
      environment: { id: 'dev', label: 'Development', readOnly: true },
      realm: { id: 'realm-1', kind: 'tenant' },
      readOnly: true,
    });
    expect(JSON.stringify(scope)).not.toContain('user-token');
  });

  it('explains a missing role instead of returning an error', () => {
    const scope = callHandler({
      id: 'user-1',
      roles: [],
      isCore: false,
      token: { iss: 'https://access.adsp-dev.gov.ab.ca/auth/realms/realm-1' },
    });

    expect(scope).toMatchObject({ status: 'unavailable', reason: 'MISSING_ROLE', missingRoles: [agentUserRole] });
  });
});

describe('deleteThread', () => {
  const logger = { debug: jest.fn(), info: jest.fn(), warn: jest.fn(), error: jest.fn() };
  const user = { id: 'user-1', name: 'Tester' };

  function createRequest(deleteResult: Promise<boolean>) {
    const broker = { deleteThread: jest.fn().mockReturnValue(deleteResult) };
    const req = {
      params: { agentId: 'AccessServiceAgent', threadId: 'thread-1' },
      user,
      tenant: { id: { toString: () => 'urn:ads:platform:tenant-service:v2:/tenants/tenant-1' } },
      agent: broker,
    };
    return { req, broker };
  }

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it("deletes the user's thread through the agent and reports it", async () => {
    const { req, broker } = createRequest(Promise.resolve(true));
    const res = { send: jest.fn() };
    const next = jest.fn();

    await deleteThread(logger as never)(req as never, res as never, next);

    expect(broker.deleteThread).toHaveBeenCalledWith(user, 'thread-1');
    expect(res.send).toHaveBeenCalledWith({ deleted: true });
    expect(next).not.toHaveBeenCalled();
    expect(logger.info).toHaveBeenCalledWith(
      'User Tester (ID: user-1) deleted thread thread-1 of agent AccessServiceAgent.',
      expect.objectContaining({ context: 'AgentRouter' }),
    );
  });

  it('reports deleted false, rather than an error, when the user has no such thread', async () => {
    const { req } = createRequest(Promise.resolve(false));
    const res = { send: jest.fn() };
    const next = jest.fn();

    await deleteThread(logger as never)(req as never, res as never, next);

    expect(res.send).toHaveBeenCalledWith({ deleted: false });
    expect(next).not.toHaveBeenCalled();
  });

  it('keeps a thread a queued request still needs, and says which request', async () => {
    const { req, broker } = createRequest(Promise.resolve(true));
    const findOpenInThread = jest.fn().mockResolvedValue({ id: 'job-1' });
    const res = { send: jest.fn() };
    const next = jest.fn();

    await deleteThread(logger as never, { service: { findOpenInThread } } as never)(req as never, res as never, next);

    expect(findOpenInThread).toHaveBeenCalledWith(
      user,
      'urn:ads:platform:tenant-service:v2:/tenants/tenant-1',
      'thread-1',
    );
    expect(broker.deleteThread).not.toHaveBeenCalled();
    expect(res.send).toHaveBeenCalledWith({ deleted: false, jobId: 'job-1' });
  });

  it('deletes a thread when no queued request needs it', async () => {
    const { req, broker } = createRequest(Promise.resolve(true));
    const findOpenInThread = jest.fn().mockResolvedValue(undefined);
    const res = { send: jest.fn() };

    await deleteThread(logger as never, { service: { findOpenInThread } } as never)(req as never, res as never, jest.fn());

    expect(broker.deleteThread).toHaveBeenCalledWith(user, 'thread-1');
    expect(res.send).toHaveBeenCalledWith({ deleted: true });
  });

  it('passes failures to the error handler', async () => {
    const error = new Error('storage failed');
    const { req } = createRequest(Promise.reject(error));
    const res = { send: jest.fn() };
    const next = jest.fn();

    await deleteThread(logger as never)(req as never, res as never, next);

    expect(next).toHaveBeenCalledWith(error);
    expect(res.send).not.toHaveBeenCalled();
  });
});
