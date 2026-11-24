import React, { useEffect, useRef } from 'react';
import { useSelector, useDispatch } from 'react-redux';
import { AgentChat, AgentMessage, Attachment, Message, ToolCall, UserContent } from '@core-services/app-common';
import { messagesSelector } from '@store/agent/selectors';
import { messageAgent } from '@store/agent/actions';
import { AppDispatch, RootState } from '@store/index';
import { Template } from '@store/notification/models';
import { AgentChatStatusBar } from '@components/AgentChatStatusBar';
import { useAgentRequestQueue } from '@components/useAgentRequestQueue';

export const EMAIL_TEMPLATE_AGENT_ID = 'notificationEmailTemplateAgent';

export interface EmailTemplateProposal {
  subject?: string;
  title?: string;
  subtitle?: string;
  body?: string;
}

const PROPOSAL_TOOL_NAME = 'emailNotificationGenerateTool';

/** The ID agent-service gives requests about an event's email template: the notification type, then the event. */
function emailTemplateTargetId(notificationTypeId?: string, notificationType?: string): string | undefined {
  return notificationTypeId && notificationType ? `${notificationTypeId}:${notificationType}` : undefined;
}

/** The chat's most recent finished reply that proposes template changes, if any. */
export function findLatestProposalMessage(messages: Message[]): AgentMessage | null {
  return (
    [...messages]
      .reverse()
      .find(
        (m): m is AgentMessage =>
          m.from === 'agent' &&
          !(m as AgentMessage).streaming &&
          (m as AgentMessage).toolCalls?.some(
            (tc: ToolCall) => tc.toolName === PROPOSAL_TOOL_NAME && tc.result != null,
          ),
      ) ?? null
  );
}

interface TemplateAITabProps {
  threadId: string;
  templates: Template;
  handlebarsVariables: string[];
  notificationType: string;
  notificationTypeId?: string;
  height: number;
  disabled: boolean;
  /** ID of the last proposal that was applied. Stored in the parent so it
   *  survives tab switches and prevents double-apply on remount. */
  appliedProposalId: string | null;
  /** Controlled draft text — lifted to parent so it survives tab switches. */
  draft: string;
  onDraftChange: (value: string) => void;
  onProposal: (proposal: EmailTemplateProposal) => void;
  onApply: (id: string) => void;
  onAttachmentUpload?: (file: File) => Promise<Attachment>;
  /** Starts a new chat once the user confirms resetting the current one. */
  onReset: () => void;
  /** Switches to an earlier chat about this template once its messages are loaded; without it none are offered. */
  onOpenChat?: (threadId: string, messages: Message[]) => void;
}

export const TemplateAITab: React.FunctionComponent<TemplateAITabProps> = ({
  threadId,
  templates,
  handlebarsVariables,
  notificationType,
  notificationTypeId,
  height,
  disabled,
  appliedProposalId,
  draft,
  onDraftChange,
  onProposal,
  onApply,
  onAttachmentUpload,
  onReset,
  onOpenChat,
}) => {
  const dispatch = useDispatch<AppDispatch>();
  const messages = useSelector((state: RootState) => messagesSelector(state, threadId));

  const context = {
    emailTemplate: templates?.email,
    handlebarsVariables,
    notificationType,
    notificationTypeId,
    targetName: notificationType,
  };

  const requestQueue = useAgentRequestQueue({
    agentId: EMAIL_TEMPLATE_AGENT_ID,
    threadId,
    context,
    targetId: onOpenChat ? emailTemplateTargetId(notificationTypeId, notificationType) : undefined,
    onOpenChat: (openedThreadId, openedMessages) => onOpenChat?.(openedThreadId, openedMessages),
    onNewChat: onReset,
  });

  const latestProposalMessage = findLatestProposalMessage(messages);

  // Stable refs ensure callbacks always have the latest closure values.
  const onProposalRef = useRef(onProposal);
  onProposalRef.current = onProposal;
  const onApplyRef = useRef(onApply);
  onApplyRef.current = onApply;

  // Auto-apply every new proposal immediately.
  // appliedProposalId (parent-owned) prevents re-applying the same proposal on remount.
  useEffect(() => {
    if (!latestProposalMessage || latestProposalMessage.id === appliedProposalId) return;
    const proposal = latestProposalMessage.toolCalls?.find((tc: ToolCall) => tc.toolName === PROPOSAL_TOOL_NAME)
      ?.result as EmailTemplateProposal | undefined;
    if (proposal) {
      onApplyRef.current(latestProposalMessage.id);
      onProposalRef.current(proposal);
    }
  }, [latestProposalMessage?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div style={{ height }}>
      <AgentChat
        key={threadId}
        disabled={disabled}
        threadId={threadId}
        context={context}
        draft={draft}
        onDraftChange={onDraftChange}
        messages={messages.map((m: Message) => {
          if (m.from !== 'agent') return m;
          const agentMsg = m as AgentMessage;
          const hasProposalToolCall = agentMsg.toolCalls?.some((tc: ToolCall) => tc.toolName === PROPOSAL_TOOL_NAME);
          if (hasProposalToolCall) {
            return {
              ...agentMsg,

              toolCalls: agentMsg.toolCalls.map((tc: ToolCall) =>
                tc.toolName === PROPOSAL_TOOL_NAME ? { ...tc, toolName: 'Apply template changes', args: {} } : tc,
              ),
            };
          }
          return m;
        })}
        onSend={(tid: string, ctx: Record<string, unknown>, content: UserContent) =>
          dispatch(messageAgent(tid, ctx, content))
        }
        onAttachmentUpload={onAttachmentUpload}
        showUsage
        {...requestQueue}
        status={
          <AgentChatStatusBar
            threadId={threadId}
            onReset={onReset}
            keptContent="Your template isn’t changed."
            testId="notification-editor-agent"
          />
        }
      />
    </div>
  );
};

TemplateAITab.displayName = 'TemplateAITab';
