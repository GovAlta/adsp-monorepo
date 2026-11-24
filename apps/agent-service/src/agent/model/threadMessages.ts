/** A chat thread as the user's chat list shows it. */
export interface ThreadSummary {
  threadId: string;
  title?: string;
  targetId?: string;
  updatedAt: string;
  expiresAt?: string;
}

/** A message of a saved chat, reduced to what a chat shows again: its text, attached file names and tool calls. */
export interface ThreadMessage {
  id: string;
  role: 'user' | 'agent';
  createdAt: string;
  text: string;
  files: { filename: string }[];
  toolCalls: { toolCallId: string; toolName: string; args: unknown; result?: unknown; error?: unknown }[];
}

interface StoredToolInvocation {
  state?: string;
  toolCallId?: string;
  toolName?: string;
  args?: unknown;
  result?: unknown;
  isError?: boolean;
  errorText?: string;
}

interface StoredPart {
  type?: string;
  text?: string;
  filename?: string;
  toolInvocation?: StoredToolInvocation;
}

interface StoredMessage {
  id: string;
  role: string;
  createdAt?: Date | string;
  content?: string | { parts?: StoredPart[]; content?: string };
}

// Attachments reach the model as text the service writes; a saved chat shows the attached file's name instead.
const ATTACHMENT_TEXT =
  /^(Provided (document|file or image) |Extracted (text|HTML) content from |Full-page visual renders |The document contains \d+ embedded |(Diagram|Page) \d+:$)/;
const ATTACHMENT_FILENAME = /^Provided (?:document|file or image) (?:has filename )?'([^']+)'/;

export function toIsoString(value: Date | string | number | undefined): string {
  const date = value instanceof Date ? value : new Date(value ?? Date.now());
  return Number.isNaN(date.getTime()) ? new Date().toISOString() : date.toISOString();
}

function partsOf(message: StoredMessage): StoredPart[] {
  if (typeof message.content === 'string') {
    return [{ type: 'text', text: message.content }];
  }
  return message.content?.parts ?? (message.content?.content ? [{ type: 'text', text: message.content.content }] : []);
}

function toThreadMessage(message: StoredMessage): ThreadMessage | null {
  if (message.role !== 'user' && message.role !== 'assistant') {
    return null;
  }

  const texts: string[] = [];
  const files: { filename: string }[] = [];
  const toolCalls: ThreadMessage['toolCalls'] = [];
  for (const part of partsOf(message)) {
    if (part.type === 'text' && typeof part.text === 'string') {
      const filename = ATTACHMENT_FILENAME.exec(part.text)?.[1];
      if (filename) {
        files.push({ filename });
      } else if (message.role !== 'user' || !ATTACHMENT_TEXT.test(part.text)) {
        texts.push(part.text);
      }
    } else if (part.type === 'file' && part.filename) {
      files.push({ filename: part.filename });
    } else if (part.type === 'tool-invocation' && part.toolInvocation?.toolCallId) {
      const { toolCallId, toolName, args, result, isError, errorText } = part.toolInvocation;
      toolCalls.push({
        toolCallId,
        toolName,
        args,
        ...(isError ? { error: errorText ?? result } : result !== undefined ? { result } : {}),
      });
    }
  }

  const text = texts.join('\n\n').trim();
  if (!text && !files.length && !toolCalls.length) {
    return null;
  }

  return {
    id: message.id,
    role: message.role === 'user' ? 'user' : 'agent',
    createdAt: toIsoString(message.createdAt),
    text,
    files,
    toolCalls,
  };
}

/** The messages of a saved chat, oldest first, as a chat shows them again. */
export function toThreadMessages(messages: unknown[]): ThreadMessage[] {
  return (messages as StoredMessage[]).map(toThreadMessage).filter(Boolean);
}
