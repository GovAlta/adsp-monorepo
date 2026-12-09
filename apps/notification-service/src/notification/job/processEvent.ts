import {
  adspId,
  AdspId,
  Channel, // clean-code-ignore: 2.9
  ConfigurationService,
  EventService,
  ServiceDirectory,
  TenantService,
  TokenProvider,
} from '@abgov/adsp-service-sdk';
import type { DomainEvent, WorkQueueService } from '@core-services/core-common';
import { v4 as uuid } from 'uuid';
import { Logger } from 'winston';
import type { Notification, NotificationWorkItem } from '../types';
import type { SubscriptionRepository } from '../repository';
import { NotificationConfiguration } from '../configuration';
import { notificationConfigRetried, notificationGenerationFailed, notificationsGenerated } from '../events';
import { createNotificationMetrics, NotificationMetrics } from '../metrics';

interface ProcessEventJobProps {
  logger: Logger;
  serviceId: AdspId;
  tokenProvider: TokenProvider;
  tenantService: TenantService;
  directory: ServiceDirectory;
  configurationService: ConfigurationService;
  eventService: EventService;
  subscriptionRepository: SubscriptionRepository;
  queueService: WorkQueueService<NotificationWorkItem>;
  metrics?: NotificationMetrics;
}

const LOG_CONTEXT = { context: 'ProcessEventJob' };
const EMAIL_CONFIG_RETRY_DELAY_MS = 2000;
const EMAIL_CONFIG_MAX_RETRIES = 5;
export const createProcessEventJob =
  ({
    logger,
    serviceId,
    tokenProvider,
    tenantService,
    directory,
    configurationService,
    eventService,
    subscriptionRepository,
    queueService,
    metrics = createNotificationMetrics(undefined),
  }: ProcessEventJobProps) =>
  async (event: DomainEvent, retryOnError: boolean, done: (err?: unknown) => void): Promise<void> => {
    const { tenantId, namespace, name } = event;
    logger.debug(`Processing event ${namespace}:${name} for tenant ${tenantId}...`);

    // Skip processing of any event from the notification-service namespace.
    // Sending notifications for notification related events could result in infinite loops.
    if (namespace === serviceId.service) {
      done();
      logger.debug(`Skip processing ${namespace}:${name} for notifications since it's a ${serviceId} event`, {
        ...LOG_CONTEXT,
        tenant: tenantId?.toString(),
      });
      return;
    }

    // This is a unique value to provide traceability of one execution of notification generation.
    const generationId = uuid();
    try {
      const token = await tokenProvider.getAccessToken();
      let configuration = await configurationService.getConfiguration<
        NotificationConfiguration,
        NotificationConfiguration
      >(serviceId, token, tenantId);

      let types = configuration?.getEventNotificationTypes(event) || [];

      let configAttempts = 0;
      while (
        types.some((type) => type.channels.includes(Channel.email)) &&
        !configuration?.email?.fromEmail &&
        configAttempts < EMAIL_CONFIG_MAX_RETRIES
      ) {
        await new Promise((resolve) => setTimeout(resolve, EMAIL_CONFIG_RETRY_DELAY_MS));
        configAttempts++;
        logger.debug(
          `Retrying configuration retrieval (${configAttempts}/${EMAIL_CONFIG_MAX_RETRIES}) for tenant ${tenantId} since email fromEmail is not yet set...`,
          { ...LOG_CONTEXT, tenant: tenantId?.toString() },
        );
        // Cached configuration won't reflect a concurrent update until a push-service invalidation event
        // arrives, so force a bypass here instead of retrying against the same cached value.
        configurationService.clearCached?.(tenantId, serviceId.namespace, serviceId.service);
        configuration = await configurationService.getConfiguration<
          NotificationConfiguration,
          NotificationConfiguration
        >(serviceId, token, tenantId);
        types = configuration?.getEventNotificationTypes(event) || [];
      }

      const emailConfigStillMissing =
        types.some((type) => type.channels.includes(Channel.email)) && !configuration?.email?.fromEmail;

      if (configAttempts > 0) {
        eventService.send(notificationConfigRetried(generationId, event, configAttempts, !emailConfigStillMissing));
      }

      if (emailConfigStillMissing) {
        // Tenant configuration the platform team cannot fix, so it is not logged as an error that raises an alert.
        logger.warn(
          // clean-code-ignore: 2.9
          `Configuration not ready: email fromEmail is not set for tenant ${tenantId} processing event ${namespace}:${name}. Proceeding without waiting further.`,
          {
            ...LOG_CONTEXT,
            tenant: tenantId?.toString(),
          },
        );
      }

      let count = 0;
      if (types.length > 0) {
        const tenant = await tenantService.getTenant(tenantId);
        const subscriberAppUrl = await directory.getServiceUrl(adspId`urn:ads:platform:subscriber-app`);

        for (const type of types) {
          try {
            const notifications: Notification[] = await type.generateNotifications(
              logger,
              subscriberAppUrl,
              subscriptionRepository,
              configuration,
              event,
              { tenant },
            );

            const generatedAt = new Date().toISOString();
            for (const notification of notifications) {
              queueService.enqueue({ generationId, generatedAt, ...notification });
              metrics.recordRequested(notification);
            }

            if (notifications.length > 0) {
              eventService.send(notificationsGenerated(generationId, event, type, notifications.length));
            }

            count += notifications.length;
            logger.debug(
              `Generated ${notifications.length} notifications of type ${type.name} (ID: ${type.id}) for ${namespace}:${name} for tenant ${tenantId}.`,
              {
                ...LOG_CONTEXT,
                tenant: tenantId?.toString(),
              },
            );
          } catch (err) {
            logger.error(
              `Failed to generate notifications of type (ID: ${type.id}) for event ${namespace}:${name}.`,
              {
                ...LOG_CONTEXT,
                tenant: tenantId?.toString(),
              },
            );
            eventService.send(notificationGenerationFailed(generationId, event, type, err.message));
          }
        }
      }

      if (count > 0) {
        logger.info(`Generated ${count} notifications for event ${namespace}:${name} for tenant ${tenantId}.`, {
          ...LOG_CONTEXT,
          tenant: tenantId?.toString(),
        });
      } else {
        logger.debug(`Processed event ${namespace}:${name} for tenant ${tenantId} with no notifications generated.`, {
          ...LOG_CONTEXT,
          tenant: tenantId?.toString(),
        });
      }

      done();
    } catch (err) {
      // The work queue logs the terminal dead-letter failure at error level.
      logger.warn(`Error encountered on processing event ${namespace}:${name}. ${err}`, {
        ...LOG_CONTEXT,
        tenant: tenantId?.toString(),
      });
      done(err);
    }
  };
