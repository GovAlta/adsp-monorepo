import { AdspId, Channel, type DomainEvent, type DomainEventDefinition, type NotificationType } from '@abgov/adsp-service-sdk';
import { environment } from '../../environments/environment';
import type { AgentJob } from './types';
import { AGENT_NAMES } from './views';

export const AGENT_JOB_FINISHED = 'agent-job-finished';

export const AgentJobFinishedDefinition: DomainEventDefinition = {
  name: AGENT_JOB_FINISHED,
  description:
    'Signalled when a queued AI request finishes: ready to review, done, failed or cancelled. Includes notifyEmail only when the user asked to be emailed.',
  payloadSchema: {
    type: 'object',
    properties: {
      job: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          agentId: { type: 'string', examples: ['formGenerationAgent'] },
          agentName: { type: 'string', examples: ['Form AI'] },
          title: { type: 'string', examples: ['Build this form from the attached document.'] },
          status: { type: 'string', enum: ['review', 'done', 'failed', 'cancelled'] },
          statusText: { type: 'string', examples: ['is ready to review'] },
          target: {
            type: 'object',
            properties: { type: { type: 'string' }, id: { type: 'string' }, name: { type: 'string' } },
          },
          summary: { type: 'string' },
          error: { type: 'string' },
        },
      },
      requestedBy: { type: 'object', properties: { id: { type: 'string' }, name: { type: 'string' } } },
      notifyEmail: { type: 'string', description: 'Address to email; only set when the user opted in.' },
      link: { type: 'string', description: 'Link to the request in the admin app, when its address is configured.' },
    },
  },
};

const STATUS_TEXT: Record<string, string> = {
  review: 'is ready to review',
  done: 'is done',
  failed: "didn't finish",
  cancelled: 'was cancelled',
};

export function agentJobFinished(job: AgentJob): DomainEvent {
  const appUrl = environment.AGENT_ADMIN_APP_URL.replace(/\/+$/, '');
  return {
    name: AGENT_JOB_FINISHED,
    timestamp: new Date(),
    tenantId: AdspId.parse(job.tenantId),
    correlationId: job.id,
    context: { agentId: job.agentId, threadId: job.threadId },
    payload: {
      job: {
        id: job.id,
        agentId: job.agentId,
        agentName: AGENT_NAMES[job.agentId] ?? job.agentId,
        title: job.title,
        status: job.status,
        statusText: STATUS_TEXT[job.status] ?? job.status,
        target: job.target,
        summary: job.result?.summary ?? '',
        error: job.error ?? '',
      },
      requestedBy: { id: job.user.id, name: job.user.name },
      ...(job.notifyEmail && job.user.email ? { notifyEmail: job.user.email } : {}),
      ...(appUrl ? { link: `${appUrl}/admin/ai-requests/${job.id}` } : {}),
    },
  };
}

/**
 * Emails the person who asked when their queued request finishes, if they opted in. A direct notification sends to
 * the address in the event, so the event only carries one for people who asked.
 */
export const AgentJobFinishedNotificationType: NotificationType = {
  name: 'agent-job-finished',
  displayName: 'AI request finished',
  description: 'Emails the person who queued an AI request when it finishes, if they asked to be emailed.',
  publicSubscribe: false,
  subscriberRoles: [],
  channels: [Channel.email],
  addressPath: 'notifyEmail',
  events: [
    {
      namespace: 'agent-service',
      name: AGENT_JOB_FINISHED,
      templates: {
        email: {
          subject: 'Your AI request {{ event.payload.job.statusText }}: {{ event.payload.job.title }}',
          title: '{{ event.payload.job.agentName }}',
          subtitle: 'Your AI request {{ event.payload.job.statusText }}',
          body: `
<section>
  <p>Hi {{ event.payload.requestedBy.name }},</p>
  <p>Your {{ event.payload.job.agentName }} request <b>{{ event.payload.job.title }}</b>{{#if event.payload.job.target.name}} for <b>{{ event.payload.job.target.name }}</b>{{/if}} {{ event.payload.job.statusText }}.</p>
  {{#if event.payload.job.summary}}<p>{{ event.payload.job.summary }}</p>{{/if}}
  {{#if event.payload.job.error}}<p>{{ event.payload.job.error }}</p>{{/if}}
  {{#if event.payload.link}}<p><a href="{{ event.payload.link }}">Open it on the AI requests page</a></p>{{else}}<p>You can find it on the AI requests page of the admin app.</p>{{/if}}
  <p>You're getting this because you asked to be emailed when AI requests finish. You can turn this off on the AI requests page.</p>
</section>`,
        },
      },
    },
  ],
};
