import { AdspId, AuditService, TokenProvider } from '@abgov/adsp-service-sdk';
import { Logger } from 'winston';
import { FileRepository } from '../repository';
import { EventService, TenantService, ConfigurationService } from '@abgov/adsp-service-sdk';
import { FileDeletedAuditAction, FileServiceJobAuditActor, toFileAuditDetails } from '../audit';
import { ServiceConfiguration } from '../configuration';
import { fileDeleted } from '../events';
import { disabledFileMetrics, FileMetrics } from '../metrics';

import { jobUser } from './user';

interface DeleteJobProps {
  tokenProvider: TokenProvider;
  apiId: AdspId;
  serviceId: AdspId;
  logger: Logger;
  fileRepository: FileRepository;
  eventService: EventService;
  auditService: AuditService;
  tenantService: TenantService;
  configurationService: ConfigurationService;
  metrics?: FileMetrics;
}

export function getBeforeLastAccessed(retention: number) {
  const now = new Date();
  // last night
  now.setHours(0, 0, 0, 0);
  const beforeDate = new Date(now.setDate(now.getDate() - retention));
  return beforeDate.toISOString();
}

export function createDeleteOldFilesJob({
  apiId,
  serviceId,
  logger,
  fileRepository,
  configurationService,
  tenantService,
  tokenProvider,
  eventService,
  auditService,
  metrics = disabledFileMetrics,
}: DeleteJobProps) {
  return async (): Promise<void> => {
    try {
      logger.debug('Starting delete job...');

      const tenants = await tenantService.getTenants();
      const token = await tokenProvider.getAccessToken();

      let numberDeleted = 0;

      await Promise.all(
        tenants.map(async (tenant) => {
          const configuration = await configurationService.getConfiguration<ServiceConfiguration, ServiceConfiguration>(
            serviceId,
            token,
            tenant.id,
          );

          return await Promise.all(
            Object.keys(configuration).map(async (key) => {
              if (configuration[key].rules?.retention?.active) {
                const fileType = configuration[key];
                const retention = fileType.rules?.retention?.deleteInDays;
                if (!retention) {
                  logger.info(
                    `There is no file retention for file type ${fileType.id} - skip the file retention check.`,
                  );
                  return;
                }
                let after = null;
                const beforeLastAccessed = getBeforeLastAccessed(retention);

                do {
                  const { results, page } = await fileRepository.find(tenant.id, 20, after as string, {
                    lastAccessedBefore: beforeLastAccessed,
                    typeEquals: fileType.id,
                  });
                  logger.info(
                    `Found ${results?.length} files with last accessed before ${beforeLastAccessed} in file type ${fileType.id}.`,
                  );
                  for (const file of results) {
                    logger.info(
                      `File ${file.filename} of ${fileType.id} from tenant ${tenant.id} with lastAccessed ${file.lastAccessed} will be deleted.`,
                    );

                    if (!file.deleted) {
                      try {
                        const result = await file.markForDeletion(jobUser);
                        if (result.deleted) {
                          numberDeleted++;
                          metrics.recordDeletion(result, 'retention');
                          eventService.send(fileDeleted(apiId, jobUser, result));
                          void auditService.record(
                            FileDeletedAuditAction,
                            toFileAuditDetails(FileServiceJobAuditActor, result, {
                              reason: 'retention',
                              retentionDays: retention,
                            }),
                          );
                        }
                      } catch (err) {
                        logger.error(`Error deleting file with ID: ${file.id}. ${err}`);
                      }
                    }
                  }

                  after = page.next;
                } while (after);
              }
            }),
          );
        }),
      );

      logger.info(`Completed file delete job and deleted ${numberDeleted} files.`);
    } catch (err) {
      logger.error(`Error encountered in file deleting job. ${err}`);
    }
  };
}
