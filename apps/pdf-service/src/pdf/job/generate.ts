import { AdspId, AuditService, ConfigurationService, EventService, TokenProvider } from '@abgov/adsp-service-sdk';
import { NotFoundError } from '@core-services/core-common';
import { FileResult, FileService, JobRepository } from '@core-services/job-common';
import * as path from 'path';
import { Logger } from 'winston';
import { PdfJobGeneratedAuditAction, toAuditError, toPdfJobAuditDetails, toRequesterAuditActor } from '../audit';
import { pdfGenerated, pdfGenerationFailed } from '../events';
import { PdfMetrics } from '../metrics';
import { PdfTemplateEntity } from '../model';
import { PdfServiceWorkItem } from './types';

export interface GenerateJobProps {
  logger: Logger;
  serviceId: AdspId;
  tokenProvider: TokenProvider;
  configurationService: ConfigurationService;
  repository: JobRepository<FileResult>;
  fileService: FileService;
  eventService: EventService;
  auditService: AuditService;
  metrics?: PdfMetrics;
}

const context = 'GenerateJob';
export function createGenerateJob({
  logger,
  serviceId,
  tokenProvider,
  configurationService,
  repository,
  fileService,
  eventService,
  auditService,
  metrics,
}: GenerateJobProps) {
  return async (
    {
      tenantId: tenantIdValue,
      timestamp,
      jobId,
      fileType,
      filename,
      recordId,
      templateId,
      context,
      data,
      requestedBy,
    }: PdfServiceWorkItem,
    retryOnError: boolean,
    done: (err?: Error) => void
  ): Promise<void> => {
    const pdfFilename = path.basename(filename, path.extname(filename)) + '.pdf';
    logger.info(`Starting generation of PDF (ID: ${jobId}) file: ${pdfFilename}...`, {
      context,
      tenant: tenantIdValue,
    });

    const auditActor = toRequesterAuditActor(requestedBy);
    let tenantId: AdspId;
    let auditTarget = { tenantId, jobId, templateId, filename, fileType, recordId };

    try {
      tenantId = AdspId.parse(tenantIdValue);
      auditTarget = { ...auditTarget, tenantId };

      const token = await tokenProvider.getAccessToken();
      const [configuration] = await configurationService.getConfiguration<Record<string, PdfTemplateEntity>>(
        serviceId,
        token,
        tenantId
      );

      const pdfTemplate = configuration[templateId];
      if (!pdfTemplate) {
        throw new NotFoundError('PDF Template', templateId);
      }

      const pdf = await pdfTemplate.generate({ data });

      logger.debug(`Generation of PDF (ID: ${jobId}) completed PDF creation from content...`, {
        context,
        tenant: tenantId?.toString(),
      });

      const result = await fileService.upload(tenantId, fileType, recordId, pdfFilename, pdf);

      eventService.send(pdfGenerated(tenantId, jobId, templateId, context, result, requestedBy));
      // Recorded with pdf-generated so the metric reconciles with the event log, including the rare case
      // where a later terminal error also sends pdf-generation-failed.
      metrics?.recordCompleted(tenantIdValue, templateId, 'success', timestamp);

      logger.info(`Generated PDF (ID: ${jobId}) file ${pdfFilename} and uploaded to file service at: ${result.urn}`, {
        context,
        tenant: tenantId?.toString(),
      });

      await repository.update(jobId, 'completed', result);
      void auditService.record(
        PdfJobGeneratedAuditAction,
        toPdfJobAuditDetails(auditActor, auditTarget, { fileId: result?.id }),
      );
      done();
    } catch (err) {
      if (!retryOnError) {
        try {
          await repository.update(jobId, 'failed');
        } catch (updateErr) {
          logger.warn(`Failed to update PDF job (ID: ${jobId}) status to failed. ${updateErr}`, { context });
        }
        eventService.send(pdfGenerationFailed(tenantId, jobId, templateId, context, requestedBy, { error: err.toString() }));
        metrics?.recordCompleted(tenantIdValue, templateId, 'failure', timestamp);
        void auditService.record(PdfJobGeneratedAuditAction, {
          ...toPdfJobAuditDetails(auditActor, auditTarget, { error: toAuditError(err) }),
          status: 'failure',
        });
        logger.error(`Generation of PDF (ID: ${jobId}) failed with error. ${err}`);
      }

      done(err);
    }
  };
}
