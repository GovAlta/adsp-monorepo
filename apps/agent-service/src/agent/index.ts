import { ServiceDirectory, TenantService, TokenProvider } from '@abgov/adsp-service-sdk';
import { assertAuthenticatedHandler } from '@core-services/core-common';
import { Application } from 'express';
import { Namespace as IoNamespace } from 'socket.io';
import { Logger } from 'winston';
import { createAgentRouter } from './router';
import type { UsageLedger } from './usage';
import type { AgentQueue } from './queue';

export * from './agents';
export * from './audit';
export * from './configuration';
export * from './events';
export * from './fileTypes';
export * from './jobs';
export * from './roles';
export { createUsageLedger, ModelUsageReporter, ModelUsageValueDefinition, setUsageLedger } from './usage';
export {
  AgentJobFinishedDefinition,
  AgentJobFinishedNotificationType,
  createAgentQueue,
  type AgentQueue,
} from './queue';

interface AgentMiddlewareProps {
  logger: Logger;
  directory: ServiceDirectory;
  tokenProvider: TokenProvider;
  tenantService: TenantService;
  usageLedger?: UsageLedger;
  keyUsageIo?: IoNamespace;
  queue?: AgentQueue;
}
export function applyAgentMiddleware(
  app: Application,
  ios: IoNamespace[],
  { logger, tenantService, usageLedger, keyUsageIo, queue }: AgentMiddlewareProps,
) {
  const router = createAgentRouter(ios, { logger, tenantService, usageLedger, keyUsageIo, queue });
  app.use('/agent/v1', assertAuthenticatedHandler, router);
}
