import type { Tenant, User } from '@abgov/adsp-service-sdk';
import { InvalidOperationError } from '@core-services/core-common';
import type { AgentTurnOptions } from '../model/broker';
import type { AgentQueue } from './index';
import { checkRequestSize } from './sizeCheck';
import { changedTemplateFields } from './templates';
import { QUEUEABLE_AGENTS } from './types';

export interface QueueMessage {
  tenant: Tenant;
  user: User;
  agent: string;
  threadId: string;
  content: unknown[];
  context: Record<string, unknown>;
  /** Sends the message to the queue whatever its size, such as after the AI service was too busy. */
  queue?: unknown;
  /** A follow-up about a request waiting for review, which edits that request's draft. */
  jobId?: unknown;
  turnEstimate: number;
}

/** How a live reply runs: its context, its turn options, and what to do once it is answered. */
export interface LiveTurn {
  context: Record<string, unknown>;
  turn: AgentTurnOptions;
  afterReply?: () => Promise<void>;
}

export type QueueRouting = { queued: true; job: unknown; reason?: string } | ({ queued: false } & LiveTurn);

/**
 * Decides whether a chat message runs now or waits in the queue. A big request to an agent that can queue, or one the
 * user asked to queue, is queued; a follow-up about a request in review edits that request's draft; anything else
 * runs as a normal live reply.
 */
export async function routeMessage(queue: AgentQueue | undefined, message: QueueMessage): Promise<QueueRouting> {
  const { tenant, user, agent, threadId, content, context = {}, turnEstimate } = message;
  const live: QueueRouting = { queued: false, context, turn: {} };
  if (!queue) {
    return live;
  }

  const tenantId = tenant.id.toString();
  if (typeof message.jobId === 'string' && message.jobId) {
    return followUp(queue, message.jobId, user, tenantId, agent, threadId);
  }
  if (!QUEUEABLE_AGENTS.has(agent)) {
    return live;
  }

  // The queued request's reply belongs next in its chat, so the chat waits for it.
  if (await queue.service.findWaitingInThread(user, tenantId, threadId)) {
    throw new InvalidOperationError(
      'This chat has a request waiting in the queue. Start a new chat to ask something else meanwhile.',
    );
  }

  const forced = message.queue === 'soon' || message.queue === 'tonight';
  const check = await checkRequestSize(
    { agentId: agent, tenantId: tenant.id, content, context, turnEstimate },
    queue.service.getSettings(),
    queue.createAttachmentReader(agent),
  );
  if (!check.queueable || (!forced && check.size === 'small')) {
    return live;
  }

  const job = await queue.service.submit({
    tenant: { id: tenantId, name: tenant.name },
    user,
    agentId: agent,
    threadId,
    content,
    context,
    timing: message.queue === 'tonight' ? 'tonight' : 'soon',
    check,
  });
  return {
    queued: true,
    job,
    reason: check.reason ?? 'The AI service is busy, so this request will run when it has room.',
  };
}

async function followUp(
  queue: AgentQueue,
  jobId: string,
  user: User,
  tenantId: string,
  agent: string,
  threadId: string,
): Promise<QueueRouting> {
  const job = await queue.service.getForUser(jobId, user, tenantId);
  if (job.status !== 'review' || !job.draft || job.agentId !== agent || job.threadId !== threadId) {
    throw new InvalidOperationError('This request is no longer waiting for review, so its draft cannot change.');
  }

  const state = { current: structuredClone(job.draft.current) };
  return {
    queued: false,
    // The request's own context names its template; the email agent reads the template from it.
    context: {
      ...job.context,
      ...(job.target.type === 'notification-template' ? { emailTemplate: state.current } : {}),
    },
    turn: {
      job: {
        jobId: job.id,
        attachmentUrns: new Set(),
        draft: {
          read: () => structuredClone(state.current),
          write: (fields) => {
            state.current = { ...state.current, ...fields };
          },
        },
      },
    },
    afterReply: async () => {
      if (changedTemplateFields(job.target, job.draft.current, state.current).length) {
        await queue.service.saveDraft(job, state.current);
      }
    },
  };
}
