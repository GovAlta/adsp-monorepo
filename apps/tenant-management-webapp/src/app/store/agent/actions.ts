import { AgentMessage, AgentUsage, ConversationStatus, UserContent, UserMessage } from '@core-services/app-common';
import { Dispatch } from 'redux';
import { io, Socket } from 'socket.io-client';
import { v4 as uuid } from 'uuid';
import { ErrorNotification } from '@store/notifications/actions';
import { getAccessToken } from '@store/tenant/actions';
import { AppDispatch, RootState } from '../index';
import { AccessGuideSection, AccessGuideTopic, AccessScope, AgentConfiguration, KeyUsageSummary } from './model';
import { mayStillBeSavingReply } from './chatState';
import axios from 'axios';

export const CONNECT_AGENT_ACTION = 'agent/CONNECT_AGENT';
export const CONNECT_AGENT_SUCCESS_ACTION = 'agent/CONNECT_AGENT_SUCCESS';
export const DISCONNECT_AGENT_ACTION = 'agent/DISCONNECT_AGENT';
export const DISCONNECT_AGENT_SUCCESS_ACTION = 'agent/DISCONNECT_AGENT_SUCCESS';

export const START_THREAD_ACTION = 'agent/START_THREAD';
export const CLEAR_THREAD_ACTION = 'agent/CLEAR_THREAD';
export const MESSAGE_AGENT_ACTION = 'agent/MESSAGE_AGENT';
export const LOCAL_ANSWER_ACTION = 'agent/LOCAL_ANSWER';
export const AGENT_RESPONSE_ACTION = 'agent/AGENT_RESPONSE';
export const AGENT_CONVERSATION_STATUS_ACTION = 'agent/CONVERSATION_STATUS';

export const GET_AGENTS_ACTION = 'agent/GET_AGENTS';
export const GET_AGENTS_SUCCESS_ACTION = 'agent/GET_AGENTS_SUCCESS';

export const UPDATE_AGENT_ACTION = 'agent/UPDATE_AGENT';
export const UPDATE_AGENT_SUCCESS_ACTION = 'agent/UPDATE_AGENT_SUCCESS';

export const DELETE_AGENT_ACTION = 'agent/DELETE_AGENT';
export const DELETE_AGENT_SUCCESS_ACTION = 'agent/DELETE_AGENT_SUCCESS';

export const EDIT_AGENT_ACTION = 'agent/EDIT_AGENT';
export const START_EDIT_AGENT_ACTION = 'agent/START_EDIT_AGENT';

export const NEW_PREVIEW_THREAD_ACTION = 'agent/NEW_EDITOR_PREVIEW_THREAD';

export interface ConnectAgentAction {
  type: typeof CONNECT_AGENT_ACTION;
}

export interface ConnectAgentSuccessAction {
  type: typeof CONNECT_AGENT_SUCCESS_ACTION;
}

export interface DisconnectAgentAction {
  type: typeof DISCONNECT_AGENT_ACTION;
}

export interface DisconnectAgentSuccessAction {
  type: typeof DISCONNECT_AGENT_SUCCESS_ACTION;
}

export interface StartThreadAction {
  type: typeof START_THREAD_ACTION;
  threadId: string;
  agent: string;
}

export interface ClearThreadAction {
  type: typeof CLEAR_THREAD_ACTION;
  threadId: string;
}

export interface MessageAgentAction {
  type: typeof MESSAGE_AGENT_ACTION;
  threadId: string;
  messageId: string;
  context: Record<string, unknown>;
  content: UserContent;
}

/** A question and its answer added to the chat by the app itself; neither is sent to the agent. */
export interface LocalAnswerAction {
  type: typeof LOCAL_ANSWER_ACTION;
  threadId: string;
  question: UserMessage;
  answer: AgentMessage;
}

export const TEXT_DELTA = 'text-delta';
interface TextDeltaChunk {
  type: typeof TEXT_DELTA;
  payload: {
    text: string;
  };
}

export const TOOL_CALL = 'tool-call';
interface ToolCallChunk {
  type: typeof TOOL_CALL;
  payload: {
    toolCallId: string;
    toolName: string;
  };
}

export const TOOL_CALL_RESULT = 'tool-result';
interface ToolCallResultChunk {
  type: typeof TOOL_CALL_RESULT;
  payload: {
    toolCallId: string;
    toolName: string;
    args: Record<string, unknown>;
    result: unknown;
  };
}

export const TOOL_CALL_ERROR = 'tool-error';
interface ToolCallErrorChunk {
  type: typeof TOOL_CALL_ERROR;
  payload: {
    toolCallId: string;
    toolName: string;
    args: Record<string, unknown>;
    error: unknown;
  };
}

// Emitted while a tool is still running; long-running tools use it to report progress.
export const TOOL_OUTPUT = 'tool-output';
interface ToolOutputChunk {
  type: typeof TOOL_OUTPUT;
  payload: {
    toolCallId: string;
    toolName: string;
    output: unknown;
  };
}

export const REASONING_START = 'reasoning-start';
interface ReasoningStartChunk {
  type: typeof REASONING_START;
  payload: {
    id: string;
  };
}

export const REASONING_DELTA = 'reasoning-delta';
interface ReasoningDeltaChunk {
  type: typeof REASONING_DELTA;
  payload: {
    id: string;
    text: string;
  };
}

export const REASONING_END = 'reasoning-end';
interface ReasoningEndChunk {
  type: typeof REASONING_END;
  payload: {
    id: string;
  };
}

export const ERROR = 'error';
interface ErrorChunk {
  type: typeof ERROR;
  payload: {
    code?: string;
    message: string;
    details?: unknown;
  };
}

export const TRIPWIRE = 'tripwire';
interface TripwireChunk {
  type: typeof TRIPWIRE;
  payload: {
    code?: string;
    message: string;
    details?: unknown;
  };
}

// The reply's model call is waiting for the AI service's token limit, and carries on by itself once it frees up.
export const MODEL_WAITING = 'model-waiting';
interface ModelWaitingChunk {
  type: typeof MODEL_WAITING;
  payload: {
    waitMs: number;
  };
}

export const MODEL_RESUMED = 'model-resumed';
interface ModelResumedChunk {
  type: typeof MODEL_RESUMED;
  payload: Record<string, never>;
}

export interface AgentResponseAction {
  type: typeof AGENT_RESPONSE_ACTION;
  threadId: string;
  messageId: string;
  chunk?:
    | TextDeltaChunk
    | ToolCallChunk
    | ToolCallResultChunk
    | ToolCallErrorChunk
    | ToolOutputChunk
    | ReasoningStartChunk
    | ReasoningDeltaChunk
    | ReasoningEndChunk
    | ErrorChunk
    | TripwireChunk
    | ModelWaitingChunk
    | ModelResumedChunk;
  output?: unknown;
  /** What the reply used, on the done response when the model provider reports it. */
  usage?: AgentUsage;
  done: boolean;
}

export interface AgentConversationStatusAction {
  type: typeof AGENT_CONVERSATION_STATUS_ACTION;
  threadId: string;
  status: ConversationStatus;
}

export interface GetAgentsAction {
  type: typeof GET_AGENTS_ACTION;
}

export interface GetAgentsSuccessAction {
  type: typeof GET_AGENTS_SUCCESS_ACTION;
  agents: AgentConfiguration[];
}

export interface UpdateAgentAction {
  type: typeof UPDATE_AGENT_ACTION;
  agent: AgentConfiguration;
}

export interface UpdateAgentSuccessAction {
  type: typeof UPDATE_AGENT_SUCCESS_ACTION;
  agent: AgentConfiguration;
}

export interface DeleteAgentAction {
  type: typeof DELETE_AGENT_ACTION;
  id: string;
}

export interface DeleteAgentSuccessAction {
  type: typeof DELETE_AGENT_SUCCESS_ACTION;
  id: string;
}

export interface StartEditAgentAction {
  type: typeof START_EDIT_AGENT_ACTION;
  agent: AgentConfiguration;
}

export interface EditAgentAction {
  type: typeof EDIT_AGENT_ACTION;
  agent: AgentConfiguration;
}

export interface NewPreviewThreadAction {
  type: typeof NEW_PREVIEW_THREAD_ACTION;
  threadId: string;
}

export type AgentActionTypes =
  | ConnectAgentAction
  | ConnectAgentSuccessAction
  | DisconnectAgentAction
  | DisconnectAgentSuccessAction
  | StartThreadAction
  | ClearThreadAction
  | MessageAgentAction
  | LocalAnswerAction
  | AgentResponseAction
  | AgentConversationStatusAction
  | GetAgentsAction
  | GetAgentsSuccessAction
  | UpdateAgentAction
  | UpdateAgentSuccessAction
  | DeleteAgentAction
  | DeleteAgentSuccessAction
  | StartEditAgentAction
  | EditAgentAction
  | NewPreviewThreadAction;

// Grace period (ms) before surfacing a disconnect to the UI.
// Normal token-renewal reconnections complete in ~1-2 s, so 5 s is a generous
// buffer while still surfacing genuine outages.
const DISCONNECT_GRACE_MS = 5_000;

let socket: Socket;
let disconnectGraceTimer: ReturnType<typeof setTimeout> | null = null;

interface QueuedMessage {
  threadId: string;
  messageId: string;
  agent: string;
  content: UserContent;
  context: Record<string, unknown>;
}
let queuedMessages: QueuedMessage[] = [];

// Throttle stream chunk dispatches to one batch per animation frame to prevent
// "Maximum update depth exceeded" when chunks arrive faster than React can render.
let pendingChunks: Array<{
  threadId: string;
  messageId: string;
  chunk: unknown;
  output?: unknown;
  usage?: AgentUsage;
  done: boolean;
}> = [];
let rafId: number | null = null;

function flushStreamChunks(dispatch: Dispatch) {
  const chunks = pendingChunks;
  pendingChunks = [];
  rafId = null;
  for (const { threadId, messageId, chunk, output, usage, done } of chunks) {
    dispatch({ type: AGENT_RESPONSE_ACTION, threadId, messageId, chunk, output, usage, done });
  }
}

function clearGraceTimer() {
  if (disconnectGraceTimer !== null) {
    clearTimeout(disconnectGraceTimer);
    disconnectGraceTimer = null;
  }
}

/** Connection options shared by every agent-service socket: a fresh token on each (re)connect, and quick retries. */
function agentSocketOptions(dispatch: AppDispatch) {
  return {
    transports: ['websocket'],
    withCredentials: true,
    reconnection: true,
    reconnectionDelay: 1000,
    reconnectionDelayMax: 5000,
    auth: async (cb: (data: object) => void) => {
      try {
        const token = await dispatch(getAccessToken());
        cb({ token });
      } catch {
        // Token retrieval failed and connection (using auth result) will also fail after.
        cb(null as unknown as object);
      }
    },
  };
}

export function connectAgent() {
  return async (dispatch: AppDispatch, getState: () => RootState) => {
    dispatch({ type: CONNECT_AGENT_ACTION });

    clearGraceTimer();

    // Tear down any existing socket regardless of its connection state. A socket
    // that never connected is still actively retrying (reconnection: true), and
    // guarding on `connected` would leave that retry loop running as a zombie.
    if (socket) {
      socket.disconnect();
    }

    const { config } = getState();

    socket = io(config.serviceUrls?.agentServiceApiUrl || 'localhost:3380', agentSocketOptions(dispatch));

    socket.on('connect', () => {
      clearGraceTimer();
      dispatch({ type: CONNECT_AGENT_SUCCESS_ACTION });

      // Flush any messages queued while the socket was briefly disconnected.
      while (queuedMessages.length > 0 && socket.connected) {
        const queued = queuedMessages.shift();
        if (queued) {
          socket.send({
            threadId: queued.threadId,
            messageId: queued.messageId,
            agent: queued.agent,
            content: queued.content,
            context: queued.context,
            rawChunks: true,
          });
        }
      }
    });

    socket.on('disconnect', (reason) => {
      // Start a grace period instead of immediately marking as disconnected.
      // If the socket reconnects within the window the UI never notices.
      clearGraceTimer();
      disconnectGraceTimer = setTimeout(() => {
        disconnectGraceTimer = null;
        // Grace period expired without reconnection — surface the disconnect.
        dispatch({ type: DISCONNECT_AGENT_SUCCESS_ACTION });
        queuedMessages = [];
      }, DISCONNECT_GRACE_MS);

      if (reason === 'io server disconnect') {
        // Server forcefully disconnected (e.g. token expiry). socket.io will not
        // auto-reconnect for this reason, so reconnect manually. The auth callback
        // will fetch a fresh token.
        socket.connect();
      }
    });

    socket.on('session-expired', () => {
      // Server is about to disconnect due to token expiry.
      // Reconnect promptly — the auth callback will fetch a fresh token.
      socket.connect();
    });

    socket.on('stream', (message) => {
      const { threadId, messageId, chunk, output, usage, done } = message;
      // Heartbeat chunks are keep-alive signals to prevent proxy timeouts; ignore them.
      if (chunk?.type === 'heartbeat') {
        return;
      }
      // Batch chunk dispatches to one per animation frame to avoid overwhelming React.
      pendingChunks.push({ threadId, messageId, chunk, output, usage, done });
      if (rafId === null) {
        rafId = requestAnimationFrame(() => flushStreamChunks(dispatch));
      }
    });
    socket.on(
      'conversation-status',
      ({ threadId, contextTokens, contextWindowTokens, state, reason, messageLimit }) => {
        dispatch({
          type: AGENT_CONVERSATION_STATUS_ACTION,
          threadId,
          status: { contextTokens, contextWindowTokens, state, reason, messageLimit },
        });
      },
    );
    socket.on('error', (err) => {
      dispatch(ErrorNotification({ message: err }));
    });
  };
}

export function disconnectAgent() {
  return async (dispatch: Dispatch) => {
    clearGraceTimer();
    queuedMessages = [];
    dispatch({ type: DISCONNECT_AGENT_ACTION });

    // Disconnect whenever a socket exists, not only when it is connected.
    // `socket.disconnect()` also aborts any in-progress reconnection attempts,
    // which is exactly what a never-connected (failing) socket is doing.
    if (socket) {
      socket.disconnect();
    }
  };
}

export function startThread(agent: string, threadId: string) {
  return { type: START_THREAD_ACTION, agent, threadId };
}

export function clearThread(threadId: string) {
  return { type: CLEAR_THREAD_ACTION, threadId };
}

/**
 * Discards a conversation so a new chat starts without its context: drops its messages still waiting to be sent,
 * removes it from the store, and optionally asks agent-service to delete it. Leave deleteOnServer off while a reply
 * is still being saved; the thread then expires on the server on its own.
 */
export function discardThread(threadId: string, { deleteOnServer }: { deleteOnServer: boolean }) {
  return async (dispatch: AppDispatch, getState: () => RootState): Promise<void> => {
    const { agent, config } = getState();
    const agentId = agent.threads[threadId]?.agent;

    queuedMessages = queuedMessages.filter((queued) => queued.threadId !== threadId);
    dispatch(clearThread(threadId));

    if (!deleteOnServer || !agentId) {
      return;
    }

    try {
      const threadUrl = new URL(
        `/agent/v1/agents/${encodeURIComponent(agentId)}/threads/${encodeURIComponent(threadId)}`,
        config.serviceUrls?.agentServiceApiUrl || 'http://localhost:3380',
      );
      const token = await dispatch(getAccessToken());
      await axios.delete(threadUrl.href, { headers: { Authorization: `Bearer ${token}` } });
    } catch {
      // Deliberately not shown to the user: the conversation is already cleared here, and the server deletes the
      // thread on its own when it expires.
    }
  };
}

/**
 * Discards a conversation when the user resets the chat. It is deleted on the server unless a reply may still be being
 * saved to it; it then expires on its own.
 */
export function resetThread(threadId: string) {
  return (dispatch: AppDispatch, getState: () => RootState): Promise<void> => {
    const { threadMessages, messages } = getState().agent;
    const threadHistory = (threadMessages[threadId] ?? []).map((messageId) => messages[messageId]).filter(Boolean);

    return dispatch(discardThread(threadId, { deleteOnServer: !mayStillBeSavingReply(threadHistory) }));
  };
}

export function messageAgent(threadId: string, context: Record<string, unknown>, content: UserContent) {
  return async (dispatch: Dispatch, getState: () => RootState) => {
    const messageId = uuid();
    dispatch({ type: MESSAGE_AGENT_ACTION, threadId, messageId, content, context });

    const { agent } = getState();
    const thread = agent.threads[threadId];
    if (thread) {
      if (socket?.connected) {
        socket.send({ threadId, messageId, agent: thread.agent, content, context, rawChunks: true });
      } else {
        // Socket is briefly disconnected (e.g. token renewal). Queue the message
        // so it is sent automatically once the connection is re-established.
        queuedMessages.push({ threadId, messageId, agent: thread.agent, content, context });
      }
    }
  };
}

/** Reads an agent-service resource that is decided without AI, using the signed-in user's token. */
async function getAgentServiceResource<T>(dispatch: AppDispatch, getState: () => RootState, path: string): Promise<T> {
  const { config } = getState();
  const resourceUrl = new URL(path, config.serviceUrls?.agentServiceApiUrl || 'http://localhost:3380');

  const token = await dispatch(getAccessToken());
  const { data } = await axios.get<T>(resourceUrl.href, {
    headers: { Authorization: `Bearer ${token}` },
  });

  return data;
}

/**
 * Reads the Access Service environment and realm the user may inspect. The result is decided by
 * agent-service from the user's token, without AI, so it can be shown before any chat starts.
 */
export function getAccessScope() {
  return (dispatch: AppDispatch, getState: () => RootState): Promise<AccessScope> =>
    getAgentServiceResource<AccessScope>(dispatch, getState, '/agent/v1/access/scope');
}

/** Reads one topic of the documented Access Service guide. agent-service serves it without AI. */
export function getAccessGuide(topic: AccessGuideTopic) {
  return (dispatch: AppDispatch, getState: () => RootState): Promise<AccessGuideSection> =>
    getAgentServiceResource<AccessGuideSection>(
      dispatch,
      getState,
      `/agent/v1/access/guide/${encodeURIComponent(topic)}`,
    );
}

/**
 * Reads the usage of the model key every agent shares. Only the platform team may see it, so agent-service answers
 * 403 to everyone else, and the caller hides the usage then.
 */
export function getKeyUsage() {
  return (dispatch: AppDispatch, getState: () => RootState): Promise<KeyUsageSummary> =>
    getAgentServiceResource<KeyUsageSummary>(dispatch, getState, '/agent/v1/usage');
}

/**
 * Watches the model key's usage live on its own connection, so it never disturbs an open chat. Returns a function that
 * stops watching.
 */
export function watchKeyUsage(onUsage: (usage: KeyUsageSummary) => void, onError: (message: string) => void) {
  return (dispatch: AppDispatch, getState: () => RootState): (() => void) => {
    const { config } = getState();
    const serviceUrl = (config.serviceUrls?.agentServiceApiUrl || 'localhost:3380').replace(/\/+$/, '');

    const usageSocket = io(`${serviceUrl}/_key-usage`, { ...agentSocketOptions(dispatch), forceNew: true });
    usageSocket.on('key-usage', onUsage);
    usageSocket.on('connect_error', (err: Error) =>
      onError(err?.message || 'Could not connect to agent service to show live usage.'),
    );
    usageSocket.on('disconnect', (reason) => {
      // The server ends the connection when the token expires; reconnect, which sends a fresh one.
      if (reason === 'io server disconnect') {
        usageSocket.connect();
      }
    });

    return () => {
      usageSocket.disconnect();
    };
  };
}

/** Adds a question and an answer the app wrote itself to the chat, without sending either to the agent. */
export function addLocalAnswer(
  threadId: string,
  question: UserContent,
  answer: string,
  caption: string,
): LocalAnswerAction {
  return {
    type: LOCAL_ANSWER_ACTION,
    threadId,
    question: { id: uuid(), threadId, from: 'user', content: question },
    answer: { id: uuid(), threadId, from: 'agent', content: answer, caption, streaming: false, toolCalls: [] },
  };
}

export const ACCESS_GUIDE_CAPTION = 'From the Access Service guide (no AI used)';

/**
 * Answers a question with a topic of the Access Service guide, so no model call is needed. If the guide cannot be
 * read, the question is sent to the agent instead.
 */
export function answerFromAccessGuide(
  threadId: string,
  topic: AccessGuideTopic,
  context: Record<string, unknown>,
  question: UserContent,
) {
  return async (dispatch: AppDispatch): Promise<void> => {
    try {
      const guide = await dispatch(getAccessGuide(topic));
      dispatch(addLocalAnswer(threadId, question, guide.markdown, ACCESS_GUIDE_CAPTION));
    } catch {
      await dispatch(messageAgent(threadId, context, question));
    }
  };
}

export function getAgents() {
  return async (dispatch: AppDispatch, getState: () => RootState) => {
    try {
      dispatch({ type: GET_AGENTS_ACTION });

      const { config } = getState();

      const agentsConfigurationUrl = new URL(
        '/configuration/v2/configuration/platform/agent-service/latest',
        config.serviceUrls?.configurationServiceApiUrl,
      );

      let token = await dispatch(getAccessToken());
      const { data: tenant } = await axios.get<Record<string, Omit<AgentConfiguration, 'id'>>>(
        agentsConfigurationUrl.href,
        {
          headers: { Authorization: `Bearer ${token}` },
        },
      );
      token = await dispatch(getAccessToken());
      const { data: core } = await axios.get<Record<string, Omit<AgentConfiguration, 'id'>>>(
        agentsConfigurationUrl.href,
        {
          headers: { Authorization: `Bearer ${token}` },
          params: { core: true },
        },
      );

      return dispatch({
        type: GET_AGENTS_SUCCESS_ACTION,
        agents: [
          ...Object.entries(tenant || {}).map(([key, config]) => ({ ...config, id: key })),
          ...Object.entries(core || {}).map(([key, config]) => ({ ...config, id: key, core: true })),
        ],
      });
    } catch (err) {
      dispatch(ErrorNotification({ message: err }));
    }
  };
}

export function updateAgent(agent: AgentConfiguration) {
  return async (dispatch: AppDispatch, getState: () => RootState) => {
    try {
      dispatch({ type: UPDATE_AGENT_ACTION, agent });

      const { config } = getState();

      const agentsConfigurationUrl = new URL(
        '/configuration/v2/configuration/platform/agent-service',
        config.serviceUrls?.configurationServiceApiUrl,
      );

      const token = await dispatch(getAccessToken());
      const { data } = await axios.patch<{ latest: { configuration: Record<string, AgentConfiguration> } }>(
        agentsConfigurationUrl.href,
        { operation: 'UPDATE', update: { [agent.id]: agent } },
        {
          headers: { Authorization: `Bearer ${token}` },
        },
      );

      return dispatch({
        type: UPDATE_AGENT_SUCCESS_ACTION,
        agent: data.latest.configuration[agent.id],
      });
    } catch (err) {
      dispatch(ErrorNotification({ message: err }));
    }
  };
}

export function deleteAgent(id: string) {
  return async (dispatch: AppDispatch, getState: () => RootState) => {
    try {
      dispatch({ type: DELETE_AGENT_ACTION, id });

      const { config } = getState();

      const agentsConfigurationUrl = new URL(
        '/configuration/v2/configuration/platform/agent-service',
        config.serviceUrls?.configurationServiceApiUrl,
      );

      const token = await dispatch(getAccessToken());
      await axios.patch(
        agentsConfigurationUrl.href,
        { operation: 'DELETE', property: id },
        {
          headers: { Authorization: `Bearer ${token}` },
        },
      );

      return dispatch({
        type: DELETE_AGENT_SUCCESS_ACTION,
        id,
      });
    } catch (err) {
      dispatch(ErrorNotification({ message: err }));
    }
  };
}

export function newPreviewThread(): NewPreviewThreadAction {
  return {
    type: NEW_PREVIEW_THREAD_ACTION,
    threadId: uuid(),
  };
}

export function startEditAgent(id: string) {
  return async (dispatch: AppDispatch, getState: () => RootState) => {
    const { agent } = getState();

    let toEdit = agent.agents[id];
    if (!toEdit) {
      const result = await dispatch(getAgents());
      if (result?.type === GET_AGENTS_SUCCESS_ACTION) {
        toEdit = result.agents.find((agent) => agent.id === id);
      }
    }

    if (toEdit) {
      dispatch({ type: START_EDIT_AGENT_ACTION, agent: toEdit });
      dispatch(newPreviewThread());
    }
  };
}
export function editAgent(agent: AgentConfiguration) {
  return {
    type: EDIT_AGENT_ACTION,
    agent,
  };
}
