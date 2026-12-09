import { Observable } from 'rxjs';
import { Logger } from 'winston';
import {
  AdspId,
  ConfigurationService,
  EventService,
  ServiceDirectory,
  TenantService,
  TokenProvider,
} from '@abgov/adsp-service-sdk';
import { DomainEventWorkItem, WorkQueueService } from '@core-services/core-common';
import { NotificationAuditor } from '../audit';
import { NotificationMetrics } from '../metrics';
import { createProcessEventJob } from './processEvent';
import { SubscriptionRepository } from '../repository';
import { NotificationWorkItem, Providers } from '../types';
import { createSendNotificationJob } from './sendNotification';

interface JobProps {
  serviceId: AdspId;
  logger: Logger;
  tokenProvider: TokenProvider;
  tenantService: TenantService;
  directory: ServiceDirectory;
  configurationService: ConfigurationService;
  eventService: EventService;
  auditor: NotificationAuditor;
  events: Observable<DomainEventWorkItem>;
  queueService: WorkQueueService<NotificationWorkItem>;
  subscriptionRepository: SubscriptionRepository;
  providers: Providers;
  metrics: NotificationMetrics;
}

export const createJobs = ({
  serviceId,
  logger,
  tokenProvider,
  tenantService,
  directory,
  configurationService,
  eventService,
  auditor,
  events,
  queueService,
  subscriptionRepository,
  providers,
  metrics,
}: JobProps): void => {
  const sendNotificationJob = createSendNotificationJob({
    logger,
    eventService,
    auditor,
    providers,
    metrics,
  });

  const processEventJob = createProcessEventJob({
    serviceId,
    logger,
    tokenProvider,
    tenantService,
    directory,
    configurationService,
    eventService,
    subscriptionRepository,
    queueService,
    metrics,
  });

  events.subscribe(({ item, retryOnError, done }) => processEventJob(item, retryOnError, done));

  queueService.getItems().subscribe(({ item, retryOnError, done }) => sendNotificationJob(item, retryOnError, done));
};
