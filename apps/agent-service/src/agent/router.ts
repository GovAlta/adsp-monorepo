import { isAllowedUser, Tenant, TenantService, UnauthorizedUserError, User } from '@abgov/adsp-service-sdk';
import { InvalidOperationError, InvalidValueError, NotFoundError } from '@core-services/core-common';
import { Request, RequestHandler, Router } from 'express';
import { Namespace as IoNamespace, Socket } from 'socket.io';
import { setTimeout as delay } from 'timers/promises';
import { v4 as uuid } from 'uuid';
import { Logger } from 'winston';
import { ServiceRoles } from './roles';
import { AgentServiceConfiguration } from './configuration';
import {
  AgentBroker,
  MemoryStatus,
  readMemoryStatus,
  readReplyUsage,
  readTokenBudgetConfig,
  ReplyUsage,
  TokenBudget,
  TokenBudgetReservation,
  TokenBudgetScope,
  UsageRecorder,
} from './model';
import { CoreUserMessage } from '@mastra/core/llm';
import { environment } from '../environments/environment';
import { resolveAccessScope } from './agents/access/discovery/scope';
import { getAccessGuideSection, isAccessGuideTopic } from './agents/access/guide';
import {
  describeStreamError,
  mapAgentStreamError,
  rateLimitedMessage,
  STREAM_ERROR_CODES,
  StreamErrorCode,
  toStreamErrorPayload,
  toStreamTripwirePayload,
  toToolErrorPayload,
} from './model/streamAbort';
import { getUsageContext, runWithUsageContext, setUsageAgent, type UsageContext } from './usage/context';
import { runWithModelWaits, setModelWaitListener, type ModelWaitListener } from './model/rateLimitWait';
import { getUsageLedger, type UsageLedger } from './usage/ledger';
import { parseTenantNames } from './usage/access';
import { getKeyUsage, startKeyUsageNamespace } from './usage/router';
import { getUserTokenExpiry } from './utils/tokenExpiry';
import type { AgentQueue } from './queue';
import { userRoom } from './queue/notifier';
import { createQueueRouter, disabledQueueSummary } from './queue/router';
import { routeMessage } from './queue/socket';
const TOKEN_EXPIRY_THRESHOLD_MS = environment.AGENT_TOKEN_EXPIRY_THRESHOLD_MS;

// Track in-progress workspace initializations to prevent concurrent init requests.
// Key format: `${tenantId}:${userId}:${threadId}`
const workspaceInitsInProgress = new Set<string>();

// Chunk types that the client understands and can render.
// Other stream parts (step-start, step-finish, finish, raw, etc.) contain
// complex non-serializable data (getters, circular refs via messageList)
// that breaks socket.io JSON serialization.
const FORWARDABLE_CHUNK_TYPES = new Set([
  'text-delta',
  'tool-call',
  'tool-result',
  'tool-error',
  'tool-output',
  'reasoning-start',
  'reasoning-delta',
  'reasoning-end',
  'error',
  'tripwire',
]);

const PROJECTABLE_TOOL_CHUNK_TYPES = new Set(['tool-call', 'tool-result', 'tool-error']);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

interface StreamMeta {
  agent: string;
  threadId: string;
  messageId: string;
  replyTo: string;
}

interface BudgetTurn {
  agent: string;
  userKey: string;
  tenant?: string;
  reservation?: TokenBudgetReservation;
}

function emitStreamError(socket: Socket, meta: StreamMeta, error: { code: StreamErrorCode; message: string }): void {
  socket.emit('stream', {
    ...meta,
    chunk: { type: 'error', payload: { code: error.code, message: error.message } },
    done: true,
  });
}

function emitMappedStreamError(socket: Socket, meta: StreamMeta, err: unknown): boolean {
  const mapped = mapAgentStreamError(err);
  if (!mapped) {
    return false;
  }

  emitStreamError(socket, meta, mapped);
  return true;
}

const HEARTBEAT_INTERVAL_MS = 15_000;

function emitHeartbeat(socket: Socket, meta: StreamMeta): void {
  if (socket.connected) {
    socket.emit('stream', { ...meta, chunk: { type: 'heartbeat', payload: { timestamp: Date.now() } } });
  }
}

/**
 * Tells the client while a model call of the reply waits for the key's token limit, and keeps the connection alive
 * through the wait, which can come before the reply's stream and its own heartbeats start.
 */
function createModelWaitNotifier(socket: Socket, meta: StreamMeta): ModelWaitListener & { stop(): void } {
  let keepAlive: NodeJS.Timeout | undefined;
  const stop = () => {
    clearInterval(keepAlive);
    keepAlive = undefined;
  };

  return {
    onWait(waitMs) {
      socket.emit('stream', { ...meta, chunk: { type: 'model-waiting', payload: { waitMs } } });
      keepAlive ??= setInterval(() => emitHeartbeat(socket, meta), HEARTBEAT_INTERVAL_MS);
    },
    onResume() {
      stop();
      socket.emit('stream', { ...meta, chunk: { type: 'model-resumed', payload: {} } });
    },
    stop,
  };
}

/** Ends a reply with a plain message, such as why a request can't be queued. */
function emitPlainStreamError(socket: Socket, meta: StreamMeta, message: string): void {
  socket.emit('stream', { ...meta, chunk: { type: 'error', payload: { message } }, done: true });
}

/**
 * Reserves the turn's share of the model key's budget, waiting in line, with the client told, when the budget frees up
 * within the live wait; a longer wait is refused, and the client can offer to queue the request instead.
 */
async function reserveOrWait(
  budget: TokenBudget,
  socket: Socket,
  waits: ModelWaitListener,
  request: Parameters<TokenBudget['reserve']>[0],
): Promise<ReturnType<TokenBudget['reserve']>> {
  const waitUntil = Date.now() + environment.AGENT_LIVE_WAIT_MAX_MS;
  let decision = budget.reserve(request);
  let waited = false;
  while (decision.allowed === false && socket.connected && Date.now() + decision.retryAfterMs <= waitUntil) {
    waited = true;
    waits.onWait(decision.retryAfterMs);
    await delay(Math.max(decision.retryAfterMs, 1000));
    decision = budget.reserve(request);
  }
  if (waited && decision.allowed) {
    waits.onResume();
  }
  return decision;
}

/** Answers a turn the shared model key cannot afford with the error chunk the client already shows. */
function emitBudgetRefusal(
  socket: Socket,
  logger: Logger,
  meta: StreamMeta,
  tenant: string | undefined,
  refusal: { scope: TokenBudgetScope; retryAfterMs: number },
): void {
  logger.info(`Refused a message to agent ${meta.agent} because its ${refusal.scope} token budget is used up.`, {
    context: 'AgentRouter',
    tenant,
    agent: meta.agent,
    scope: refusal.scope,
    retryAfterMs: refusal.retryAfterMs,
  });
  emitStreamError(socket, meta, {
    code: STREAM_ERROR_CODES.RATE_LIMITED,
    message: rateLimitedMessage(refusal.retryAfterMs),
  });
}

function recordReplyUsage(logger: Logger, budget: TokenBudget, turn: BudgetTurn, usage: ReplyUsage | undefined): void {
  if (!usage) {
    return;
  }

  budget.record({ agent: turn.agent, userKey: turn.userKey, tokens: usage.totalTokens }, turn.reservation);
  logger.info(`Agent ${turn.agent} reply used ${usage.totalTokens} tokens in ${usage.modelCalls} model calls.`, {
    context: 'AgentRouter',
    tenant: turn.tenant,
    agent: turn.agent,
    totalTokens: usage.totalTokens,
    outputTokens: usage.outputTokens,
    contextTokens: usage.contextTokens,
    modelCalls: usage.modelCalls,
  });
}

function createTokenBudget(logger: Logger): TokenBudget {
  return new TokenBudget(readTokenBudgetConfig(environment, logger), logger);
}

// Usage is informational, so a provider that reports none, or fails to, never costs the user the reply.
async function readUsage(
  logger: Logger,
  result: Parameters<typeof readReplyUsage>[0],
  toolUsage: UsageRecorder,
  meta: { agent: string; threadId: string },
): Promise<ReplyUsage | undefined> {
  try {
    return await readReplyUsage(result, toolUsage, environment.AGENT_MODEL_CONTEXT_TOKENS);
  } catch (err) {
    logger.warn(`Unable to read token usage for agent ${meta.agent} in thread ${meta.threadId}.`, {
      context: 'AgentRouter',
      error: err instanceof Error ? err.message : String(err),
    });
    return undefined;
  }
}

/** Tells the user's client whether the conversation has grown long enough that the agent may miss earlier details. */
async function emitConversationStatus(
  socket: Socket,
  logger: Logger,
  broker: AgentBroker,
  user: User,
  meta: { agent: string; threadId: string },
  reply: { contextTokens: number; memoryStatus?: MemoryStatus },
): Promise<void> {
  try {
    const status = await broker.getConversationStatus(user, meta.threadId, reply);
    socket.emit('conversation-status', { agent: meta.agent, threadId: meta.threadId, ...status });
  } catch (err) {
    logger.warn(`Unable to work out the conversation status for agent ${meta.agent} in thread ${meta.threadId}.`, {
      context: 'AgentRouter',
      error: err instanceof Error ? err.message : String(err),
    });
  }
}

interface ToolChunk {
  type: 'tool-call' | 'tool-result' | 'tool-error';
  payload: unknown;
}

function toProjectableToolChunks(candidate: unknown): ToolChunk[] {
  if (!isRecord(candidate)) {
    return [];
  }

  const type = typeof candidate.type === 'string' ? candidate.type : undefined;
  if (type && PROJECTABLE_TOOL_CHUNK_TYPES.has(type)) {
    return [{ type: type as ToolChunk['type'], payload: candidate.payload }];
  }

  const toolName = typeof candidate.toolName === 'string' ? candidate.toolName : undefined;
  const toolCallId = typeof candidate.toolCallId === 'string' ? candidate.toolCallId : undefined;
  if (!toolName || !toolCallId) {
    return [];
  }

  const chunks: ToolChunk[] = [];

  if ('args' in candidate) {
    chunks.push({
      type: 'tool-call',
      payload: {
        toolName,
        toolCallId,
        args: candidate.args,
      },
    });
  }
  if (candidate.isError === true || 'error' in candidate) {
    chunks.push({
      type: 'tool-error',
      payload: {
        toolName,
        toolCallId,
        error: 'error' in candidate ? candidate.error : candidate.result,
      },
    });
  } else if ('result' in candidate) {
    chunks.push({
      type: 'tool-result',
      payload: {
        toolName,
        toolCallId,
        result: candidate.result,
      },
    });
  }

  return chunks;
}

/**
 * Extract projectable nested tool chunks from sub-agent tool payloads.
 * Supports one nested level only. Multi-level supervisor nesting is intentionally
 * unsupported to keep projection deterministic.
 */
function getNestedToolChunks(payload: unknown): ToolChunk[] {
  if (!isRecord(payload)) {
    return [];
  }

  const containers: unknown[] = [];
  const nestedKeys = ['chunks', 'events', 'steps', 'toolCalls', 'toolResults', 'toolErrors', 'subAgentToolResults'];
  for (const key of nestedKeys) {
    if (key in payload) {
      containers.push(payload[key]);
    }
  }

  if ('result' in payload && isRecord(payload.result)) {
    for (const key of nestedKeys) {
      if (key in payload.result) {
        containers.push(payload.result[key]);
      }
    }
  }

  const nested: ToolChunk[] = [];
  for (const container of containers) {
    if (!Array.isArray(container)) {
      continue;
    }

    for (const item of container) {
      nested.push(...toProjectableToolChunks(item));
    }
  }

  return nested;
}

function isUserTokenExpired(user: User): boolean {
  const expiry = getUserTokenExpiry(user);

  return expiry !== null && expiry - TOKEN_EXPIRY_THRESHOLD_MS <= Date.now();
}

function disconnectExpiredSocket(socket: Socket, logger: Logger, user: User, tenant: Tenant): void {
  if (!socket.connected) {
    return;
  }

  logger.info(`Disconnecting socket for user ${user.name} (ID: ${user.id}) due to token expiry.`, {
    context: 'AgentRouter',
    tenant: tenant?.id?.toString(),
    user: `${user.name} (ID: ${user.id})`,
  });
  socket.emit('session-expired', {
    code: 'USER_TOKEN_EXPIRED',
    message: 'Reconnect with a fresh token.',
  });
  socket.disconnect(true);
}

export function onIoConnection(
  logger: Logger,
  budget: TokenBudget = createTokenBudget(logger),
  queue?: AgentQueue,
) {
  return (socket: Socket): void => {
    try {
      const req = socket.request as Request;
      const user = req.user;
      const tenant = req.tenant;

      if (!isAllowedUser(user, tenant.id, ServiceRoles.AgentUser)) {
        throw new UnauthorizedUserError('use agent', user);
      }

      if (isUserTokenExpired(user)) {
        disconnectExpiredSocket(socket, logger, user, tenant);
        return;
      }

      const expiry = getUserTokenExpiry(user);
      const timeToExpiry = expiry !== null ? Math.max(expiry - TOKEN_EXPIRY_THRESHOLD_MS - Date.now(), 0) : null;

      // Count the messages still being answered so that token-expiry disconnects can be deferred until each reply is
      // sent: replies only go to this socket. A message counts from when it is accepted, because thread memory and input
      // processors run before the stream starts.
      let messagesInProgress = 0;
      let disconnectDeferred = false;

      const deferredDisconnect = () => {
        if (messagesInProgress > 0) {
          // An agent response is in-flight — defer the disconnect until it completes.
          disconnectDeferred = true;
          logger.info(
            `Deferring token-expiry disconnect for user ${user.name} (ID: ${user.id}) while a message is in progress.`,
            {
              context: 'AgentRouter',
              tenant: tenant?.id?.toString(),
              user: `${user.name} (ID: ${user.id})`,
            },
          );
          return;
        }
        disconnectExpiredSocket(socket, logger, user, tenant);
      };

      const expiryTimeout = timeToExpiry !== null ? setTimeout(() => deferredDisconnect(), timeToExpiry) : null;

      // Updates to the user's queued requests are pushed to this room.
      void socket.join(userRoom(tenant.id.toString(), user.id));

      logger.info(`User ${user.name} (ID: ${user.id}) connected.`, {
        context: 'AgentRouter',
        tenant: tenant?.id?.toString(),
        user: `${user.name} (ID: ${user.id})`,
      });

      // Lazy configuration loader — fetches once and caches the promise so
      // concurrent event handlers share the same in-flight request.
      // All socket.on() handlers are registered synchronously below, so no
      // client events are dropped while configuration is loading.
      let configurationPromise: Promise<AgentServiceConfiguration> | null = null;
      const getConfiguration = () => {
        if (!configurationPromise) {
          configurationPromise = req.getServiceConfiguration<AgentServiceConfiguration, AgentServiceConfiguration>();
        }
        return configurationPromise;
      };

      // Every model call a message makes is attributed to its tenant, user and agent in the key's usage.
      const usageContextFor = (): UsageContext => ({
        tenantId: tenant?.id?.toString(),
        tenantName: tenant?.name,
        userId: user.id,
      });

      const onMessage = async (payload) => {
        if (isUserTokenExpired(user)) {
          disconnectExpiredSocket(socket, logger, user, tenant);
          return;
        }

        messagesInProgress += 1;
        let modelWaits: ReturnType<typeof createModelWaitNotifier> | undefined;
        try {
          if (typeof payload !== 'object') {
            throw new InvalidOperationError('payload for message must be a JSON object.');
          } else {
            const { agent, threadId: threadIdValue, messageId: messageIdValue, content, context, rawChunks } = payload;
            const threadId = threadIdValue || uuid();
            const messageId = messageIdValue || uuid();

            const aiAgent = await (await getConfiguration()).getAgent(agent);
            if (!aiAgent) {
              throw new NotFoundError('agent', agent);
            }
            setUsageAgent(agent);

            logger.info(`User ${user.name} (ID: ${user.id}) messaged agent ${agent}.`, {
              context: 'AgentRouter',
              tenant: tenant?.id?.toString(),
              user: `${user.name} (ID: ${user.id})`,
            });

            // Log agent context hint if provided (for specialist pre-selection debugging)
            if (context && typeof context === 'object' && 'agentContext' in context) {
              const agentContext = (context as Record<string, unknown>).agentContext;
              if (agentContext && typeof agentContext === 'object') {
                const { context: contextName, subtopic, specialist } = agentContext as Record<string, unknown>;
                logger.debug(
                  `Agent context hint provided: context=${contextName}, subtopic=${subtopic}, specialist=${specialist}`,
                  {
                    context: 'AgentRouter',
                    tenant: tenant?.id?.toString(),
                  },
                );
              }
            }

            let userContent: CoreUserMessage['content'];
            if (Array.isArray(content)) {
              userContent = content;
            } else if (typeof content === 'string') {
              userContent = [{ type: 'text', text: content }];
            } else {
              throw new InvalidValueError('content', 'content must string or array of text, image, or file parts.');
            }

            const replyId = uuid();
            const streamMeta = { agent, threadId, messageId: replyId, replyTo: messageId };
            modelWaits = createModelWaitNotifier(socket, streamMeta);
            setModelWaitListener(modelWaits);
            const tenantId = tenant?.id?.toString();

            // A big request, or one the user asked to queue, waits in the queue instead of running now.
            let routing: Awaited<ReturnType<typeof routeMessage>>;
            try {
              routing = await routeMessage(queue, {
                tenant,
                user,
                agent,
                threadId,
                content: userContent as unknown[],
                context: context ?? {},
                queue: payload.queue,
                jobId: payload.jobId,
                turnEstimate: budget.estimate(agent),
              });
            } catch (err) {
              if (err instanceof InvalidOperationError) {
                emitPlainStreamError(socket, streamMeta, err.message);
                return;
              }
              throw err;
            }
            if (routing.queued === true) {
              socket.emit('stream', {
                ...streamMeta,
                chunk: { type: 'queued', payload: { ...(routing.job as object), reason: routing.reason } },
                done: true,
              });
              return;
            }

            const budgetTurn: BudgetTurn = { agent, userKey: `${tenantId}:${user.id}`, tenant: tenantId };
            const budgetDecision = await reserveOrWait(budget, socket, modelWaits, {
              agent,
              userKey: budgetTurn.userKey,
              estimate: budget.estimate(agent),
            });
            if (budgetDecision.allowed === false) {
              // Counted in the key's usage too, so the platform team can see messages turned away.
              getUsageLedger()?.record({ ...getUsageContext(), model: '', outcome: 'refused' });
              emitBudgetRefusal(socket, logger, streamMeta, tenantId, budgetDecision);
              return;
            }
            budgetTurn.reservation = budgetDecision.reservation;

            // Thread memory and input processors (such as prompt injection detection) run before the stream starts.
            const requestStartTime = Date.now();
            const toolUsage = new UsageRecorder();
            let result: Awaited<ReturnType<typeof aiAgent.stream>>;
            try {
              result = await aiAgent.stream(
                user,
                threadId,
                {
                  role: 'user',
                  content: userContent,
                },
                routing.context,
                toolUsage,
                routing.turn,
              );
            } catch (err) {
              // A model call made before the stream starts, such as the prompt injection check, can be rate limited.
              if (emitMappedStreamError(socket, streamMeta, err)) {
                return;
              }
              throw err;
            }

            // Send periodic heartbeats during streaming to prevent reverse proxy
            // (e.g. OpenShift HAProxy route) from timing out the WebSocket connection
            // during long LLM thinking or tool execution gaps.
            const streamStartTime = Date.now();
            const preStreamDurationMs = streamStartTime - requestStartTime;
            const heartbeatInterval = setInterval(() => emitHeartbeat(socket, streamMeta), HEARTBEAT_INTERVAL_MS);
            // Observational memory reports its token counts before each model call; the last report is the current one.
            let memoryStatus: MemoryStatus | undefined;
            try {
              if (rawChunks === true) {
                const projector = await aiAgent.createProjector(user, threadId);
                const projectWorkspaceChange = async (type: string, payload: unknown) => {
                  if (type === 'tool-call') {
                    projector.onToolCall(payload);
                  } else if (type === 'tool-error') {
                    projector.onToolError(payload);
                  } else if (type === 'tool-result') {
                    const workspaceChange = await projector.onToolResult(payload);
                    if (workspaceChange) {
                      socket.emit('workspace-change', {
                        agent,
                        threadId,
                        messageId: replyId,
                        replyTo: messageId,
                        ...workspaceChange,
                      });
                    }
                  }
                };

                for await (const chunk of result.fullStream) {
                  memoryStatus = readMemoryStatus(chunk) ?? memoryStatus;
                  if (!FORWARDABLE_CHUNK_TYPES.has(chunk.type)) {
                    continue;
                  }

                  // Forward only type and payload; other properties on fullStream chunks
                  // (e.g. step-finish, finish) can contain non-serializable data
                  // (getters, circular refs via messageList) that breaks socket.io serialization.
                  const { type, payload } = chunk as { type: string; payload?: unknown };
                  socket.emit('stream', {
                    agent,
                    threadId,
                    messageId: replyId,
                    replyTo: messageId,
                    chunk: {
                      type,
                      payload:
                        type === 'error'
                          ? toStreamErrorPayload(payload)
                          : type === 'tripwire'
                            ? toStreamTripwirePayload(payload)
                            : type === 'tool-error'
                              ? toToolErrorPayload(payload)
                              : payload,
                    },
                  });

                  await projectWorkspaceChange(type, payload);

                  // One-level nested projection support for sub-agent tool chunks.
                  for (const nested of getNestedToolChunks(payload)) {
                    await projectWorkspaceChange(nested.type, nested.payload);
                  }
                }
              } else {
                for await (const content of result.textStream) {
                  socket.emit('stream', {
                    agent,
                    threadId,
                    messageId: replyId,
                    replyTo: messageId,
                    content,
                  });
                }
              }

              let output: unknown;
              const streamLoopDurationMs = Date.now() - streamStartTime;
              try {
                output = await result.object;
              } catch (err) {
                logger.warn(
                  `Invalid structured output produced for agent ${agent}; falling back to text output only.`,
                  {
                    context: 'AgentRouter',
                    tenant: tenant?.id?.toString(),
                    user: `${user.name} (ID: ${user.id})`,
                    error: err instanceof Error ? err.message : String(err),
                  },
                );
              }

              const streamEndTime = Date.now();
              const resultObjectDurationMs = streamEndTime - streamStartTime - streamLoopDurationMs;
              const totalDurationMs = streamEndTime - requestStartTime;
              logger.info(
                `Stream complete for agent ${agent}: total=${totalDurationMs}ms, preStream=${preStreamDurationMs}ms, streamLoop=${streamLoopDurationMs}ms, resultObject=${resultObjectDurationMs}ms`,
                {
                  context: 'AgentRouter',
                  tenant: tenant?.id?.toString(),
                  user: `${user.name} (ID: ${user.id})`,
                  totalDurationMs,
                  preStreamDurationMs,
                  streamLoopDurationMs,
                },
              );

              const usage = await readUsage(logger, result, toolUsage, streamMeta);
              // A follow-up about a request in review saves its draft before the client reads it again.
              await routing.afterReply?.();
              recordReplyUsage(logger, budget, budgetTurn, usage);
              socket.emit('stream', {
                agent,
                threadId,
                messageId: replyId,
                replyTo: messageId,
                output,
                ...(usage ? { usage } : {}),
                done: true,
              });
              await aiAgent.recordResponseCompleted(user, threadId, result, { output });
              await emitConversationStatus(socket, logger, aiAgent, user, streamMeta, {
                contextTokens: usage?.contextTokens ?? 0,
                memoryStatus,
              });
            } catch (err) {
              void aiAgent.recordResponseCompleted(user, threadId, result, { error: err });
              if (!emitMappedStreamError(socket, streamMeta, err)) {
                throw err;
              }
            } finally {
              clearInterval(heartbeatInterval);
            }
          }
        } catch (err) {
          socket.emit('error', describeStreamError(err));
        } finally {
          modelWaits?.stop();
          messagesInProgress -= 1;

          // If a token-expiry disconnect was deferred while a message was
          // in progress, execute it now that the response has been delivered.
          if (messagesInProgress === 0 && disconnectDeferred) {
            disconnectDeferred = false;
            disconnectExpiredSocket(socket, logger, user, tenant);
          }
        }
      };
      socket.on('message', (payload) =>
        runWithUsageContext(usageContextFor(), () => runWithModelWaits(() => onMessage(payload))),
      );
      socket.on('workspace-init', async (payload) => {
        try {
          if (isUserTokenExpired(user)) {
            disconnectExpiredSocket(socket, logger, user, tenant);
            return;
          }

          if (typeof payload !== 'object') {
            throw new InvalidOperationError('payload for workspace-init must be a JSON object.');
          }

          const { agent, threadId: threadIdValue, workspaceTarball } = payload;
          const threadId = threadIdValue || uuid();

          if (!workspaceTarball || typeof workspaceTarball !== 'string') {
            throw new InvalidValueError('workspaceTarball', 'workspaceTarball must be a URN string.');
          }

          const aiAgent = await (await getConfiguration()).getAgent(agent);
          if (!aiAgent) {
            throw new NotFoundError('agent', agent);
          }

          // Guard against concurrent init requests for the same workspace
          const initKey = `${tenant.id}:${user.id}:${threadId}`;
          if (workspaceInitsInProgress.has(initKey)) {
            logger.info(`Workspace initialization already in progress for thread ${threadId}, skipping duplicate.`, {
              context: 'AgentRouter',
              tenant: tenant?.id?.toString(),
              user: `${user.name} (ID: ${user.id})`,
            });
            return;
          }

          workspaceInitsInProgress.add(initKey);

          logger.info(`User ${user.name} (ID: ${user.id}) initializing workspace for agent ${agent}.`, {
            context: 'AgentRouter',
            tenant: tenant?.id?.toString(),
            user: `${user.name} (ID: ${user.id})`,
          });

          let revision;
          try {
            revision = await aiAgent.initializeWorkspace(user, threadId, workspaceTarball);
          } finally {
            workspaceInitsInProgress.delete(initKey);
          }

          socket.emit('workspace-ready', {
            agent,
            threadId,
            revision: revision.revision,
            updatedAt: revision.updatedAt,
          });
        } catch (err) {
          const payloadRecord =
            typeof payload === 'object' && payload !== null ? (payload as Record<string, unknown>) : null;
          const agent = payloadRecord && typeof payloadRecord.agent === 'string' ? payloadRecord.agent : undefined;
          const threadId =
            payloadRecord && typeof payloadRecord.threadId === 'string' ? payloadRecord.threadId : undefined;
          const workspaceTarball =
            payloadRecord && typeof payloadRecord.workspaceTarball === 'string'
              ? payloadRecord.workspaceTarball
              : undefined;
          const errorMessage = err instanceof Error ? err.message : String(err);

          logger.warn(`Workspace initialization failed for agent ${agent ?? 'unknown'}.`, {
            context: 'AgentRouter',
            tenant: tenant?.id?.toString(),
            user: `${user.name} (ID: ${user.id})`,
            threadId,
            workspaceTarball,
            error: errorMessage,
          });

          socket.emit('error', errorMessage);
        }
      });
      socket.on('workspace-update', async (payload) => {
        try {
          if (isUserTokenExpired(user)) {
            disconnectExpiredSocket(socket, logger, user, tenant);
            return;
          }

          if (typeof payload !== 'object') {
            throw new InvalidOperationError('payload for workspace-update must be a JSON object.');
          }

          const { agent, threadId: threadIdValue, files, writes, deletes } = payload;
          const threadId = threadIdValue || uuid();

          if (files !== undefined && !Array.isArray(files)) {
            throw new InvalidValueError('files', 'files must be an array of { path, content } objects.');
          }

          if (writes !== undefined && !Array.isArray(writes)) {
            throw new InvalidValueError('writes', 'writes must be an array of { path, content } objects.');
          }

          if (deletes !== undefined && !Array.isArray(deletes)) {
            throw new InvalidValueError('deletes', 'deletes must be an array of file paths.');
          }

          const aiAgent = await (await getConfiguration()).getAgent(agent);
          if (!aiAgent) {
            throw new NotFoundError('agent', agent);
          }

          const result = await aiAgent.updateWorkspace(user, threadId, {
            writes: Array.isArray(writes) ? writes : Array.isArray(files) ? files : [],
            deletes: Array.isArray(deletes) ? deletes : [],
          });

          socket.emit('workspace-updated', {
            agent,
            threadId,
            revision: result.revision.revision,
            updatedAt: result.revision.updatedAt,
            writeCount: result.writeCount,
            deleteCount: result.deleteCount,
          });
        } catch (err) {
          socket.emit('error', err.message);
        }
      });
      socket.on('workspace-read', async (payload) => {
        try {
          if (isUserTokenExpired(user)) {
            disconnectExpiredSocket(socket, logger, user, tenant);
            return;
          }

          if (typeof payload !== 'object') {
            throw new InvalidOperationError('payload for workspace-read must be a JSON object.');
          }

          const { agent, threadId: threadIdValue } = payload;
          const threadId = threadIdValue || uuid();

          const aiAgent = await (await getConfiguration()).getAgent(agent);
          if (!aiAgent) {
            throw new NotFoundError('agent', agent);
          }

          const result = await aiAgent.readWorkspace(user, threadId);

          socket.emit('workspace-state', {
            agent,
            threadId,
            revision: result.revision.revision,
            updatedAt: result.revision.updatedAt,
            files: result.files,
          });
        } catch (err) {
          socket.emit('error', err.message);
        }
      });
      socket.on('disconnect', () => {
        if (expiryTimeout) {
          clearTimeout(expiryTimeout);
        }

        logger.info(`User ${user.name} (ID: ${user.id}) disconnected.`, {
          context: 'AgentRouter',
          tenant: tenant?.id?.toString(),
          user: `${user.name} (ID: ${user.id})`,
        });
      });

      // All socket.on() handlers are now registered. Pre-warm configuration
      // and send the readiness signal once it resolves. Clients wait for this
      // message before sending workspace-update or message events.
      void getConfiguration()
        .then(() => {
          socket.send(`Connected as user ${user.name} (ID: ${user.id}) for tenant ${tenant.name}...`);
        })
        .catch((err) => {
          logger.warn(`Configuration load failed for user ${user.name} (ID: ${user.id}): ${err}`, {
            context: 'AgentRouter',
            tenant: tenant?.id?.toString(),
            user: `${user.name} (ID: ${user.id})`,
          });
          socket.disconnect(true);
        });
    } catch (err) {
      logger.warn(`Error encountered on socket.io connection. ${err}`);
      socket.disconnect(true);
    }
  };
}

function tenantHandler(tenantService: TenantService) {
  return async (socket, next) => {
    const tenantName = socket.nsp.name?.replace(/^\//, '');
    const req = socket.request as Request;
    const user = req.user;
    req.query = socket.handshake.query;

    let tenant: Tenant;
    if (!user || user.isCore) {
      tenant = await tenantService.getTenantByName(tenantName);
    } else {
      tenant = await tenantService.getTenant(user.tenantId);
    }

    if (!tenant) {
      next(new InvalidOperationError('Tenant context is required.'));
    } else {
      req['tenant'] = tenant;

      next();
    }
  };
}

const AGENT_KEY = 'agent';
export const getAgents: RequestHandler = async function (req, res, next) {
  try {
    const configuration = await req.getServiceConfiguration<AgentServiceConfiguration, AgentServiceConfiguration>();
    const agents = await configuration.getAgents();
    res.send({ agents });
  } catch (err) {
    next(err);
  }
};

export const getAgent: RequestHandler = async function (req, res, next) {
  try {
    const { agentId } = req.params;
    const configuration = await req.getServiceConfiguration<AgentServiceConfiguration, AgentServiceConfiguration>();
    const agent = await configuration.getAgent(agentId);
    if (!agent) {
      throw new NotFoundError('Agent', agentId);
    }

    req[AGENT_KEY] = agent;
    next();
  } catch (err) {
    next(err);
  }
};

export function messageAgent(logger: Logger): RequestHandler {
  return async function (req, res, next) {
    try {
      const tenant = req.tenant;
      const user = req.user;
      const input = Array.isArray(req.body) ? req.body : [req.body];
      const agent = req[AGENT_KEY] as AgentBroker;

      logger.debug(`User ${user.name} (ID: ${user.id}) messaging agent ${agent}...`, {
        context: 'AgentRouter',
        tenant: tenant?.id?.toString(),
        user: `${user.name} (ID: ${user.id})`,
      });

      // NOTE: Currently this can't persist between messages due to horizontal scaling of pods
      // Need to share agent memory via persistent storage for a thread across requests.
      const threadId = uuid();
      const result = await runWithUsageContext(
        { tenantId: tenant?.id?.toString(), tenantName: tenant?.name, userId: user.id, agent: req.params.agentId },
        () =>
          agent.generate(
            user,
            threadId,
            input.map(({ content }) => ({ content, role: 'user' })),
          ),
      );

      logger.info(`Agent ${agent} responded to user ${user.name} (ID: ${user.id}) message.`, {
        context: 'AgentRouter',
        tenant: tenant?.id?.toString(),
        user: `${user.name} (ID: ${user.id})`,
      });

      res.send({
        agent: agent.Agent.id,
        content: result.text,
        output: result.object,
      });
    } catch (err) {
      next(err);
    }
  };
}
/**
 * Deletes one of the user's own conversation threads so a new chat starts without its context. Responds with
 * deleted false, rather than an error, when the user has no such thread, so repeating the request is harmless.
 * A thread a queued request still needs is kept, with the request's ID, and expires on its own later.
 */
export function deleteThread(logger: Logger, queue?: AgentQueue): RequestHandler {
  return async function (req, res, next) {
    try {
      const { agentId, threadId } = req.params;
      const user = req.user;
      const agent = req[AGENT_KEY] as AgentBroker;

      const openJob = await queue?.service.findOpenInThread(user, req.tenant.id.toString(), threadId);
      if (openJob) {
        res.send({ deleted: false, jobId: openJob.id });
        return;
      }

      const deleted = await agent.deleteThread(user, threadId);

      logger.info(
        `User ${user.name} (ID: ${user.id}) ${deleted ? 'deleted' : 'had no'} thread ${threadId} of agent ${agentId}.`,
        {
          context: 'AgentRouter',
          tenant: req.tenant?.id?.toString(),
          user: `${user.name} (ID: ${user.id})`,
        },
      );

      res.send({ deleted });
    } catch (err) {
      next(err);
    }
  };
}

interface AgentRouterProps {
  logger: Logger;
  tenantService: TenantService;
  /** Usage of the model key, which tenants named in AGENT_KEY_USAGE_TENANTS and core users may watch. */
  usageLedger?: UsageLedger;
  /** The socket.io namespace that pushes the key's usage to those viewers. */
  keyUsageIo?: IoNamespace;
  /** The queue of big requests; without it every request is answered live. */
  queue?: AgentQueue;
}

/** The user's own chats with an agent, newest first, each with the queued request it came from, if any. */
export function getThreads(queue?: AgentQueue): RequestHandler {
  return async (req, res, next) => {
    try {
      const { agentId } = req.params;
      const { targetId } = req.query;
      const agent = req[AGENT_KEY] as AgentBroker;
      const threads = await agent.listThreads(req.user, typeof targetId === 'string' ? targetId : undefined);
      const jobs = queue
        ? await queue.service.findByThreads(
            req.user,
            req.tenant.id.toString(),
            agentId,
            threads.map((thread) => thread.threadId),
          )
        : new Map();
      res.send({
        results: threads.map((thread) => {
          const job = jobs.get(thread.threadId);
          return job ? { ...thread, jobId: job.id, jobStatus: job.status } : thread;
        }),
      });
    } catch (err) {
      next(err);
    }
  };
}

/** The messages of one of the user's own chats, so it can be picked up again. */
export const getThreadMessages: RequestHandler = async (req, res, next) => {
  try {
    const { threadId } = req.params;
    const agent = req[AGENT_KEY] as AgentBroker;
    const messages = await agent.getThreadMessages(req.user, threadId);
    if (!messages) {
      throw new NotFoundError('thread', threadId);
    }
    res.send({ messages });
  } catch (err) {
    next(err);
  }
};

/**
 * Returns the Access Service environment and realm the user may inspect. Deterministic and AI-free; it
 * deliberately does not require the agent-user role so it can tell users which role they are missing.
 */
export function getAccessScope(accessServiceUrl: URL): RequestHandler {
  return (req, res) => {
    res.send(resolveAccessScope(req.user, accessServiceUrl));
  };
}

/**
 * Returns one topic of the documented Access Service guidance. Static and AI-free, so predefined questions about
 * documented topics are answered without a model call.
 */
export const getAccessGuide: RequestHandler = (req, res, next) => {
  const { topic } = req.params;
  if (!isAccessGuideTopic(topic)) {
    next(new NotFoundError('access guide topic', topic));
    return;
  }

  res.send(getAccessGuideSection(topic));
};

export function createAgentRouter(
  ios: IoNamespace[],
  { logger, tenantService, usageLedger, keyUsageIo, queue }: AgentRouterProps,
): Router {
  const router = Router();
  // One budget for the process, shared by every tenant namespace, since they all use the same model key.
  const budget = createTokenBudget(logger);

  router.get('/access/scope', getAccessScope(new URL(environment.KEYCLOAK_ROOT_URL)));
  router.get('/access/guide/:topic', getAccessGuide);

  if (usageLedger) {
    const tenantNames = parseTenantNames(environment.AGENT_KEY_USAGE_TENANTS);
    router.get('/usage', getKeyUsage({ ledger: usageLedger, tenantNames }));
    if (keyUsageIo) {
      startKeyUsageNamespace(keyUsageIo, {
        ledger: usageLedger,
        tenantNames,
        logger,
        tenantService,
        tokenExpiryThresholdMs: TOKEN_EXPIRY_THRESHOLD_MS,
      });
    }
  }

  router.get('/agents', getAgents);

  router.get('/agents/:agentId', getAgent, async (req, res) => {
    const agent = req[AGENT_KEY] as AgentBroker;
    res.send({
      id: req.params.agentId,
      name: agent.Agent.name,
    });
  });

  router.post('/agents/:agentId', getAgent, messageAgent(logger));

  router.get('/agents/:agentId/threads', getAgent, getThreads(queue));
  router.get('/agents/:agentId/threads/:threadId/messages', getAgent, getThreadMessages);
  router.delete('/agents/:agentId/threads/:threadId', getAgent, deleteThread(logger, queue));

  if (queue) {
    router.use(
      createQueueRouter({
        service: queue.service,
        logger,
        tenantNames: parseTenantNames(environment.AGENT_KEY_USAGE_TENANTS),
        turnEstimate: (agentId) => budget.estimate(agentId),
        createAttachmentReader: queue.createAttachmentReader,
      }),
    );
  } else {
    router.get('/jobs/summary', disabledQueueSummary);
  }

  for (const io of ios) {
    io.use(tenantHandler(tenantService));
    io.on('connection', onIoConnection(logger, budget, queue));
  }

  return router;
}
