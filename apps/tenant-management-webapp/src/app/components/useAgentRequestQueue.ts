import { useMemo, useRef } from 'react';
import { useDispatch } from 'react-redux';
import type { AgentChatProps, Message, UserContent, UserMessage } from '@core-services/app-common';
import type { AppDispatch } from '@store/index';
import {
  cancelQueuedRequest,
  checkRequestSize,
  listChats,
  openChat,
  sendToQueue,
  setQueuedTiming,
} from '@store/agent/actions';
import { ErrorNotification } from '@store/notifications/actions';
import { requestPath } from './aiRequests/labels';

/** Where a request is shown among the user's AI requests. */
export const agentRequestPath = requestPath;

export type AgentRequestQueueProps = Pick<
  AgentChatProps,
  'checkSize' | 'onQueueRequest' | 'onQueuedTimingChange' | 'onQueuedCancel' | 'queuedRequestHref' | 'chats'
>;

interface AgentRequestQueueOptions {
  agentId: string;
  threadId: string;
  /** The context the editor sends with each message. */
  context: Record<string, unknown>;
  /** The form or template the chat is about; earlier chats are only offered with one. */
  targetId?: string;
  /** What the chats are about, for the note under the list, such as "this form". */
  about?: string;
  /** Switches the editor to an earlier chat once its messages are loaded. */
  onOpenChat: (threadId: string, messages: Message[]) => void;
  /** Starts a new chat, leaving the current one to be picked up again later. */
  onNewChat: () => void;
}

/**
 * The AI request queue's part of an editor's AI chat: flagging big messages before they're sent, the queued request in
 * place of a reply, queueing a question the busy AI service couldn't answer, and the user's earlier chats.
 */
export function useAgentRequestQueue(options: AgentRequestQueueOptions): AgentRequestQueueProps {
  const dispatch = useDispatch<AppDispatch>();
  // Editors build the context and callbacks on every render; the latest are read when used.
  const latest = useRef(options);
  latest.current = options;
  const { agentId, threadId, targetId, about } = options;

  return useMemo((): AgentRequestQueueProps => {
    const openEarlierChat = async (selected: string) => {
      try {
        const messages = await dispatch(openChat(agentId, selected));
        latest.current.onOpenChat(selected, messages);
      } catch (err) {
        dispatch(ErrorNotification({ message: "Couldn't open that chat", error: err }));
      }
    };

    return {
      checkSize: (content: UserContent) => dispatch(checkRequestSize(agentId, content, latest.current.context)),
      onQueueRequest: (message: UserMessage) => dispatch(sendToQueue(threadId, message.id, latest.current.context)),
      onQueuedTimingChange: (jobId, timing) => dispatch(setQueuedTiming(jobId, timing)),
      onQueuedCancel: (jobId) => dispatch(cancelQueuedRequest(jobId)),
      queuedRequestHref: agentRequestPath,
      chats: targetId
        ? {
            load: () => dispatch(listChats(agentId, targetId)),
            onSelect: openEarlierChat,
            onNew: () => latest.current.onNewChat(),
            about,
          }
        : undefined,
    };
  }, [dispatch, agentId, threadId, targetId, about]);
}
