import { AgentMessage, Message, QueuedRequest, ToolCall } from '@core-services/app-common';
import { JOB_UPDATED_ACTION, JobUpdatedAction } from '../agentJobs/api';
import type { AgentJobView } from '../agentJobs/model';
import {
  AGENT_CONVERSATION_STATUS_ACTION,
  AGENT_RESPONSE_ACTION,
  AgentActionTypes,
  AgentResponseAction,
  CLEAR_THREAD_ACTION,
  CONNECT_AGENT_ACTION,
  CONNECT_AGENT_SUCCESS_ACTION,
  DELETE_AGENT_SUCCESS_ACTION,
  DISCONNECT_AGENT_ACTION,
  DISCONNECT_AGENT_SUCCESS_ACTION,
  EDIT_AGENT_ACTION,
  ERROR,
  GET_AGENTS_ACTION,
  GET_AGENTS_SUCCESS_ACTION,
  LOAD_THREAD_ACTION,
  LOCAL_ANSWER_ACTION,
  MESSAGE_AGENT_ACTION,
  MODEL_WAITING,
  NEW_PREVIEW_THREAD_ACTION,
  QUEUED,
  REASONING_DELTA,
  REASONING_END,
  REASONING_START,
  START_EDIT_AGENT_ACTION,
  START_THREAD_ACTION,
  TEXT_DELTA,
  TOOL_CALL,
  TOOL_CALL_ERROR,
  TOOL_CALL_RESULT,
  TOOL_OUTPUT,
  TRIPWIRE,
  UPDATE_AGENT_ACTION,
  UPDATE_AGENT_SUCCESS_ACTION,
} from './actions';
import { ACCESS_SERVICE_AGENT_ID, AgentState } from './model';

const defaultState: AgentState = {
  connected: false,
  threads: {},
  threadMessages: {},
  messages: {},
  conversationStatus: {},
  targetJobs: {},
  availableTools: [
    {
      id: 'fileDownloadTool',
      description:
        'Tool for downloading files from the file service using a UUID or ADSP URN.' +
        ' Note that binary files generally cannot be processed by models.',
    },
    {
      id: 'schemaDefinitionTool',
      description:
        'Tool for getting ADSP JSON schemas https://adsp.alberta.ca/standard.v1.schema.json' +
        ' and https://adsp.alberta.ca/common.v1.schema.json',
    },
    {
      id: 'formConfigurationRetrievalTool',
      description:
        'Tool for getting Form Definition configuration. Note that formDefinitionId is ' +
        'passed via the runtime context rather than via the input.',
    },
    {
      id: 'formConfigurationUpdateTool',
      description:
        'Tool for updating Form Definition configuration. Note that formDefinitionId is ' +
        'passed via the runtime context rather than via the input.',
    },
    {
      id: 'pdfConfigurationRetrievalTool',
      description:
        'Tool for getting PDF configuration. Note that pdfConfigurationId is ' +
        'passed via the runtime context rather than via the input.',
    },
    {
      id: 'pdfConfigurationUpdateTool',
      description:
        'Tool for updating PDF configuration. Note that pdfConfigurationId is ' +
        'passed via the runtime context rather than via the input.',
    },
    {
      id: 'rendererCatalogTool',
      description:
        'Tool for validating that schema and UI combinations have matching JSONForms renderers. ' +
        'Returns matching renderers with their constraints and provides fallback guidance when no renderer is available.',
    },
  ],
  agents: {},
  editor: {
    agent: null,
    threadId: null,
    hasChanges: false,
    stalePreview: false,
  },
  busy: {
    connecting: false,
    disconnecting: false,
    loading: false,
    saving: false,
  },
};

const DEFAULT_STREAM_ERROR_MESSAGE = 'The agent stopped unexpectedly. Anything already saved is in the editor.';

function outputToText(output: unknown): string {
  if (typeof output === 'string') {
    return output;
  }
  if (output && typeof output === 'object') {
    const candidate = output as Record<string, unknown>;
    if (typeof candidate.text === 'string') {
      return candidate.text;
    }
    if (typeof candidate.answer === 'string') {
      return candidate.answer;
    }
    if (typeof candidate.response === 'string') {
      return candidate.response;
    }
    if (typeof candidate.message === 'string') {
      return candidate.message;
    }

    if (typeof candidate.result === 'string') {
      return candidate.result;
    }
    if (candidate.result && typeof candidate.result === 'object') {
      const nested = candidate.result as Record<string, unknown>;
      if (typeof nested.response === 'string') return nested.response;
      if (typeof nested.message === 'string') return nested.message;
      if (typeof nested.text === 'string') return nested.text;
      if (typeof nested.answer === 'string') return nested.answer;
    }

    if (typeof candidate.content === 'string') {
      return candidate.content;
    }
    if (typeof candidate.markdown === 'string') {
      return candidate.markdown;
    }

    try {
      return JSON.stringify(candidate, null, 2);
    } catch {
      return '';
    }
  }

  return '';
}

function getToolFallbackText(message: AgentMessage): string {
  for (let i = message.toolCalls.length - 1; i >= 0; i--) {
    const toolCall = message.toolCalls[i];
    const resultText = outputToText(toolCall.result);
    if (resultText.trim().length > 0) {
      return resultText;
    }

    const errorText = outputToText(toolCall.error);
    if (errorText.trim().length > 0) {
      return errorText;
    }
  }

  return '';
}

/** The parts of a queued request the chat shows in place of the reply. */
function toQueuedRequest({
  id,
  status,
  timing,
  position,
  estimatedStart,
  progress,
  error,
  startedAt,
}: AgentJobView): QueuedRequest {
  return { id, status, timing, position, estimatedStart, progress, error, startedAt };
}

/** Shows the latest state of a request in every chat reply it was queued from. */
function updateQueuedReplies(messages: AgentState['messages'], job: AgentJobView): AgentState['messages'] {
  let updated: AgentState['messages'] | undefined;
  for (const [id, message] of Object.entries(messages)) {
    if (message.from === 'agent' && message.queued?.job.id === job.id) {
      updated = updated ?? { ...messages };
      updated[id] = { ...message, queued: { ...message.queued, job: toQueuedRequest(job) } };
    }
  }
  return updated ?? messages;
}

function recordTargetJob(targetJobs: AgentState['targetJobs'], job: AgentJobView): AgentState['targetJobs'] {
  return job.target?.id ? { ...targetJobs, [job.target.id]: job } : targetJobs;
}

function withoutMessages(messages: AgentState['messages'], messageIds: string[]): AgentState['messages'] {
  const remaining = { ...messages };
  for (const id of messageIds) {
    delete remaining[id];
  }
  return remaining;
}

/** An earlier chat replaces whatever the store held for the thread. */
function loadThread(state: AgentState, threadId: string, agent: string, loaded: Message[]): AgentState {
  const messages = withoutMessages(state.messages, state.threadMessages[threadId] ?? []);
  for (const message of loaded) {
    messages[message.id] = message;
  }
  return {
    ...state,
    threads: { ...state.threads, [threadId]: { id: threadId, agent } },
    threadMessages: { ...state.threadMessages, [threadId]: loaded.map(({ id }) => id) },
    messages,
  };
}

function processResponseChunk(
  message: AgentMessage,
  action: AgentResponseAction,
  useAccessOutputFallback = false,
): AgentMessage {
  if (action.done) {
    const outputText = useAccessOutputFallback ? outputToText(action.output) : '';
    const fallbackText =
      outputText.trim().length > 0 ? outputText : useAccessOutputFallback ? getToolFallbackText(message) : '';
    message = {
      ...message,
      streaming: false,
      content: message.content?.trim().length ? message.content : fallbackText,
      output: action.output ?? message.output,
      ...(action.usage ? { usage: action.usage } : {}),
    };
  }

  if (action.chunk?.type === MODEL_WAITING) {
    return { ...message, waitingMs: action.chunk.payload.waitMs };
  }
  // Anything else the reply sends means it is no longer waiting.
  if (message.waitingMs && (action.chunk || action.done)) {
    message = { ...message, waitingMs: undefined };
  }

  switch (action.chunk?.type) {
    case TEXT_DELTA:
      return {
        ...message,
        content: message.content + action.chunk.payload.text,
      };
    case TOOL_CALL:
      // Tool is being invoked - create pending entry
      return {
        ...message,
        toolCalls: [
          ...message.toolCalls,
          {
            toolCallId: action.chunk.payload.toolCallId,
            toolName: action.chunk.payload.toolName,
            args: {},
          },
        ],
      };
    case TOOL_CALL_RESULT: {
      // Update existing tool call with result, or add new one if not found
      if (!action.chunk || action.chunk.type !== TOOL_CALL_RESULT) return message;

      const { toolCallId, toolName, args, result } = action.chunk.payload;
      const existingResultIndex = message.toolCalls.findIndex((tc: ToolCall) => tc.toolCallId === toolCallId);
      if (existingResultIndex >= 0) {
        const updatedToolCalls = [...message.toolCalls];
        updatedToolCalls[existingResultIndex] = {
          ...updatedToolCalls[existingResultIndex],
          args: args ?? updatedToolCalls[existingResultIndex].args,
          result,
        };
        return { ...message, toolCalls: updatedToolCalls };
      } else {
        return {
          ...message,
          toolCalls: [
            ...message.toolCalls,
            {
              toolCallId,
              toolName,
              args,
              result,
            },
          ],
        };
      }
    }
    case TOOL_CALL_ERROR: {
      // Update existing tool call with error, or add new one if not found
      if (!action.chunk || action.chunk.type !== TOOL_CALL_ERROR) return message;

      const { toolCallId, toolName, args, error } = action.chunk.payload;
      const existingErrorIndex = message.toolCalls.findIndex((tc: ToolCall) => tc.toolCallId === toolCallId);
      if (existingErrorIndex >= 0) {
        const updatedToolCalls = [...message.toolCalls];
        updatedToolCalls[existingErrorIndex] = {
          ...updatedToolCalls[existingErrorIndex],
          args: args ?? updatedToolCalls[existingErrorIndex].args,
          error,
        };
        return { ...message, toolCalls: updatedToolCalls };
      } else {
        return {
          ...message,
          toolCalls: [
            ...message.toolCalls,
            {
              toolCallId,
              toolName,
              args,
              error,
            },
          ],
        };
      }
    }
    case TOOL_OUTPUT: {
      if (!action.chunk || action.chunk.type !== TOOL_OUTPUT) return message;

      const { toolCallId, toolName, output } = action.chunk.payload;
      const index = message.toolCalls.findIndex((tc: ToolCall) => tc.toolCallId === toolCallId);
      if (index < 0) {
        return {
          ...message,
          toolCalls: [...message.toolCalls, { toolCallId, toolName, args: {}, progress: [output] }],
        };
      }

      const updatedToolCalls = [...message.toolCalls];
      updatedToolCalls[index] = {
        ...updatedToolCalls[index],
        progress: [...(updatedToolCalls[index].progress ?? []), output],
      };
      return { ...message, toolCalls: updatedToolCalls };
    }
    case REASONING_START:
      return {
        ...message,
        reasoning: {
          id: action.chunk.payload.id,
          streaming: true,
          content: '',
        },
      };
    case QUEUED:
      // The request runs in the background, so the reply is the request itself rather than an answer.
      return {
        ...message,
        streaming: false,
        queued: { job: toQueuedRequest(action.chunk.payload), reason: action.chunk.payload.reason },
      };
    case REASONING_DELTA:
      return {
        ...message,
        reasoning:
          action.chunk.payload.id === message.reasoning.id
            ? {
                ...message.reasoning,
                content: message.reasoning.content + action.chunk.payload.text,
              }
            : message.reasoning,
      };
    case REASONING_END:
      return {
        ...message,
        reasoning:
          action.chunk.payload.id === message.reasoning.id
            ? {
                ...message.reasoning,
                streaming: false,
              }
            : message.reasoning,
      };
    case ERROR:
    case TRIPWIRE: {
      // Add error to the errors array
      if (!action.chunk || (action.chunk.type !== ERROR && action.chunk.type !== TRIPWIRE)) return message;

      return {
        ...message,
        errors: [
          ...(message.errors || []),
          {
            type: action.chunk.type,
            message: action.chunk.payload.message || DEFAULT_STREAM_ERROR_MESSAGE,
            ...(action.chunk.payload.code ? { code: action.chunk.payload.code } : {}),
            details: action.chunk.payload.details,
          },
        ],
      };
    }
    default:
      return message;
  }
}

export default function (state: AgentState = defaultState, action: AgentActionTypes | JobUpdatedAction): AgentState {
  switch (action.type) {
    case CONNECT_AGENT_ACTION:
      return {
        ...state,
        busy: { ...state.busy, connecting: true },
      };
    case CONNECT_AGENT_SUCCESS_ACTION: {
      // Complete any messages stuck in streaming state from a prior connection
      // (e.g. the stream was interrupted by a token-expiry disconnect). They are marked interrupted because
      // agent-service may still be generating them; the reply never reaches this new connection.
      const patchedMessages = { ...state.messages };
      let patched = false;
      for (const [id, msg] of Object.entries(patchedMessages)) {
        if (msg.from === 'agent' && msg.streaming) {
          patchedMessages[id] = { ...msg, streaming: false, interrupted: true };
          patched = true;
        }
      }
      return {
        ...state,
        connected: true,
        busy: { ...state.busy, connecting: false },
        ...(patched ? { messages: patchedMessages } : {}),
      };
    }
    case DISCONNECT_AGENT_ACTION:
      return {
        ...state,
        busy: { ...state.busy, disconnecting: true },
      };
    case DISCONNECT_AGENT_SUCCESS_ACTION:
      return {
        ...state,
        connected: false,
        busy: { ...state.busy, disconnecting: false },
      };
    case START_THREAD_ACTION:
      return {
        ...state,
        threads: {
          ...state.threads,
          [action.threadId]: {
            id: action.threadId,
            agent: action.agent,
          },
        },
      };
    case CLEAR_THREAD_ACTION: {
      const newThreadMessages = { ...state.threadMessages };
      delete newThreadMessages[action.threadId];
      const newThreads = { ...state.threads };
      delete newThreads[action.threadId];
      const newConversationStatus = { ...state.conversationStatus };
      delete newConversationStatus[action.threadId];
      return {
        ...state,
        threads: newThreads,
        threadMessages: newThreadMessages,
        messages: withoutMessages(state.messages, state.threadMessages[action.threadId] || []),
        conversationStatus: newConversationStatus,
      };
    }
    case LOAD_THREAD_ACTION:
      return loadThread(state, action.threadId, action.agent, action.messages);
    case JOB_UPDATED_ACTION:
      return {
        ...state,
        messages: updateQueuedReplies(state.messages, action.job),
        targetJobs: recordTargetJob(state.targetJobs, action.job),
      };
    case AGENT_CONVERSATION_STATUS_ACTION:
      // A status can arrive after the user reset the chat; ignore it for threads no longer tracked.
      if (!state.threads[action.threadId]) {
        return state;
      }
      return {
        ...state,
        conversationStatus: { ...state.conversationStatus, [action.threadId]: action.status },
      };
    case MESSAGE_AGENT_ACTION:
      return {
        ...state,
        threadMessages: {
          ...state.threadMessages,
          [action.threadId]: [...(state.threadMessages[action.threadId] || []), action.messageId],
        },
        messages: {
          ...state.messages,
          [action.messageId]: {
            id: action.messageId,
            threadId: action.threadId,
            content: action.content,
            from: 'user',
          },
        },
      };
    case LOCAL_ANSWER_ACTION:
      // The user may have reset the chat while the answer was being read.
      if (!state.threads[action.threadId]) {
        return state;
      }
      return {
        ...state,
        threadMessages: {
          ...state.threadMessages,
          [action.threadId]: [...(state.threadMessages[action.threadId] || []), action.question.id, action.answer.id],
        },
        messages: {
          ...state.messages,
          [action.question.id]: action.question,
          [action.answer.id]: action.answer,
        },
      };
    case AGENT_RESPONSE_ACTION: {
      // The thread may have been cleared (e.g. user switched to a new thread) before a
      // stray chunk for this threadId arrives; ignore chunks for threads we no longer track.
      if (!state.threadMessages[action.threadId]) {
        return state;
      }

      const threadMessages = { ...state.threadMessages };
      const messages = { ...state.messages };
      const useAccessOutputFallback = state.threads[action.threadId]?.agent === ACCESS_SERVICE_AGENT_ID;
      if (!state.threadMessages[action.threadId].includes(action.messageId)) {
        threadMessages[action.threadId].push(action.messageId);
        messages[action.messageId] = processResponseChunk(
          {
            id: action.messageId,
            threadId: action.threadId,
            from: 'agent',
            content: '',
            toolCalls: [],
            streaming: true,
          },
          action,
          useAccessOutputFallback,
        );
      } else {
        const message = messages[action.messageId];
        messages[action.messageId] = processResponseChunk(message as AgentMessage, action, useAccessOutputFallback);
      }

      // A queued request is about a form or template; its editor shows it right away, before the next update.
      const targetJobs =
        action.chunk?.type === QUEUED ? recordTargetJob(state.targetJobs, action.chunk.payload) : state.targetJobs;

      return { ...state, threadMessages, messages, targetJobs };
    }
    case GET_AGENTS_ACTION:
      return { ...state, busy: { ...state.busy, loading: true } };
    case GET_AGENTS_SUCCESS_ACTION:
      return {
        ...state,
        agents: action.agents.reduce((agents, agent) => ({ ...agents, [agent.id]: agent }), {}),
        busy: { ...state.busy, loading: false },
      };
    case UPDATE_AGENT_ACTION:
      return {
        ...state,
        busy: { ...state.busy, saving: true },
      };
    case UPDATE_AGENT_SUCCESS_ACTION:
      return {
        ...state,
        agents: { ...state.agents, [action.agent.id]: action.agent },
        busy: { ...state.busy, saving: false },
        editor:
          state.editor.agent?.id === action.agent.id
            ? {
                ...state.editor,
                agent: action.agent,
                hasChanges: false,
              }
            : state.editor,
      };
    case DELETE_AGENT_SUCCESS_ACTION: {
      const agents = state.agents;
      delete agents[action.id];
      return {
        ...state,
        agents,
      };
    }
    case START_EDIT_AGENT_ACTION: {
      return {
        ...state,
        editor: {
          ...state.editor,
          agent: action.agent,
          hasChanges: false,
        },
      };
    }
    case EDIT_AGENT_ACTION: {
      return {
        ...state,
        editor: {
          ...state.editor,
          agent: action.agent,
          stalePreview: true,
          hasChanges: true,
        },
      };
    }
    case NEW_PREVIEW_THREAD_ACTION: {
      return {
        ...state,
        editor: {
          ...state.editor,
          threadId: action.threadId,
          stalePreview: false,
        },
      };
    }
    default:
      return state;
  }
}
