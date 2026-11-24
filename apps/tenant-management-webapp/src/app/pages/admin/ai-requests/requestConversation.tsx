import { AgentChat, AgentMessage, Message, UserContent } from '@core-services/app-common';
import { FunctionComponent, useEffect, useMemo, useRef, useState } from 'react';
import { useDispatch, useSelector } from 'react-redux';
import styled from 'styled-components';
import { formatDate } from '@components/aiRequests/labels';
import { messageAgent, startThread } from '@store/agent/actions';
import { messagesSelector } from '@store/agent/selectors';
import { toChatMessages } from '@store/agent/threadHistory';
import { refreshJob } from '@store/agentJobs/actions';
import { AgentJobDetail, ThreadMessage } from '@store/agentJobs/model';
import { AppDispatch, RootState } from '@store/index';

/** The messages of the thread sent from this page; earlier ones are already in the saved conversation. */
function useFollowUps(threadId: string): Message[] {
  const messages = useSelector((state: RootState) => messagesSelector(state, threadId));
  const [earlierIds] = useState(() => new Set(messages.map(({ id }) => id)));
  return useMemo(() => messages.filter(({ id }) => !earlierIds.has(id)), [messages, earlierIds]);
}

/** Calls `onReply` each time the agent finishes a reply to a follow-up. */
function useOnFinishedReply(followUps: Message[], onReply: () => void): void {
  const lastReply = [...followUps].reverse().find((message): message is AgentMessage => message.from === 'agent');
  const finishedReplyId = lastReply && !lastReply.streaming ? lastReply.id : undefined;
  const handledReplyId = useRef<string>();
  const onReplyRef = useRef(onReply);
  onReplyRef.current = onReply;

  useEffect(() => {
    if (finishedReplyId && finishedReplyId !== handledReplyId.current) {
      handledReplyId.current = finishedReplyId;
      onReplyRef.current();
    }
  }, [finishedReplyId]);
}

interface RequestConversationProps {
  job: AgentJobDetail;
  transcript?: ThreadMessage[];
}

/**
 * The request's saved conversation. While its result waits for review, the user can ask for more changes: the
 * follow-up edits the request's draft, not the live template, so the draft is read again after each reply.
 */
export const RequestConversation: FunctionComponent<RequestConversationProps> = ({
  job,
  transcript,
}: RequestConversationProps) => {
  const dispatch = useDispatch<AppDispatch>();
  const followUps = useFollowUps(job.threadId);
  const saved = useMemo(() => toChatMessages(job.threadId, transcript ?? []), [job.threadId, transcript]);
  const canFollowUp = job.status === 'review';

  useOnFinishedReply(followUps, () => dispatch(refreshJob(job.id)));

  const sendFollowUp = (threadId: string, context: Record<string, unknown>, content: UserContent) => {
    dispatch(startThread(job.agentId, threadId));
    dispatch(messageAgent(threadId, context, content));
  };

  return (
    <ConversationDiv data-testid="ai-request-conversation">
      <div className="heading">
        <h2>Conversation</h2>
        <span>saved · kept until {formatDate(job.expiresAt)}</span>
      </div>
      <div className="chat">
        <AgentChat
          threadId={job.threadId}
          context={{ jobId: job.id }}
          messages={[...saved, ...followUps]}
          welcomeMessage=""
          disabled={!canFollowUp}
          onSend={sendFollowUp}
        />
      </div>
      {canFollowUp && (
        <p className="hint" data-testid="ai-request-follow-up-hint">
          Small follow-ups run right away. Big ones go back in the queue.
        </p>
      )}
    </ConversationDiv>
  );
};

const ConversationDiv = styled.section`
  display: flex;
  flex-direction: column;
  border: 1px solid var(--goa-color-greyscale-200);
  border-radius: var(--goa-border-radius-m);
  background: var(--goa-color-greyscale-white);

  .heading {
    display: flex;
    justify-content: space-between;
    align-items: baseline;
    padding: var(--goa-space-s) var(--goa-space-m);
    border-bottom: 1px solid var(--goa-color-greyscale-200);

    h2 {
      margin: 0;
      font-size: var(--goa-font-size-5);
    }

    span {
      color: var(--goa-color-text-secondary);
      font-size: var(--goa-font-size-2);
    }
  }

  .chat {
    height: 36rem;
  }

  .hint {
    margin: 0 !important;
    padding: var(--goa-space-xs) var(--goa-space-m) var(--goa-space-s);
    color: var(--goa-color-text-secondary);
    font-size: var(--goa-font-size-2) !important;
  }
`;
