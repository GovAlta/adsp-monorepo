import type { AgentMessage, Message, ToolCall, UserContent, UserMessage } from '@core-services/app-common';
import type { ThreadMessage } from '../agentJobs/model';

type SavedToolCall = ThreadMessage['toolCalls'][number];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** A saved tool call always finished; one with neither result nor error would otherwise show as still running. */
function hasOutcome({ result, error }: SavedToolCall): boolean {
  return result !== undefined || error !== undefined;
}

function toToolCall({ toolCallId, toolName, args, result, error }: SavedToolCall): ToolCall {
  return { toolCallId, toolName, args: isRecord(args) ? args : {}, result, error };
}

// The files a user sent are kept by name only, so they show as a line of names above the text.
function toUserMessage(threadId: string, { id, text, files }: ThreadMessage): UserMessage {
  const content: UserContent = [];
  if (files?.length) {
    content.push({ type: 'text', text: files.map(({ filename }) => `📎 ${filename}`).join(' · ') });
  }
  if (text) {
    content.push({ type: 'text', text });
  }
  return { id, threadId, from: 'user', content };
}

function toAgentMessage(threadId: string, { id, text, toolCalls }: ThreadMessage): AgentMessage {
  return {
    id,
    threadId,
    from: 'agent',
    content: text ?? '',
    streaming: false,
    toolCalls: (toolCalls ?? []).filter(hasOutcome).map(toToolCall),
  };
}

/** The saved messages of an earlier chat, as the chat shows them. */
export function toChatMessages(threadId: string, history: ThreadMessage[]): Message[] {
  return history.map((message) =>
    message.role === 'user' ? toUserMessage(threadId, message) : toAgentMessage(threadId, message),
  );
}
