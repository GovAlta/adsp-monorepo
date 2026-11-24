import { UnauthorizedUserError, type User } from '@abgov/adsp-service-sdk';
import { InvalidValueError, NotFoundError } from '@core-services/core-common';
import { Router, type Request, type RequestHandler } from 'express';
import type { Logger } from 'winston';
import type { AgentServiceConfiguration } from '../configuration';
import { canViewKeyUsage } from '../usage/access';
import type { AgentQueueService, JobOperation } from './service';
import { checkRequestSize, type AttachmentReader } from './sizeCheck';
import { JOB_STATUSES, type JobStatus } from './types';

const JOB_OPERATIONS: JobOperation[] = ['cancel', 'run-soon', 'run-tonight', 'retry', 'apply', 'discard'];
const QUEUE_OPERATIONS = ['move-up', 'move-down', 'cancel'] as const;

interface QueueRouterProps {
  service: AgentQueueService;
  logger: Logger;
  /** Tenants whose tenant admins, with core users, are the platform team that runs the queue. */
  tenantNames: Set<string>;
  /** The agent's usual turn, for the size check. */
  turnEstimate(agentId: string): number;
  createAttachmentReader(agentId: string): AttachmentReader;
}

function tenantIdOf(req: Request): string {
  return req.tenant?.id?.toString();
}

function parseStatuses(value: unknown): JobStatus[] | undefined {
  if (typeof value !== 'string' || !value) {
    return undefined;
  }
  const statuses = value.split(',').map((status) => status.trim()) as JobStatus[];
  const unknown = statuses.filter((status) => !JOB_STATUSES.includes(status));
  if (unknown.length) {
    throw new InvalidValueError('status', `has unknown values: ${unknown.join(', ')}.`);
  }
  return statuses;
}

function asyncHandler(handler: (req: Request, res: Parameters<RequestHandler>[1]) => Promise<void>): RequestHandler {
  return (req, res, next) => {
    handler(req, res).catch(next);
  };
}

export function createQueueRouter({
  service,
  tenantNames,
  turnEstimate,
  createAttachmentReader,
}: QueueRouterProps): Router {
  const router = Router();

  const assertPlatformTeam: RequestHandler = (req, _res, next) => {
    next(
      canViewKeyUsage(req.user, req.tenant, tenantNames)
        ? undefined
        : new UnauthorizedUserError('manage the AI request queue', req.user),
    );
  };

  router.post(
    '/agents/:agentId/size',
    asyncHandler(async (req, res) => {
      const { agentId } = req.params;
      const { content, context } = req.body ?? {};
      if (!Array.isArray(content)) {
        throw new InvalidValueError('content', 'must be an array of message parts.');
      }
      const configuration = await req.getServiceConfiguration<AgentServiceConfiguration, AgentServiceConfiguration>();
      if (!(await configuration.getAgent(agentId))) {
        throw new NotFoundError('agent', agentId);
      }

      const check = await checkRequestSize(
        { agentId, tenantId: req.tenant.id, content, context: context ?? {}, turnEstimate: turnEstimate(agentId) },
        service.getSettings(),
        createAttachmentReader(agentId),
      );
      res.send({
        size: check.size,
        queueable: check.queueable,
        estimateTokens: check.estimateTokens,
        reason: check.reason,
      });
    }),
  );

  router.get(
    '/jobs/summary',
    asyncHandler(async (req, res) => {
      res.send(await service.summary(req.user, tenantIdOf(req)));
    }),
  );

  router.put(
    '/jobs/preferences',
    asyncHandler(async (req, res) => {
      const { emailOnFinish } = req.body ?? {};
      if (typeof emailOnFinish !== 'boolean') {
        throw new InvalidValueError('emailOnFinish', 'must be true or false.');
      }
      res.send(await service.setEmailOnFinish(req.user, tenantIdOf(req), emailOnFinish));
    }),
  );

  router.get(
    '/jobs',
    asyncHandler(async (req, res) => {
      const { status, agentId, targetId, scope, top, after } = req.query;
      res.send(
        await service.list(req.user, tenantIdOf(req), {
          statuses: parseStatuses(status),
          agentId: typeof agentId === 'string' ? agentId : undefined,
          targetId: typeof targetId === 'string' ? targetId : undefined,
          scope: scope === 'tenant' ? 'tenant' : 'mine',
          top: top ? Number(top) : undefined,
          after: typeof after === 'string' ? after : undefined,
        }),
      );
    }),
  );

  router.get(
    '/jobs/:jobId',
    asyncHandler(async (req, res) => {
      const job = await service.getForUser(req.params.jobId, req.user, tenantIdOf(req));
      res.send(await service.detail(job));
    }),
  );

  router.post(
    '/jobs/:jobId',
    asyncHandler(async (req, res) => {
      const { operation, force } = req.body ?? {};
      if (!JOB_OPERATIONS.includes(operation)) {
        throw new InvalidValueError('operation', `must be one of ${JOB_OPERATIONS.join(', ')}.`);
      }
      const job = await service.getForUser(req.params.jobId, req.user, tenantIdOf(req));
      res.send(await service.operate(job, req.user, operation, force === true));
    }),
  );

  router.get(
    '/jobs/:jobId/messages',
    asyncHandler(async (req, res) => {
      const job = await service.getForUser(req.params.jobId, req.user, tenantIdOf(req));
      const configuration = await req.getServiceConfiguration<AgentServiceConfiguration, AgentServiceConfiguration>();
      const broker = await configuration.getAgent(job.agentId);
      // A tenant administrator reads the chat of someone else's request as its owner.
      const owner: User = { ...req.user, id: job.user.id };
      const messages = broker ? await broker.getThreadMessages(owner, job.threadId) : null;
      res.send({ messages: messages ?? [] });
    }),
  );

  router.get(
    '/queue',
    assertPlatformTeam,
    asyncHandler(async (_req, res) => {
      res.send(await service.overview());
    }),
  );

  router.put(
    '/queue/settings',
    assertPlatformTeam,
    asyncHandler(async (req, res) => {
      res.send(await service.saveSettings(req.body, req.user));
    }),
  );

  router.post(
    '/queue/jobs/:jobId',
    assertPlatformTeam,
    asyncHandler(async (req, res) => {
      const { operation } = req.body ?? {};
      if (!QUEUE_OPERATIONS.includes(operation)) {
        throw new InvalidValueError('operation', `must be one of ${QUEUE_OPERATIONS.join(', ')}.`);
      }
      if (operation === 'cancel') {
        await service.cancelInLine(req.params.jobId);
      } else {
        await service.moveInLine(req.params.jobId, operation === 'move-up' ? 'up' : 'down');
      }
      res.send({ line: (await service.overview()).line });
    }),
  );

  return router;
}

/** Answers the summary with the queue turned off, so clients hide the queue without an error. */
export const disabledQueueSummary: RequestHandler = (_req, res) => {
  res.send({ enabled: false });
};
