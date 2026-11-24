import { GoabDetails, GoabFormItem, GoabSkeleton, GoabTextArea, GoabIconButton } from '@abgov/react-components';
import { GoabTextAreaOnChangeDetail } from '@abgov/ui-components-common';
import { Fragment, FunctionComponent, ReactNode, memo, useEffect, useMemo, useRef, useState } from 'react';
import Markdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import styled from 'styled-components';
import { useAutoScroll } from '../hooks';
import {
  AgentMessage,
  AgentError as AgentErrorType,
  Reasoning,
  Message,
  ToolCall,
  UserMessage,
  UserContent,
  Attachment,
  ResolvedImagePart,
  ResolvedFilePart,
  QueuedRequestTiming,
} from '../types/agent';
import { describeUsage } from './conversationUsage';
import { AgentChatHistory, ChatsMenu } from './ChatsMenu';
import { QueuedRequestCard } from './QueuedRequestCard';
import { isQueuedRequestSize } from './queuedRequestText';
import { RequestSizeCheck, RequestSizeHint, useRequestSize } from './RequestSizeHint';

export type { AgentChatHistory } from './ChatsMenu';
export type { RequestSizeCheck } from './RequestSizeHint';

// ========================================
// Type Definitions
// ========================================

export interface ChatCommand {
  /** Command name without the leading slash, e.g. 'go'. */
  name: string;
  description: string;
  /** Optional usage hint shown next to the command, e.g. '/go <route>'. */
  usage?: string;
}

export interface AgentChatProps {
  disabled?: boolean;
  threadId: string;
  context: Record<string, unknown>;
  messages: Message[];
  welcomeMessage?: string;
  draft?: string;
  onDraftChange?: (value: string) => void;
  onSend: (threadId: string, context: Record<string, unknown>, content: UserContent) => void;
  /** Slash commands handled by the host app; suggested while the user types a leading '/'. */
  commands?: ChatCommand[];
  onAttachmentUpload?: (file: File) => Promise<Attachment>;
  renderToolCall?: (toolCall: ToolCall) => ReactNode;
  maxJsonChars?: number;
  idleHintMs?: number;
  idleHint?: string;
  deadlineMs?: number;
  deadlineMessage?: string;
  /** Shows what each finished reply used, when agent-service reports it. */
  showUsage?: boolean;
  /** Shown between the messages and the message box, such as the conversation status bar. */
  status?: ReactNode;
  /** Checks how big the message being written is, so a big one that will be queued is flagged before it's sent. */
  checkSize?: RequestSizeCheck;
  /** Changes when a queued request runs; resolving false puts the choice back. */
  onQueuedTimingChange?: (jobId: string, timing: QueuedRequestTiming) => void | Promise<boolean>;
  onQueuedCancel?: (jobId: string) => void;
  /** Where a queued request is shown among the user's AI requests. */
  queuedRequestHref?: (jobId: string) => string;
  /** Sends a question the busy AI service couldn't answer to the queue instead. */
  onQueueRequest?: (message: UserMessage) => void;
  /** The user's earlier chats, offered in a Chats menu above the messages. */
  chats?: AgentChatHistory;
}

interface UserMessageItemProps {
  className?: string;
  message: UserMessage;
}

interface AgentMessageItemProps {
  className?: string;
  message: AgentMessage;
  renderToolCall?: (toolCall: ToolCall) => ReactNode;
  maxJsonChars?: number;
}

interface AgentToolCallProps {
  className?: string;
  toolCall: ToolCall;
  maxJsonChars?: number;
}

const DEFAULT_MAX_JSON_CHARS = 4096;

function stringifyTruncated(value: unknown, maxChars: number): string {
  const json = JSON.stringify(value, null, 2);
  if (json.length <= maxChars) {
    return json;
  }
  return `${json.slice(0, maxChars)}\n… truncated`;
}

function isFailedToolResult(toolCall: ToolCall): boolean {
  if (toolCall.error) {
    return true;
  }
  const result = toolCall.result as { success?: boolean } | undefined;
  return result?.success === false;
}

function outputToDisplayText(output: unknown, maxChars: number): string {
  if (typeof output === 'string') {
    return output;
  }

  if (output && typeof output === 'object') {
    const candidate = output as Record<string, unknown>;
    for (const key of ['text', 'answer', 'response', 'message', 'content']) {
      if (typeof candidate[key] === 'string') {
        return candidate[key] as string;
      }
    }
  }

  try {
    return stringifyTruncated(output, maxChars);
  } catch {
    return '';
  }
}

interface AgentReasoningProps {
  className?: string;
  reasoning: Reasoning;
}

interface AgentErrorProps {
  className?: string;
  error: AgentErrorType;
}

// ========================================
// Helpers
// ========================================

const createWelcomeMessage = (threadId: string, content: string): AgentMessage => ({
  id: null,
  threadId,
  streaming: false,
  toolCalls: [],
  from: 'agent',
  content,
  reasoning: null,
});

/** The message the user is writing: its text, then its attachments. */
function buildUserContent(draft: string, attachments: Attachment[]): UserContent {
  const content: UserContent = draft.trim() ? [{ type: 'text', text: draft }] : [];
  for (const attachment of attachments) {
    content.push(
      attachment.type === 'image' ? { type: 'image', image: attachment.urn } : { type: 'file', data: attachment.urn },
    );
  }
  return content;
}

const RATE_LIMITED = 'RATE_LIMITED';

function endedBecauseServiceBusy(message: Message | undefined): message is AgentMessage {
  return (
    message?.from === 'agent' &&
    !message.streaming &&
    Boolean(message.errors?.some(({ code }) => code === RATE_LIMITED))
  );
}

/**
 * The question the busy AI service couldn't answer, when that's where the chat ended. Only then is it offered to the
 * queue, so the same question can't be queued twice.
 */
function findQuestionServiceWasTooBusyFor(messages: Message[]): UserMessage | undefined {
  if (!endedBecauseServiceBusy(messages[messages.length - 1])) {
    return undefined;
  }
  return [...messages].reverse().find((message): message is UserMessage => message.from === 'user');
}

// ========================================
// Styled Components
// ========================================

const ContainerDiv = styled.div`
  display: flex;
  flex-direction: column;
  height: 100%;

  & > .chat-toolbar {
    flex: 0 0 auto;
    display: flex;
    justify-content: flex-end;
    padding: var(--goa-space-xs) var(--goa-space-m) 0 var(--goa-space-m);
  }

  & > .message-scroll {
    overflow: auto;
    flex: 1;
    min-height: 0;

    & .message-list {
      min-height: 100%;
      display: flex;
      flex-direction: column;
      justify-content: flex-end;
    }

    .message-list > :last-child {
      padding-top: var(--goa-space-l);
    }
  }

  & > :last-child {
    flex: 0;
  }

  & .message-list .activity-indicator {
    padding: var(--goa-space-m) var(--goa-space-xs) 0 var(--goa-space-xs);
    display: flex;
    flex-direction: column;
    gap: var(--goa-space-xs);

    & span {
      color: var(--goa-color-text-secondary);
      font-style: italic;
      font-size: var(--goa-font-size-1);
    }
  }

  & .content {
    margin: var(--goa-space-m) var(--goa-space-xs) var(--goa-space-l) var(--goa-space-xs);
    max-width: 100%;
    overflow-wrap: break-word;
    word-break: break-word;
  }

  & .content[data-from='agent'] {
    margin-right: var(--goa-space-l);
  }

  & .usage,
  & .caption {
    margin: calc(-1 * var(--goa-space-s)) var(--goa-space-xs) var(--goa-space-m) var(--goa-space-xs);
    color: var(--goa-color-text-secondary);
    font-size: var(--goa-font-size-1);
  }

  & .content pre,
  & .content code {
    max-width: 100%;
    overflow-x: auto;
    font-size: var(--goa-font-size-2);
  }

  & .content :is(h1, h2, h3, h4, h5, h6) {
    margin: var(--goa-space-m) 0 var(--goa-space-s) 0;
  }

  & .content :is(ul, ol) {
    margin: var(--goa-space-s) 0;
    padding-left: var(--goa-space-l);
  }

  & .content p {
    margin: 0 0 var(--goa-space-s) 0;
  }

  & .content p:last-child {
    margin-bottom: 0;
  }

  & .content blockquote {
    margin: var(--goa-space-s) 0;
    padding-left: var(--goa-space-m);
    border-left: 3px solid var(--goa-color-greyscale-200);
    color: var(--goa-color-text-secondary);
  }

  & .content table {
    border-collapse: collapse;
    margin: var(--goa-space-s) 0;
    max-width: 100%;
    overflow-x: auto;
    display: block;
  }

  & .content th,
  & .content td {
    border: var(--goa-border-width-s) solid var(--goa-color-greyscale-200);
    padding: var(--goa-space-xs) var(--goa-space-s);
    text-align: left;
  }

  & .content th {
    background: var(--goa-color-greyscale-100);
  }
`;

const FormDiv = styled.div`
  display: flex;
  flex-direction: column;
  gap: var(--goa-space-m);
  padding: var(--goa-space-m);
`;

const CommandListDiv = styled.div`
  display: flex;
  flex-direction: column;
  margin: 0 var(--goa-space-xs);
  border: 1px solid var(--goa-color-greyscale-200);
  border-radius: var(--goa-border-radius-m);
  background: var(--goa-color-greyscale-white);
  overflow: hidden;

  button {
    display: flex;
    gap: var(--goa-space-m);
    align-items: baseline;
    padding: var(--goa-space-xs) var(--goa-space-m);
    border: none;
    background: transparent;
    font: inherit;
    text-align: left;
    cursor: pointer;
  }

  button[aria-selected='true'],
  button:hover {
    background: var(--goa-color-greyscale-100);
  }

  .command-usage {
    font-weight: var(--goa-font-weight-bold);
  }

  .command-description {
    color: var(--goa-color-text-secondary);
  }
`;

const AttachmentItemDiv = styled.div`
  display: flex;
  align-items: center;
  gap: var(--goa-space-xs);
  padding: var(--goa-space-xs) var(--goa-space-s);
  background: var(--goa-color-greyscale-100);
  border-radius: var(--goa-border-radius-m);
  font-size: var(--goa-font-size-0);

  & > img {
    max-width: 60px;
    max-height: 60px;
    object-fit: cover;
    border-radius: var(--goa-border-radius-s);
  }

  & > button {
    padding: 0;
    margin-left: var(--goa-space-xs);
  }
`;

const AttachmentListDiv = styled.div`
  display: flex;
  flex-wrap: wrap;
  gap: var(--goa-space-s);
`;

// ========================================
// Message Components
// ========================================

const UserMessageItem = memo(styled(({ className, message }: UserMessageItemProps) => {
  return (
    <div className={className} data-from={message.from} data-local={message.local ? 'true' : undefined}>
      {message.content.map((part, index) => {
        if (part.type === 'text') {
          return (
            <Markdown key={index} className="content" data-from={message.from} remarkPlugins={[remarkGfm]}>
              {part.text}
            </Markdown>
          );
        } else if (part.type === 'image') {
          const imagePart = part as ResolvedImagePart;
          return (
            <AttachmentItemDiv key={index}>
              {imagePart.image && <img src={imagePart.image} alt={imagePart.filename || 'Image'} />}
              {imagePart.filename && <span>{imagePart.filename}</span>}
            </AttachmentItemDiv>
          );
        } else if (part.type === 'file') {
          const filePart = part as ResolvedFilePart;
          return (
            <AttachmentItemDiv key={index}>
              <span>{filePart.filename || 'File'}</span>
            </AttachmentItemDiv>
          );
        }
        return null;
      })}
    </div>
  );
})`
  text-align: right;
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: var(--goa-space-xs);

  & .content {
    margin: var(--goa-space-xs) var(--goa-space-xs) var(--goa-space-xs) var(--goa-space-l);
  }

  &[data-local='true'] .content {
    font-family: var(--goa-font-family-monospace, monospace);
    font-size: var(--goa-font-size-2);
    color: var(--goa-color-text-secondary);
  }
`);

const AgentReasoning = styled(({ className, reasoning }: AgentReasoningProps) => {
  return <div className={className}>{reasoning.content}</div>;
})`
  margin: var(--goa-space-m) var(--goa-space-xl) 0 var(--goa-space-xl);
  font-size: var(--goa-font-size-1);
  line-height: var(--goa-space-m);
  padding: var(--goa-space-m);
  text-align: left;
`;

/** Errors about the shared AI service rather than the request: they read as a notice, with no technical details. */
const SERVICE_ERROR_LABELS: Record<string, string> = {
  RATE_LIMITED: 'AI service busy',
  MODEL_ERROR: 'AI service unavailable',
};

/** The status shown while a reply waits for the AI service's token limit before it carries on by itself. */
function describeModelWait(waitMs: number): string {
  const seconds = Math.max(1, Math.round(waitMs / 1000));
  return `The AI service is busy. Waiting about ${seconds} ${seconds === 1 ? 'second' : 'seconds'}, then carrying on…`;
}

const AgentErrorBase: FunctionComponent<AgentErrorProps> = ({ className, error }) => {
  const serviceLabel = error.code ? SERVICE_ERROR_LABELS[error.code] : undefined;
  const label = serviceLabel ?? (error.type === 'tripwire' ? 'Request Blocked' : 'Error');
  return (
    <div
      className={className}
      data-kind={serviceLabel ? 'service' : 'error'}
      data-testid="agent-error"
      role={serviceLabel ? 'status' : undefined}
    >
      <strong>{label}:</strong> {error.message}
      {!serviceLabel && error.details && <pre>{JSON.stringify(error.details, null, 2)}</pre>}
    </div>
  );
};

const AgentError = memo(styled(AgentErrorBase)`
  margin: var(--goa-space-m) var(--goa-space-xl) var(--goa-space-l) var(--goa-space-xl);
  padding: var(--goa-space-m);
  background-color: var(--goa-color-emergency-light);
  border-left: 3px solid var(--goa-color-emergency-default);
  border-radius: var(--goa-border-radius-s);
  color: var(--goa-color-text-default);
  font-size: var(--goa-font-size-1);
  line-height: var(--goa-space-m);
  text-align: left;

  & strong {
    color: var(--goa-color-emergency-default);
  }

  &[data-kind='service'] {
    background-color: var(--goa-color-warning-light);
    border-left-color: var(--goa-color-warning-default);

    & strong {
      color: var(--goa-color-text-default);
    }
  }

  & pre {
    background: var(--goa-color-greyscale-100);
    border: 1px solid var(--goa-color-greyscale-200);
    white-space: pre-wrap;
    font-family: monospace;
    font-size: var(--goa-font-size-0);
    line-height: var(--goa-space-m);
    padding: var(--goa-space-m);
    margin: var(--goa-space-s) 0 0 0;
    overflow: auto;
    max-height: 200px;
  }
`);

/** Offers to queue a question the busy AI service couldn't answer, so the user needn't come back and send it again. */
const QueueOffer = styled(({ className, onAdd }: { className?: string; onAdd: () => void }) => (
  <div className={className} data-testid="agent-queue-offer">
    The AI service is very busy.{' '}
    <button type="button" onClick={onAdd}>
      Add to the queue
    </button>{' '}
    and we'll let you know when it's done.
  </div>
))`
  margin: calc(-1 * var(--goa-space-s)) var(--goa-space-xl) var(--goa-space-l) var(--goa-space-xl);
  font-size: var(--goa-font-size-2);
  text-align: left;

  & button {
    padding: 0;
    border: none;
    background: none;
    color: var(--goa-color-interactive-default);
    font: inherit;
    text-decoration: underline;
    cursor: pointer;
  }
`;

/**
 * AgentToolCall component - Displays tool execution status and results
 *
 * States:
 * - Pending: Tool has been called but no result/error yet (shows loading indicator)
 * - Complete: Tool returned a result (green border, shows result)
 * - Error: Tool execution failed (red border, shows error)
 */
const AgentToolCallBase: FunctionComponent<AgentToolCallProps> = ({ className, toolCall, maxJsonChars }) => {
  const isPending = !toolCall.result && !toolCall.error;
  const failed = isFailedToolResult(toolCall);
  const hasArgs = toolCall.args && Object.keys(toolCall.args).length > 0;
  const jsonLimit = maxJsonChars ?? DEFAULT_MAX_JSON_CHARS;

  const getHeading = () => {
    if (isPending) {
      return `Calling ${toolCall.toolName} tool...`;
    } else if (failed) {
      return `${toolCall.toolName} tool failed`;
    } else {
      return `Called ${toolCall.toolName} tool`;
    }
  };

  return (
    <div className={className} data-status={isPending ? 'pending' : failed ? 'error' : 'complete'}>
      <GoabDetails heading={getHeading()}>
        <div>
          {isPending && (
            <div className="pending-indicator">
              <GoabSkeleton type="text" />
              <span>Executing tool...</span>
            </div>
          )}
          {hasArgs && (
            <>
              <span>Input</span>
              <pre>{stringifyTruncated(toolCall.args, jsonLimit)}</pre>
            </>
          )}
          {toolCall.result && (
            <>
              <span>Result</span>
              <pre>{stringifyTruncated(toolCall.result, jsonLimit)}</pre>
            </>
          )}
          {toolCall.error && (
            <>
              <span>Error</span>
              <pre className="error-output">{stringifyTruncated(toolCall.error, jsonLimit)}</pre>
            </>
          )}
        </div>
      </GoabDetails>
    </div>
  );
};

const AgentToolCall = memo(styled(AgentToolCallBase)`
  margin: 0 var(--goa-space-xl) var(--goa-space-l) var(--goa-space-xl);

  &[data-status='pending'] {
    opacity: 0.8;
  }

  &[data-status='error'] {
    border-left: 3px solid var(--goa-color-emergency-default);
  }

  &[data-status='complete'] {
    border-left: 3px solid var(--goa-color-success-default);
  }

  & .pending-indicator {
    display: flex;
    flex-direction: column;
    gap: var(--goa-space-xs);
    padding: var(--goa-space-s) 0;

    & span {
      color: var(--goa-color-text-secondary);
      font-style: italic;
      font-size: var(--goa-font-size-1);
    }
  }

  & pre {
    background: var(--goa-color-greyscale-100);
    white-space: pre-wrap;
    font-family: monospace;
    font-size: var(--goa-font-size-1);
    line-height: var(--goa-space-m);
    padding: var(--goa-space-m);
    text-align: left;
    margin: 0;
    max-height: 250px;
    overflow: auto;
  }

  & pre.error-output {
    background: var(--goa-color-emergency-light);
    border-left: 2px solid var(--goa-color-emergency-default);
  }
`);

const AgentMessageItem = memo(styled(({ className, message, renderToolCall, maxJsonChars }: AgentMessageItemProps) => {
  const jsonLimit = maxJsonChars ?? DEFAULT_MAX_JSON_CHARS;
  const hasText = message.content?.trim().length > 0;
  const hasReasoning = Boolean(message.reasoning?.content?.trim());
  const hasToolCalls = message.toolCalls.length > 0;
  const hasErrors = Boolean(message.errors?.length);
  const hasPendingToolCall = message.toolCalls.some((toolCall) => !toolCall.result && !toolCall.error);
  const hasOutput = message.output !== undefined && message.output !== null;
  const outputFallback = !hasText && hasOutput ? outputToDisplayText(message.output, jsonLimit) : '';
  const hasOutputFallback = outputFallback.trim().length > 0;
  const hasRenderableResponse = hasText || hasReasoning || hasToolCalls || hasErrors || hasOutputFallback;

  let statusLabel = '';
  if (message.streaming) {
    if (message.waitingMs) {
      statusLabel = describeModelWait(message.waitingMs);
    } else if (!hasRenderableResponse) {
      statusLabel = 'Receiving response...';
    } else if (hasPendingToolCall) {
      statusLabel = 'Processing tool results...';
    } else if (!hasText) {
      statusLabel = 'Finalizing response...';
    } else {
      statusLabel = 'Generating response...';
    }
  }

  return (
    <div className={className} data-from={message.from} data-local={message.local ? 'true' : undefined}>
      {statusLabel && (
        <div className="activity-indicator" data-kind="thinking">
          <GoabSkeleton type="text" />
          <span>{statusLabel}</span>
        </div>
      )}
      {message.reasoning && <AgentReasoning reasoning={message.reasoning} />}
      {message.toolCalls.map((toolCall) => {
        const custom = renderToolCall?.(toolCall);
        if (custom != null) {
          return <div key={toolCall.toolCallId}>{custom}</div>;
        }
        return <AgentToolCall key={toolCall.toolCallId} toolCall={toolCall} maxJsonChars={maxJsonChars} />;
      })}
      {hasText && (
        <Markdown className="content" data-from={message.from} remarkPlugins={[remarkGfm]}>
          {message.content.trim()}
        </Markdown>
      )}
      {!hasText && hasOutputFallback && (
        <Markdown className="content output-fallback" data-from={message.from} remarkPlugins={[remarkGfm]}>
          {outputFallback.trim()}
        </Markdown>
      )}
      {message.errors && message.errors.map((error, index) => <AgentError key={index} error={error} />)}
    </div>
  );
})`
  text-align: left;

  & .activity-indicator {
    margin: var(--goa-space-m) var(--goa-space-xl) var(--goa-space-l) var(--goa-space-xl);
    display: flex;
    flex-direction: column;
    gap: var(--goa-space-xs);

    & span {
      color: var(--goa-color-text-secondary);
      font-style: italic;
      font-size: var(--goa-font-size-1);
    }
  }

  & .activity-indicator[data-kind='continuing'] {
    margin-top: 0;
  }

  &[data-local='true'] .content {
    margin-top: var(--goa-space-xs);
    padding: var(--goa-space-s) var(--goa-space-m);
    border-left: var(--goa-border-width-xl, 4px) solid var(--goa-color-info-default);
    border-radius: 0 var(--goa-border-radius-m) var(--goa-border-radius-m) 0;
    background: var(--goa-color-greyscale-100);
    font-size: var(--goa-font-size-3);
  }

  & .output-fallback {
    border-left: var(--goa-border-width-l, 3px) solid var(--goa-color-greyscale-300);
    padding-left: var(--goa-space-m);
  }
`);

// ========================================
// Main Component
// ========================================

export const AgentChat: FunctionComponent<AgentChatProps> = ({
  disabled,
  threadId,
  context,
  messages,
  welcomeMessage: welcomeMessageText = 'How can I help you?',
  draft: draftProp,
  onDraftChange,
  onSend,
  commands,
  onAttachmentUpload,
  renderToolCall,
  maxJsonChars,
  idleHintMs,
  idleHint,
  deadlineMs,
  deadlineMessage,
  showUsage,
  status,
  checkSize,
  onQueuedTimingChange,
  onQueuedCancel,
  queuedRequestHref,
  onQueueRequest,
  chats,
}) => {
  // State — use internal state when no controlled draft is provided
  const [draftInternal, setDraftInternal] = useState('');
  const draft = draftProp !== undefined ? draftProp : draftInternal;
  const setDraft = (value: string) => {
    if (onDraftChange) {
      onDraftChange(value);
    } else {
      setDraftInternal(value);
    }
  };
  const [attachments, setAttachments] = useState<Attachment[]>([]);
  const [uploading, setUploading] = useState(false);

  // Refs
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Hooks
  const { scrollContainerRef, targetElementRef, onScroll, resetScroll } = useAutoScroll([messages]);
  const draftContent = useMemo(() => buildUserContent(draft, attachments), [draft, attachments]);
  const requestSize = useRequestSize(checkSize, draftContent);

  // Computed values
  const welcomeMessage = useMemo(
    () => createWelcomeMessage(threadId, welcomeMessageText),
    [threadId, welcomeMessageText],
  );
  const isWaitingForResponse = useMemo(() => messages[messages.length - 1]?.from === 'user', [messages]);
  const lastAgentMessage = [...messages].reverse().find((message): message is AgentMessage => message.from === 'agent');
  const isStreaming = Boolean(lastAgentMessage?.streaming) || isWaitingForResponse;
  const questionToQueue = onQueueRequest ? findQuestionServiceWasTooBusyFor(messages) : undefined;
  const [showIdleHint, setShowIdleHint] = useState(false);
  const [timedOut, setTimedOut] = useState(false);
  const lastUpdateRef = useRef(Date.now());
  const streamStartRef = useRef<number | null>(null);

  useEffect(() => {
    lastUpdateRef.current = Date.now();
    setShowIdleHint(false);
  }, [messages]);

  useEffect(() => {
    if (!isStreaming) {
      streamStartRef.current = null;
      setTimedOut(false);
      setShowIdleHint(false);
      return;
    }
    if (streamStartRef.current == null) {
      streamStartRef.current = Date.now();
    }
    const interval = setInterval(() => {
      if (idleHintMs && Date.now() - lastUpdateRef.current >= idleHintMs) {
        setShowIdleHint(true);
      }
      if (deadlineMs && streamStartRef.current && Date.now() - streamStartRef.current >= deadlineMs) {
        setTimedOut(true);
      }
    }, 1000);
    return () => clearInterval(interval);
  }, [isStreaming, idleHintMs, deadlineMs]);

  // Event handlers
  const uploadAttachment = async (file: File) => {
    if (!onAttachmentUpload) {
      return;
    }
    try {
      setUploading(true);
      const attachment = await onAttachmentUpload(file);
      setAttachments((prev) => [...prev, attachment]);
    } catch (error) {
      console.error('Upload failed:', error);
    } finally {
      setUploading(false);
    }
  };

  const handleFileSelect = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (file) {
      await uploadAttachment(file);
    }

    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  };

  const handlePaste = async (event: React.ClipboardEvent) => {
    if (!onAttachmentUpload || disabled || uploading) {
      return;
    }

    const files = Array.from(event.clipboardData?.items || [])
      .filter((item) => item.kind === 'file')
      .map((item) => item.getAsFile())
      .filter((file): file is File => file !== null);

    if (files.length === 0) {
      return;
    }
    // Prevent the browser from inserting file names or binary content into the textarea.
    event.preventDefault();

    for (let i = 0; i < files.length; i++) {
      const file = files[i];
      // Clipboard files arrive with a generic name (e.g. "image.png"), so always rename with a
      // timestamp and index to keep multiple pastes distinguishable in the file service. The
      // MIME subtype is trimmed at '+' since values like "svg+xml" are not valid file extensions.
      const extension = (file.type.split('/')[1] || 'png').split('+')[0];
      const named = new File([file], `pasted-${Date.now()}-${i + 1}.${extension}`, { type: file.type });
      await uploadAttachment(named);
    }
  };

  const handleSend = () => {
    if (draftContent.length > 0) {
      onSend(threadId, context, draftContent);
      setDraft('');
      setAttachments([]);
      resetScroll(); // Re-enable auto-scroll for incoming messages
    }
  };

  const removeAttachment = (urn: string) => {
    setAttachments((prev) => prev.filter((a) => a.urn !== urn));
  };

  // Suggest commands while the user is typing the command name (a leading '/' with no space yet).
  const commandQuery = /^\/(\S*)$/.exec(draft)?.[1]?.toLowerCase();
  const commandSuggestions =
    commandQuery !== undefined && commands
      ? commands.filter((command) => command.name.toLowerCase().startsWith(commandQuery))
      : [];
  const hasExactCommand = commandSuggestions.some((command) => command.name.toLowerCase() === commandQuery);

  const completeCommand = (command: ChatCommand) => setDraft(`/${command.name} `);

  const handleKeyDown = (event: React.KeyboardEvent) => {
    if (
      commandSuggestions.length > 0 &&
      (event.key === 'Tab' || (event.key === 'Enter' && !event.shiftKey && !hasExactCommand))
    ) {
      // Complete a partially typed command instead of sending it (Enter) or moving focus (Tab).
      completeCommand(commandSuggestions[0]);
      event.preventDefault();
      return;
    }

    if (event.key === 'Enter' && !event.shiftKey) {
      handleSend();
      event.preventDefault();
    }
  };

  // Render
  return (
    <ContainerDiv>
      {chats && (
        <div className="chat-toolbar">
          <ChatsMenu history={chats} threadId={threadId} />
        </div>
      )}

      {/* Message list */}
      <div className="message-scroll" ref={scrollContainerRef} onScroll={onScroll}>
        <div className="message-list">
          {welcomeMessageText.trim().length > 0 && <AgentMessageItem message={welcomeMessage} />}
          {messages.map((message) =>
            message.from === 'user' ? (
              <UserMessageItem key={message.id} message={message} />
            ) : (
              <Fragment key={message.id}>
                {message.queued ? (
                  <QueuedRequestCard
                    reply={message.queued}
                    onTimingChange={onQueuedTimingChange}
                    onCancel={onQueuedCancel}
                    href={queuedRequestHref?.(message.queued.job.id)}
                  />
                ) : (
                  <AgentMessageItem
                    message={timedOut && message.from === 'agent' ? { ...message, streaming: false } : message}
                    renderToolCall={renderToolCall}
                    maxJsonChars={maxJsonChars}
                  />
                )}
                {showUsage && !message.streaming && message.usage && (
                  <div className="usage" data-testid="agent-message-usage">
                    {describeUsage(message.usage)}
                  </div>
                )}
                {!message.streaming && message.caption && (
                  <div className="caption" data-testid="agent-message-caption">
                    {message.caption}
                  </div>
                )}
              </Fragment>
            ),
          )}
          {questionToQueue && <QueueOffer onAdd={() => onQueueRequest?.(questionToQueue)} />}
          {isWaitingForResponse && !timedOut && (
            <div className="activity-indicator" data-kind="thinking">
              <span>Sending message to agent...</span>
              <GoabSkeleton type="text" mb="l" mr="4xl" />
            </div>
          )}
          {isStreaming && showIdleHint && !timedOut && (
            <div className="activity-indicator" data-kind="continuing">
              <span>{idleHint || 'Still working…'}</span>
            </div>
          )}
          {timedOut && (
            <AgentError
              error={{
                type: 'error',
                message: deadlineMessage || 'Anything already saved is in the editor.',
              }}
            />
          )}
          <div ref={targetElementRef} />
        </div>
      </div>

      {status}

      {/* Input form */}
      <FormDiv onPaste={handlePaste}>
        {onAttachmentUpload && (
          <AttachmentListDiv>
            <input
              ref={fileInputRef}
              type="file"
              style={{ display: 'none' }}
              onChange={handleFileSelect}
              disabled={disabled || uploading}
              accept="image/*,.pdf,.doc,.docx,.xls,.xlsx,.txt"
            />
            {attachments.map((attachment) => (
              <AttachmentItemDiv key={attachment.urn}>
                {attachment.thumbnailUrl && <img src={attachment.thumbnailUrl} alt={attachment.filename} />}
                <span>{attachment.filename}</span>
                <GoabIconButton
                  icon="trash"
                  size="small"
                  onClick={() => removeAttachment(attachment.urn)}
                  disabled={disabled || uploading}
                />
              </AttachmentItemDiv>
            ))}
            <GoabIconButton
              icon="attach"
              size="small"
              onClick={() => fileInputRef.current?.click()}
              disabled={disabled || uploading}
              title="Attach file"
            />
          </AttachmentListDiv>
        )}

        {commandSuggestions.length > 0 && (
          <CommandListDiv role="listbox" aria-label="Available commands">
            {commandSuggestions.map((command, index) => (
              <button
                key={command.name}
                type="button"
                role="option"
                aria-selected={index === 0}
                // Keep focus in the textarea while picking a command.
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => completeCommand(command)}
              >
                <span className="command-usage">{command.usage ?? `/${command.name}`}</span>
                <span className="command-description">{command.description}</span>
              </button>
            ))}
          </CommandListDiv>
        )}

        <form onKeyDown={handleKeyDown}>
          <GoabFormItem ml="xs" mr="xs">
            <GoabTextArea
              disabled={disabled}
              name="draft"
              width="100%"
              value={draft}
              onChange={(detail: GoabTextAreaOnChangeDetail) => setDraft(detail.value)}
            />
          </GoabFormItem>
        </form>

        {requestSize && isQueuedRequestSize(requestSize) && (
          <RequestSizeHint size={requestSize} disabled={disabled} onSend={handleSend} />
        )}
      </FormDiv>
    </ContainerDiv>
  );
};
