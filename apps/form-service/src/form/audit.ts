import {
  AdspId,
  AuditAction,
  AuditActor,
  AuditCategories,
  AuditEventStatus,
  AuditRecordDetails,
  AuditService,
  AuditSeverities,
  BuiltInRetentionClasses,
  isAllowedUser,
  toAuditActor,
  User,
} from '@abgov/adsp-service-sdk';
import { Logger } from 'winston';
import type { FormEntity, FormRegistrationEntity, FormSubmissionEntity } from './model';
import { FormServiceRoles } from './roles';
import {
  FailedSharePointPush,
  SharePointPush,
  SharePointPushPart,
  SharePointRetryOutcome,
  toSharePointRetryDetails,
} from './sharepoint';

const FORM_RESOURCE_TYPE = 'form';
const SUBMISSION_RESOURCE_TYPE = 'submission';
const DATA_REGISTER_RESOURCE_TYPE = 'data-register';
const REGISTRATION_RESOURCE_TYPE = 'registration';

export const FormCreatedAuditAction: AuditAction = {
  name: 'form.created',
  version: 1,
  category: AuditCategories.Administrative,
  severity: AuditSeverities.Info,
  retentionClass: BuiltInRetentionClasses.Compliance,
  resourceType: FORM_RESOURCE_TYPE,
  description: 'A new draft form is created.',
};

export const FormDataUpdatedAuditAction: AuditAction = {
  name: 'form.data-updated',
  version: 1,
  category: AuditCategories.DataAccess,
  severity: AuditSeverities.Info,
  retentionClass: BuiltInRetentionClasses.Standard,
  resourceType: FORM_RESOURCE_TYPE,
  description:
    'Form data (applicant input) is written. Recorded at most once per form and caller in 15 minutes; the data itself is not recorded.',
};

export const FormSubmittedAuditAction: AuditAction = {
  name: 'form.submitted',
  version: 1,
  category: AuditCategories.Administrative,
  severity: AuditSeverities.Info,
  retentionClass: BuiltInRetentionClasses.Compliance,
  resourceType: FORM_RESOURCE_TYPE,
  description: 'A form is submitted.',
};

export const FormLockedAuditAction: AuditAction = {
  name: 'form.locked',
  version: 1,
  category: AuditCategories.Administrative,
  severity: AuditSeverities.Warning,
  retentionClass: BuiltInRetentionClasses.Compliance,
  resourceType: FORM_RESOURCE_TYPE,
  description: 'A draft form is locked due to inactivity.',
};

export const FormUnlockedAuditAction: AuditAction = {
  name: 'form.unlocked',
  version: 1,
  category: AuditCategories.Administrative,
  severity: AuditSeverities.Warning,
  retentionClass: BuiltInRetentionClasses.Compliance,
  resourceType: FORM_RESOURCE_TYPE,
  description: 'A locked form is unlocked by an administrator.',
};

export const FormSetToDraftAuditAction: AuditAction = {
  name: 'form.set-to-draft',
  version: 1,
  category: AuditCategories.Administrative,
  severity: AuditSeverities.Warning,
  retentionClass: BuiltInRetentionClasses.Compliance,
  resourceType: FORM_RESOURCE_TYPE,
  description: 'A submitted form is set back to draft so that it can be changed.',
};

export const FormArchivedAuditAction: AuditAction = {
  name: 'form.archived',
  version: 1,
  category: AuditCategories.Administrative,
  severity: AuditSeverities.Info,
  retentionClass: BuiltInRetentionClasses.Compliance,
  resourceType: FORM_RESOURCE_TYPE,
  description: 'A form is archived.',
};

export const FormDeletedAuditAction: AuditAction = {
  name: 'form.deleted',
  version: 1,
  category: AuditCategories.Administrative,
  severity: AuditSeverities.Warning,
  retentionClass: BuiltInRetentionClasses.Compliance,
  resourceType: FORM_RESOURCE_TYPE,
  description: 'A form, its data and its files are permanently deleted.',
};

export const FormAccessCodeSentAuditAction: AuditAction = {
  name: 'form.access-code-sent',
  version: 1,
  category: AuditCategories.Security,
  severity: AuditSeverities.Info,
  retentionClass: BuiltInRetentionClasses.Security,
  resourceType: FORM_RESOURCE_TYPE,
  description: 'A time-limited access code is sent to the applicant of a form.',
};

export const FormAccessedWithCodeAuditAction: AuditAction = {
  name: 'form.accessed-with-code',
  version: 1,
  category: AuditCategories.Security,
  severity: AuditSeverities.Info,
  retentionClass: BuiltInRetentionClasses.Security,
  resourceType: FORM_RESOURCE_TYPE,
  description: 'Form data is accessed using a verified access code.',
};

export const SubmissionDeletedAuditAction: AuditAction = {
  name: 'submission.deleted',
  version: 1,
  category: AuditCategories.Administrative,
  severity: AuditSeverities.Warning,
  retentionClass: BuiltInRetentionClasses.Compliance,
  resourceType: SUBMISSION_RESOURCE_TYPE,
  description: 'A form submission and its copy of the form data are permanently deleted.',
};

export const DataRegisterCreatedAuditAction: AuditAction = {
  name: 'data-register.created',
  version: 1,
  category: AuditCategories.Administrative,
  severity: AuditSeverities.Info,
  retentionClass: BuiltInRetentionClasses.Standard,
  resourceType: DATA_REGISTER_RESOURCE_TYPE,
  description: 'A data register is created.',
};

export const DataRegisterUpdatedAuditAction: AuditAction = {
  name: 'data-register.updated',
  version: 1,
  category: AuditCategories.Administrative,
  severity: AuditSeverities.Info,
  retentionClass: BuiltInRetentionClasses.Standard,
  resourceType: DATA_REGISTER_RESOURCE_TYPE,
  description: 'The entries or description of a data register are updated.',
};

export const DataRegisterDeletedAuditAction: AuditAction = {
  name: 'data-register.deleted',
  version: 1,
  category: AuditCategories.Administrative,
  severity: AuditSeverities.Warning,
  retentionClass: BuiltInRetentionClasses.Standard,
  resourceType: DATA_REGISTER_RESOURCE_TYPE,
  description: 'A data register is deleted.',
};

export const RegistrationSubmittedAuditAction: AuditAction = {
  name: 'registration.submitted',
  version: 1,
  category: AuditCategories.Administrative,
  severity: AuditSeverities.Info,
  retentionClass: BuiltInRetentionClasses.Standard,
  resourceType: REGISTRATION_RESOURCE_TYPE,
  description: 'A registration requesting access to a restricted form is submitted.',
};

export const RegistrationReviewedAuditAction: AuditAction = {
  name: 'registration.reviewed',
  version: 1,
  category: AuditCategories.Administrative,
  severity: AuditSeverities.Info,
  retentionClass: BuiltInRetentionClasses.Compliance,
  resourceType: REGISTRATION_RESOURCE_TYPE,
  description: 'A registration requesting access to a restricted form is approved or denied.',
};

export const SharePointPushFailedAuditAction: AuditAction = {
  name: 'sharepoint.push-failed',
  version: 1,
  category: AuditCategories.Runtime,
  severity: AuditSeverities.Warning,
  retentionClass: BuiltInRetentionClasses.Standard,
  resourceType: FORM_RESOURCE_TYPE,
  description:
    'A submitted form or its submission PDF could not be pushed to its SharePoint destination, after the retries ran out, on a failure retrying cannot fix, or because the PDF was not generated.',
};

export const SharePointPushRetriedAuditAction: AuditAction = {
  name: 'sharepoint.push-retried',
  version: 1,
  category: AuditCategories.Runtime,
  severity: AuditSeverities.Info,
  retentionClass: BuiltInRetentionClasses.Standard,
  resourceType: FORM_RESOURCE_TYPE,
  description:
    'A push of a submitted form or its submission PDF to SharePoint is retried. The outcome is succeeded, failed, gave-up or dropped.',
};

export const FormAuditActions: AuditAction[] = [
  FormCreatedAuditAction,
  FormDataUpdatedAuditAction,
  FormSubmittedAuditAction,
  FormLockedAuditAction,
  FormUnlockedAuditAction,
  FormSetToDraftAuditAction,
  FormArchivedAuditAction,
  FormDeletedAuditAction,
  FormAccessCodeSentAuditAction,
  FormAccessedWithCodeAuditAction,
  SubmissionDeletedAuditAction,
  DataRegisterCreatedAuditAction,
  DataRegisterUpdatedAuditAction,
  DataRegisterDeletedAuditAction,
  RegistrationSubmittedAuditAction,
  RegistrationReviewedAuditAction,
  SharePointPushFailedAuditAction,
  SharePointPushRetriedAuditAction,
];

/**
 * Actor of operations an intake application performs on behalf of an anonymous applicant. Applicant details are
 * personal information, so they are never recorded; the calling service account is in the `callerId` metadata.
 */
export const AnonymousApplicantAuditActor: AuditActor = {
  id: 'anonymous-applicant',
  type: 'user',
  name: 'Anonymous applicant',
};

/** Actor of the scheduled jobs that lock inactive drafts and delete expired locked forms, and of SharePoint pushes. */
export const FormServiceJobAuditActor: AuditActor = {
  id: 'form-service-job',
  type: 'system',
  name: 'Form service job',
};

type AuditedForm = Pick<FormEntity, 'tenantId' | 'id' | 'status' | 'anonymousApplicant' | 'dryRun' | 'definition'>;

const isAnonymousApplicantOperation = (user: User, form: AuditedForm): boolean =>
  !!form.anonymousApplicant && isAllowedUser(user, form.tenantId, FormServiceRoles.IntakeApp, true);

/**
 * Builds the details of an audit event about a form. Form data is never included; the metadata only describes the
 * form and the operation.
 */
export function toFormAuditDetails(
  actor: AuditActor,
  form: AuditedForm,
  metadata: Record<string, unknown> = {},
): AuditRecordDetails {
  return {
    tenantId: form.tenantId,
    actor,
    resource: { type: FORM_RESOURCE_TYPE, id: form.id },
    correlationId: form.id,
    metadata: {
      definitionId: form.definition?.id ?? null,
      status: form.status,
      anonymousApplicant: !!form.anonymousApplicant,
      dryRun: !!form.dryRun,
      ...metadata,
    },
  };
}

/**
 * Builds the details of a form operation performed by a user. Intake application calls on behalf of an anonymous
 * applicant are attributed to the anonymous applicant actor.
 */
export function toFormOperationAuditDetails(
  user: User,
  form: AuditedForm,
  metadata: Record<string, unknown> = {},
): AuditRecordDetails {
  return isAnonymousApplicantOperation(user, form)
    ? toFormAuditDetails(AnonymousApplicantAuditActor, form, { ...metadata, callerId: user.id })
    : toFormAuditDetails(toAuditActor(user), form, metadata);
}

export function toSubmissionDeletedAuditDetails(
  user: User,
  submission: Pick<FormSubmissionEntity, 'tenantId' | 'id' | 'formId' | 'formDefinitionId' | 'dryRun'>,
): AuditRecordDetails {
  return {
    tenantId: submission.tenantId,
    actor: toAuditActor(user),
    resource: { type: SUBMISSION_RESOURCE_TYPE, id: submission.id },
    correlationId: submission.formId,
    metadata: {
      formId: submission.formId,
      definitionId: submission.formDefinitionId ?? null,
      dryRun: !!submission.dryRun,
    },
  };
}

export function toDataRegisterAuditDetails(
  user: User,
  tenantId: AdspId,
  name: string,
  metadata: Record<string, unknown> = {},
): AuditRecordDetails {
  return {
    tenantId,
    actor: toAuditActor(user),
    resource: { type: DATA_REGISTER_RESOURCE_TYPE, id: name, name },
    correlationId: name,
    metadata: { name, ...metadata },
  };
}

export function toRegistrationAuditDetails(
  user: User,
  registration: Pick<FormRegistrationEntity, 'tenantId' | 'id' | 'formDefinitionId' | 'status'>,
): AuditRecordDetails {
  return {
    tenantId: registration.tenantId,
    actor: toAuditActor(user),
    resource: { type: REGISTRATION_RESOURCE_TYPE, id: registration.id },
    correlationId: registration.id,
    metadata: { definitionId: registration.formDefinitionId, status: registration.status },
  };
}

const toSharePointPushAuditDetails = (
  push: Pick<SharePointPush, 'tenantId' | 'formId'>,
  status: AuditEventStatus,
  metadata: Record<string, unknown>,
): AuditRecordDetails => ({
  tenantId: push.tenantId,
  status,
  actor: FormServiceJobAuditActor,
  resource: { type: FORM_RESOURCE_TYPE, id: push.formId },
  correlationId: push.formId,
  metadata,
});

export const toSharePointPushFailedAuditDetails = (
  push: FailedSharePointPush,
  part: SharePointPushPart,
  destinationId: string,
  errorCode: string,
): AuditRecordDetails =>
  toSharePointPushAuditDetails(push, 'failure', {
    part,
    destinationId,
    submissionId: push.submissionId ?? null,
    errorCode,
    attempts: push.attempts,
  });

export const toSharePointPushRetriedAuditDetails = (
  push: SharePointPush,
  destinationId: string | undefined,
  result: SharePointRetryOutcome,
): AuditRecordDetails =>
  toSharePointPushAuditDetails(
    push,
    result.outcome === 'succeeded' ? 'success' : 'failure',
    toSharePointRetryDetails(push, destinationId, result),
  );

/**
 * Records an audit event without blocking or failing the operation. The SDK logs events that are not recorded and
 * treats a disabled audit client as a silent no-op, so only errors building the details are logged here. The SDK
 * documents that record() never rejects; a rejection is still caught so it can't become an unhandled rejection.
 */
export function recordFormAudit(
  auditService: AuditService,
  logger: Logger,
  action: AuditAction,
  getDetails: () => AuditRecordDetails,
): void {
  const warn = (err: unknown) =>
    logger.warn(`Failed to record audit event ${action.name}: ${err}`, { context: 'form-audit' });

  try {
    auditService.record(action, getDetails()).catch(warn);
  } catch (err) {
    warn(err);
  }
}

/** Form data updates are audited at most once per form and caller in this window, since drafts are autosaved. */
export const DATA_UPDATED_AUDIT_WINDOW_MS = 15 * 60 * 1000;
const MAX_THROTTLE_ENTRIES = 10000;

/**
 * Creates an in-memory throttle that allows a key once per window. Each service instance throttles independently.
 * Returns true if an event for the key should be recorded, and starts a new window for the key when it does.
 */
export function createAuditThrottle(
  windowMs: number,
  now: () => number = Date.now,
  maxEntries = MAX_THROTTLE_ENTRIES,
): (key: string) => boolean {
  // Map iteration follows insertion order, and keys are re-inserted when recorded, so the oldest entries come first.
  const lastRecorded = new Map<string, number>();

  return (key: string) => {
    const current = now();
    const last = lastRecorded.get(key);
    if (last !== undefined && current - last < windowMs) {
      return false;
    }

    lastRecorded.delete(key);
    lastRecorded.set(key, current);

    for (const [oldKey, recorded] of lastRecorded) {
      if (lastRecorded.size <= maxEntries && current - recorded < windowMs) {
        break;
      }
      lastRecorded.delete(oldKey);
    }

    return true;
  };
}
