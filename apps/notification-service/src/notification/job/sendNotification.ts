import { EventService } from '@abgov/adsp-service-sdk';
import { InvalidOperationError } from '@core-services/core-common';
import { Logger } from 'winston';
import { getNotificationAuditActions, NotificationAuditor, toNotificationAuditDetails } from '../audit';
import { notificationSendFailed, notificationSent } from '../events';
import { createNotificationMetrics, NotificationMetrics } from '../metrics';
import { NotificationWorkItem, Providers } from '../types';

interface SendNotificationJobProps {
  logger: Logger;
  eventService: EventService;
  auditor: NotificationAuditor;
  providers: Providers;
  metrics?: NotificationMetrics;
}

const LOG_CONTEXT = { context: 'SendNotificationJob' };
export const createSendNotificationJob =
  ({
    logger,
    eventService,
    auditor,
    providers,
    metrics = createNotificationMetrics(undefined),
  }: SendNotificationJobProps) =>
  async (notification: NotificationWorkItem, retryOnError: boolean, done: (err?: unknown) => void): Promise<void> => {
    logger.debug(
      `Processing notification of type '${notification.type.id}' via ${notification.channel} provider.`,
      { ...LOG_CONTEXT, tenant: notification.tenantId?.toString() }
    );
    const provider = providers[notification.channel];
    if (!provider) {
      // Note: This is not recoverable since the providers are statically defined right now.
      throw new InvalidOperationError(`No provider found for channel: ${notification.channel}`);
    } else {
      try {
        await provider.send(notification);
        metrics.recordSent(notification);
        eventService.send(notificationSent(notification));
        auditor(getNotificationAuditActions(notification).sent, toNotificationAuditDetails(notification));
        logger.debug(
          `Sent notification of type '${notification.type.id}' via ${notification.channel} provider.`,
          { ...LOG_CONTEXT, tenant: notification.tenantId?.toString() }
        );
        done();
      } catch (err) {
        metrics.recordSendFailure(notification, !retryOnError);
        // The work queue logs the terminal dead-letter failure at error level.
        logger.warn(`Error encountered in ${notification.channel} provider. ${err}`, {
          ...LOG_CONTEXT,
          tenant: notification.tenantId?.toString(),
        });
        done(err);
        if (!retryOnError) {
          eventService.send(notificationSendFailed(notification, err.message));
          auditor(getNotificationAuditActions(notification).failed, {
            ...toNotificationAuditDetails(notification, { error: err.message }),
            status: 'failure',
          });
        }
      }
    }
  };
