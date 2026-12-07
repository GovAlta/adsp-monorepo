import { AdspId, AuditService, EventService } from '@abgov/adsp-service-sdk';
import { DateTime, Duration } from 'luxon';
import { Logger } from 'winston';
import { FileService } from '../../file';
import { NotificationService } from '../../notification';
import { FormDeletedAuditAction, FormServiceJobAuditActor, recordFormAudit, toFormAuditDetails } from '../audit';
import { formDeleted } from '../events';
import { FormMetrics, noopFormMetrics } from '../metrics';
import { FormRepository } from '../repository';
import { FormStatus } from '../types';
import { jobUser } from './user';

interface DeleteJobProps {
  apiId: AdspId;
  logger: Logger;
  repository: FormRepository;
  eventService: EventService;
  auditService: AuditService;
  fileService: FileService;
  notificationService: NotificationService;
  metrics?: FormMetrics;
}

export const MAX_LOCKED_AGE = Duration.fromISO('P15D');
export function createDeleteJob({
  apiId,
  logger,
  repository,
  eventService,
  auditService,
  fileService,
  notificationService,
  metrics = noopFormMetrics,
}: DeleteJobProps) {
  return async (): Promise<void> => {
    try {
      logger.debug('Starting form delete job...');

      let after = null;
      let numberDeleted = 0;
      do {
        const { results, page } = await repository.find(20, after, {
          statusEquals: FormStatus.Locked,
          lockedBefore: DateTime.now().minus(MAX_LOCKED_AGE).toJSDate(),
        });

        for (const result of results) {
          try {
            const deleted = await result.delete(jobUser, fileService, notificationService);
            if (deleted) {
              numberDeleted++;
              metrics.recordDraftDeleted(result, 'lock_expired');
              eventService.send(formDeleted(apiId, jobUser, result));
              recordFormAudit(auditService, logger, FormDeletedAuditAction, () =>
                toFormAuditDetails(FormServiceJobAuditActor, result, {
                  reason: 'lock-expired',
                  locked: result.locked?.toISOString() ?? null,
                }),
              );
            }
          } catch (err) {
            // Log and continue with other forms if there's an error on form delete.
            logger.error(`Error deleting form with ID: ${result.id}. ${err}`);
          }
        }

        after = page.next;
      } while (after);

      logger.info(`Completed form delete job and deleted ${numberDeleted} forms.`);
    } catch (err) {
      logger.error(`Error encountered in form deleting job. ${err}`);
    }
  };
}
