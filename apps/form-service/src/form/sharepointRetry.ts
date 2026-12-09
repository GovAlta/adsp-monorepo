import { AdspId, AuditService, EventService } from '@abgov/adsp-service-sdk';
import { v4 as uuidv4 } from 'uuid';
import { Logger } from 'winston';
import {
  recordFormAudit,
  SharePointPushFailedAuditAction,
  SharePointPushRetriedAuditAction,
  toSharePointPushFailedAuditDetails,
  toSharePointPushRetriedAuditDetails,
} from './audit';
import { sharePointPushFailed, sharePointPushRetried } from './events';
import { FormEntity, FormSubmissionEntity } from './model';
import { FormRepository, FormSubmissionRepository } from './repository';
import {
  pushPartOf,
  SharePointClient,
  SharePointPush,
  SharePointPushRepository,
  SharePointPushResult,
  SharePointRetryDropReason,
  SharePointRetryOutcome,
  SharePointRetryService,
} from './sharepoint';

const LOG_CONTEXT = { context: 'SharePointRetryService' };

// The push has to finish inside this time, so a pod that dies mid-attempt leaves a push that falls due again.
const ATTEMPT_LEASE_MS = 3 * 60 * 1000;
const MAX_PUSHES_PER_RUN = 20;

export const DEFAULT_RETRY_DELAYS_SECONDS = '60,300,1800,7200';

export function parseRetryDelays(value: string): number[] {
  const delays = value.split(',').map((delay) => Number(delay.trim()));
  if (delays.some((delay) => !Number.isFinite(delay) || delay <= 0)) {
    throw new Error(`Retry delays must be a comma separated list of seconds, but got '${value}'.`);
  }
  return delays;
}

interface SharePointRetryServiceProps {
  apiId: AdspId;
  logger: Logger;
  client: SharePointClient;
  repository: SharePointPushRepository;
  formRepository: FormRepository;
  submissionRepository: FormSubmissionRepository;
  eventService: EventService;
  auditService: AuditService;
  // Seconds to wait after each failed attempt, so one more than this many attempts are made in total.
  retryDelaysSeconds: number[];
}

// Wraps the push to SharePoint so a failure that may pass is tried again later, including after a restart.
// A push is stored before it is first attempted, and removed once it succeeds or is given up on.
export class SharePointPushRetryService implements SharePointRetryService {
  private maxAttempts: number;

  constructor(private props: SharePointRetryServiceProps) {
    this.maxAttempts = props.retryDelaysSeconds.length + 1;
  }

  async push(
    form: FormEntity,
    submission?: FormSubmissionEntity,
    submissionPdfFileId?: string,
  ): Promise<SharePointPushResult> {
    const pending = await this.store(form, submission, submissionPdfFileId);
    const result = await this.props.client.push(form, submission, submissionPdfFileId);
    if (pending) {
      await this.settle(pending, form.definition?.sharepointConfigurationId, result);
    }
    return result;
  }

  async retryDue(): Promise<number> {
    let attempted = 0;
    while (attempted < MAX_PUSHES_PER_RUN) {
      const pending = await this.props.repository.claimDue(new Date(), ATTEMPT_LEASE_MS);
      if (!pending) {
        break;
      }
      attempted++;
      await this.retry(pending);
    }
    return attempted;
  }

  private async store(
    form: FormEntity,
    submission?: FormSubmissionEntity,
    submissionPdfFileId?: string,
  ): Promise<SharePointPush | null> {
    const pending: SharePointPush = {
      id: uuidv4(),
      tenantId: form.tenantId,
      formId: form.id,
      submissionId: submission?.id,
      submissionPdfFileId,
      destinationId: form.definition?.sharepointConfigurationId,
      submittedAt: form.submitted,
      attempts: 1,
      nextAttemptAt: new Date(Date.now() + ATTEMPT_LEASE_MS),
    };
    try {
      await this.props.repository.create(pending);
      return pending;
    } catch (err) {
      // The push is still attempted once, it just can't be repeated.
      this.props.logger.error(
        `Failed to store push of form (ID: ${form.id}) to SharePoint for retries: ${err}`,
        LOG_CONTEXT,
      );
      return null;
    }
  }

  private async retry(pending: SharePointPush): Promise<void> {
    const { logger, formRepository, submissionRepository, client, repository } = this.props;
    try {
      // Deleting a form leaves its row and files in SharePoint, so a stored PDF push still adds its link.
      if (pending.submissionPdfFileId && pending.destinationId) {
        const { tenantId, destinationId, formId, submissionId, submittedAt, submissionPdfFileId } = pending;
        await this.attempt(pending, destinationId, () =>
          client.pushSubmissionPdf({
            tenantId,
            destinationId,
            formId,
            submissionId,
            submittedAt,
            fileId: submissionPdfFileId,
          }),
        );
        return;
      }

      const form = await formRepository.get(pending.tenantId, pending.formId);
      const submission = pending.submissionId
        ? await submissionRepository.get(pending.tenantId, pending.submissionId, pending.formId)
        : undefined;
      const reason = dropReasonOf(pending, form, submission);
      if (reason) {
        logger.info(`Dropped retry of form (ID: ${pending.formId}) to SharePoint: ${reason}.`, LOG_CONTEXT);
        await repository.delete(pending.id);
        this.recordRetry(pending, pending.destinationId, { outcome: 'dropped', reason });
        return;
      }

      await this.attempt(pending, form.definition.sharepointConfigurationId, () =>
        client.push(form, submission, pending.submissionPdfFileId),
      );
    } catch (err) {
      logger.error(
        `Error encountered retrying push of form (ID: ${pending.formId}) to SharePoint: ${err}`,
        LOG_CONTEXT,
      );
    }
  }

  private async attempt(
    pending: SharePointPush,
    destinationId: string,
    push: () => Promise<SharePointPushResult>,
  ): Promise<void> {
    // Attempts that never finished, for example because the pod died each time, still count.
    const outcome =
      pending.attempts > this.maxAttempts
        ? await this.giveUp(pending, destinationId, pending.lastErrorCode ?? 'unknown')
        : await this.settle(pending, destinationId, await push());
    if (outcome) {
      this.recordRetry(pending, destinationId, outcome);
    }
  }

  // Resolves null when the outcome could not be stored, so the push stays due and is tried again.
  private async settle(
    pending: SharePointPush,
    destinationId: string,
    result: SharePointPushResult,
  ): Promise<SharePointRetryOutcome | null> {
    const { logger, repository, retryDelaysSeconds } = this.props;
    try {
      if (result.success === true) {
        await repository.delete(pending.id);
        return { outcome: 'succeeded' };
      }

      const delaySeconds = retryDelaysSeconds[pending.attempts - 1];
      if (result.retryable && delaySeconds !== undefined) {
        const nextAttemptAt = new Date(Date.now() + delaySeconds * 1000);
        await repository.reschedule(pending.id, nextAttemptAt, result.errorCode);
        logger.info(
          `Push of form (ID: ${pending.formId}) to SharePoint failed with ${result.errorCode}. ` +
            `Attempt ${pending.attempts} of ${this.maxAttempts}, retrying in ${delaySeconds} seconds.`,
          LOG_CONTEXT,
        );
        return { outcome: 'failed', errorCode: result.errorCode, nextAttemptAt };
      }
      return await this.giveUp(pending, destinationId, result.errorCode);
    } catch (err) {
      logger.error(
        `Error encountered recording push of form (ID: ${pending.formId}) to SharePoint: ${err}`,
        LOG_CONTEXT,
      );
      return null;
    }
  }

  private async giveUp(
    pending: SharePointPush,
    destinationId: string,
    errorCode: string,
  ): Promise<SharePointRetryOutcome> {
    const { apiId, logger, repository, eventService, auditService } = this.props;
    await repository.delete(pending.id);
    const part = pushPartOf(pending);
    eventService.send(sharePointPushFailed(apiId, pending, part, destinationId, errorCode, new Date()));
    recordFormAudit(auditService, logger, SharePointPushFailedAuditAction, () =>
      toSharePointPushFailedAuditDetails(pending, part, destinationId, errorCode),
    );
    logger.error(
      `Gave up pushing form (ID: ${pending.formId}) to SharePoint after ${pending.attempts} attempt(s): ${errorCode}.`,
      LOG_CONTEXT,
    );
    return { outcome: 'gave-up', errorCode };
  }

  private recordRetry(pending: SharePointPush, destinationId: string | undefined, result: SharePointRetryOutcome) {
    const { apiId, logger, eventService, auditService } = this.props;
    eventService.send(sharePointPushRetried(apiId, pending, destinationId, result, new Date()));
    recordFormAudit(auditService, logger, SharePointPushRetriedAuditAction, () =>
      toSharePointPushRetriedAuditDetails(pending, destinationId, result),
    );
  }
}

function dropReasonOf(
  pending: SharePointPush,
  form: FormEntity | null,
  submission: FormSubmissionEntity | null | undefined,
): SharePointRetryDropReason | null {
  if (!form) {
    return 'form-deleted';
  }
  if (!form.definition?.sharepointConfigurationId) {
    return 'destination-removed';
  }
  return pending.submissionId && !submission ? 'submission-deleted' : null;
}

export function createSharePointRetryService(props: SharePointRetryServiceProps): SharePointRetryService {
  return new SharePointPushRetryService(props);
}
