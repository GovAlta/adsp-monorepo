import type { EventService } from '@abgov/adsp-service-sdk';
import type { Namespace as IoNamespace } from 'socket.io';
import type { Logger } from 'winston';
import { agentJobFinished } from './notifications';
import type { JobNotifier } from './service';
import type { AgentJob } from './types';
import type { AgentJobView } from './views';

export const JOB_UPDATE_EVENT = 'job-update';

/** The room of a user's agent connections in a tenant, so job updates reach only them. */
export function userRoom(tenantId: string, userId: string): string {
  return `agent-user:${tenantId}:${userId}`;
}

/**
 * Pushes job changes to the owner's open agent connections, and signals a domain event when a job finishes. Updates
 * only reach connections on this pod; clients also poll, so a user connected to another pod still sees them.
 */
export class SocketJobNotifier implements JobNotifier {
  private ios: IoNamespace[] = [];

  constructor(
    private readonly logger: Logger,
    private readonly eventService?: Pick<EventService, 'send'>,
  ) {}

  attach(ios: IoNamespace[]): void {
    this.ios = ios;
  }

  updated(job: AgentJob, view: AgentJobView): void {
    const room = userRoom(job.tenantId, job.user.id);
    for (const io of this.ios) {
      io.to(room).emit(JOB_UPDATE_EVENT, view);
    }
  }

  finished(job: AgentJob, view: AgentJobView): void {
    this.updated(job, view);
    try {
      this.eventService?.send(agentJobFinished(job));
    } catch (err) {
      this.logger.warn(`Failed to signal that AI request ${job.id} finished: ${err}`, {
        context: 'AgentQueue',
        tenant: job.tenantId,
      });
    }
  }
}
