import { AdspId, DomainEvent, DomainEventDefinition, Stream, User } from '@abgov/adsp-service-sdk';
import { FormEntity, FormRegistrationEntity, FormSubmissionEntity } from './model';
import { mapForm } from './mapper';
import { SUBMITTED_FORM } from './pdf';
import { FormServiceRoles } from './roles';
import { SUPPORT_COMMENT_TOPIC_TYPE_ID } from './comment';
import {
  FailedSharePointPush,
  SharePointPush,
  SharePointPushPart,
  SharePointRetryOutcome,
  toSharePointRetryDetails,
} from './sharepoint';
import { RegistrationStatus } from './types';

export const FORM_CREATED = 'form-created';
export const FORM_DELETED = 'form-deleted';

export const FORM_LOCKED = 'form-locked';
export const FORM_UNLOCKED = 'form-unlocked';
export const FORM_SET_TO_DRAFT = 'form-to-draft';
export const FORM_SUBMITTED = 'form-submitted';
export const FORM_ARCHIVED = 'form-archived';

export const FORM_MESSAGE_TO_APPLICANT = 'form-message-to-applicant';
export const FORM_MESSAGE_TO_REVIEWER = 'form-message-to-reviewer';
export const FORM_MESSAGE_FORWARDED = 'form-message-forwarded';

export const SUBMISSION_DISPOSITIONED = 'submission-dispositioned';
export const SUBMISSION_DELETED = 'submission-deleted';

export const REGISTRATION_SUBMITTED = 'registration-submitted';
export const REGISTRATION_REVIEWED = 'registration-reviewed';

export const SHAREPOINT_PUSH_FAILED = 'sharepoint-push-failed';
export const SHAREPOINT_PUSH_RETRIED = 'sharepoint-push-retried';

const userInfoSchema = {
  type: 'object',
  properties: {
    id: { type: 'string', examples: ['1c0fa56b-f818-4cc7-9254-7513aecb5d9f'] },
    name: { type: 'string', examples: ['A.N.Other'] },
  },
};

export const formSchema = {
  type: 'object',
  properties: {
    definition: {
      type: 'object',
      properties: {
        id: { type: 'string', examples: ['adsp-support-request'] },
        name: { type: 'string', examples: ['ADSP Support request'] },
      },
    },
    id: { type: 'string' },
    securityClassification: {
      type: ['string', 'null'],
      enum: [
        'public',
        'protected a',
        'protected b',
        'protected c',
        '', //The empty string is to handle old file types that do not have a security classification
        null,
      ],
      default: 'protected b',
    },
    formDraftUrl: { type: 'string' },
    status: { type: 'string' },
    created: { type: 'string', format: 'date-time' },
    locked: { oneOf: [{ type: 'string', format: 'date-time' }, { type: 'null' }] },
    submitted: { oneOf: [{ type: 'string', format: 'date-time' }, { type: 'null' }] },
    lastAccessed: { type: 'string', format: 'date-time' },
  },
};

export const FormCreatedDefinition: DomainEventDefinition = {
  name: FORM_CREATED,
  description: 'Signalled when a form is created.',
  payloadSchema: {
    type: 'object',
    properties: {
      form: formSchema,
      createdBy: userInfoSchema,
    },
  },
};

export const FormDeletedDefinition: DomainEventDefinition = {
  name: FORM_DELETED,
  description: 'Signalled when a form is deleted.',
  payloadSchema: {
    type: 'object',
    properties: {
      urn: { type: 'string' },
      id: { type: 'string' },
      deletedBy: userInfoSchema,
    },
  },
};

export const FormStatusLockedDefinition: DomainEventDefinition = {
  name: FORM_LOCKED,
  description: 'Signalled when a draft form is locked because it has not been accessed.',
  payloadSchema: {
    type: 'object',
    properties: {
      form: formSchema,
      lockedBy: userInfoSchema,
      deleteOn: { type: 'string', format: 'date-time' },
    },
  },
};

export const FormStatusUnlockedDefinition: DomainEventDefinition = {
  name: FORM_UNLOCKED,
  description: 'Signalled when a draft form is unlocked by an administrator.',
  payloadSchema: {
    type: 'object',
    properties: {
      form: formSchema,
      unlockedBy: userInfoSchema,
    },
  },
};

export const FormStatusSubmittedDefinition: DomainEventDefinition = {
  name: FORM_SUBMITTED,
  description: 'Signalled when a form is submitted.',
  payloadSchema: {
    type: 'object',
    properties: {
      form: formSchema,
      submittedBy: userInfoSchema,
      submission: {
        type: ['object', 'null'],
        properties: {
          id: { type: 'string' },
        },
      },
      data: {
        type: ['object', 'null'],
        description: 'Form submission data, included when includeDataInSubmission is enabled on the definition.',
      },
    },
  },
  interval: {
    namespace: 'form-service',
    name: FORM_CREATED,
    metric: ['form-service', 'form-entry', 'definitionId'],
  },
};

export const FormStatusSetToDraftDefinition: DomainEventDefinition = {
  name: FORM_SET_TO_DRAFT,
  description: 'Signalled when a form is set back to draft.',
  payloadSchema: {
    type: 'object',
    properties: {
      form: formSchema,
      submittedBy: userInfoSchema,
    },
  },
};

export const FormStatusArchivedDefinition: DomainEventDefinition = {
  name: FORM_ARCHIVED,
  description: 'Signalled when a form is archived.',
  payloadSchema: {
    type: 'object',
    properties: {
      id: { type: 'string' },
      archivedBy: userInfoSchema,
    },
  },
};

export const SubmissionDispositionedDefinition: DomainEventDefinition = {
  name: SUBMISSION_DISPOSITIONED,
  description: 'Signalled when a form submission is dispositioned.',
  payloadSchema: {
    type: 'object',
    properties: {
      id: { type: 'string' },
      form: formSchema,
      submission: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          createdBy: userInfoSchema,
          disposition: {
            type: 'object',
            properties: {
              status: { type: 'string' },
              reason: { type: 'string' },
            },
          },
        },
      },
    },
  },
  interval: {
    namespace: 'form-service',
    name: FORM_SUBMITTED,
    metric: ['form-service', 'submission-processing', 'definitionId'],
  },
};

export const SubmissionDeletedDefinition: DomainEventDefinition = {
  name: SUBMISSION_DELETED,
  description: 'Signalled when a form submission is deleted.',
  payloadSchema: {
    type: 'object',
    properties: {
      id: { type: 'string' },
      urn: { type: 'string' },
      deletedBy: userInfoSchema,
    },
  },
};

// Applicant name, email and registration answers are personal information and are not included in event payloads.
const registrationSchema = {
  type: 'object',
  properties: {
    id: { type: 'string' },
    formDefinitionId: { type: 'string' },
    status: { type: 'string', enum: ['pending', 'approved', 'denied'] },
    submittedAt: { type: 'string', format: 'date-time' },
    reviewedAt: { type: ['string', 'null'], format: 'date-time' },
    reviewedBy: userInfoSchema,
  },
};

const registrationDefinitionSchema = {
  type: 'object',
  properties: {
    id: { type: 'string' },
    name: { type: 'string' },
  },
};

export const RegistrationSubmittedDefinition: DomainEventDefinition = {
  name: REGISTRATION_SUBMITTED,
  description: 'Signalled when a registration requesting access to a restricted form is submitted.',
  payloadSchema: {
    type: 'object',
    properties: {
      registration: registrationSchema,
      definition: registrationDefinitionSchema,
      // The form's reviewers mailbox, which the reviewer notification is addressed to, and a link to the requests.
      notificationEmail: { type: 'string' },
      formAdminUrl: { type: 'string' },
    },
  },
};

export const RegistrationReviewedDefinition: DomainEventDefinition = {
  name: REGISTRATION_REVIEWED,
  description: 'Signalled when a registration requesting access to a restricted form is approved or denied.',
  payloadSchema: {
    type: 'object',
    properties: {
      registration: registrationSchema,
      definition: registrationDefinitionSchema,
      // Notification templates can only test whether a value is set, so the decision is also a flag.
      approved: { type: 'boolean' },
      // Only for denied requests: the applicant is told why. Comments on approvals are kept for reviewers.
      reviewComment: { type: 'string' },
    },
  },
};

interface RegistrationDefinition {
  id: string;
  name: string;
}

function toRegistrationEvent(
  name: string,
  registration: FormRegistrationEntity,
  definition: RegistrationDefinition,
  extra: Record<string, unknown> = {},
): DomainEvent {
  return {
    name,
    timestamp: new Date(),
    tenantId: registration.tenantId,
    correlationId: registration.id,
    context: { definitionId: registration.formDefinitionId },
    payload: {
      registration: {
        id: registration.id,
        formDefinitionId: registration.formDefinitionId,
        status: registration.status,
        submittedAt: registration.submittedAt,
        reviewedAt: registration.reviewedAt ?? null,
        reviewedBy: registration.reviewedBy,
      },
      definition: { id: definition.id, name: definition.name },
      ...extra,
    },
  };
}

export function registrationSubmitted(
  registration: FormRegistrationEntity,
  definition: RegistrationDefinition,
  reviewers: { notificationEmail?: string; formAdminUrl?: string } = {},
): DomainEvent {
  return toRegistrationEvent(REGISTRATION_SUBMITTED, registration, definition, {
    ...(reviewers.notificationEmail ? { notificationEmail: reviewers.notificationEmail } : {}),
    ...(reviewers.formAdminUrl ? { formAdminUrl: reviewers.formAdminUrl } : {}),
  });
}

export function registrationReviewed(
  registration: FormRegistrationEntity,
  definition: RegistrationDefinition,
): DomainEvent {
  const reviewComment = registration.applicantComment;
  return toRegistrationEvent(REGISTRATION_REVIEWED, registration, definition, {
    approved: registration.status === RegistrationStatus.Approved,
    ...(reviewComment ? { reviewComment } : {}),
  });
}

function getCorrelationId(form: ReturnType<typeof mapForm>) {
  return form?.urn;
}

export function formCreated(apiId: AdspId, user: User, form: FormEntity, dryRun: boolean): DomainEvent {
  const formResponse = mapForm(apiId, form, dryRun);
  return {
    name: FORM_CREATED,
    timestamp: form.created,
    tenantId: form.tenantId,
    correlationId: getCorrelationId(formResponse),
    context: {
      definitionId: form.definition.id,
      formId: form.id,
    },
    payload: {
      form: formResponse,
      createdBy: {
        id: user.id,
        name: user.name,
      },
    },
  };
}

export function formDeleted(apiId: AdspId, user: User, form: FormEntity): DomainEvent {
  const formResponse = mapForm(apiId, form);
  return {
    name: FORM_DELETED,
    timestamp: new Date(),
    tenantId: form.tenantId,
    correlationId: getCorrelationId(formResponse),
    context: {
      definitionId: form.definition.id,
      formId: form.id,
    },
    payload: {
      urn: formResponse.urn,
      id: form.id,
      deletedBy: {
        id: user.id,
        name: user.name,
      },
    },
  };
}

export function formLocked(apiId: AdspId, user: User, form: FormEntity, deleteOn: Date): DomainEvent {
  const formResponse = mapForm(apiId, form);
  return {
    name: FORM_LOCKED,
    timestamp: form.locked,
    tenantId: form.tenantId,
    correlationId: getCorrelationId(formResponse),
    context: {
      definitionId: form.definition.id,
      formId: form.id,
    },
    payload: {
      form: formResponse,
      lockedBy: {
        id: user.id,
        name: user.name,
      },
      deleteOn,
    },
  };
}

export function formUnlocked(apiId: AdspId, user: User, form: FormEntity): DomainEvent {
  const formResponse = mapForm(apiId, form);
  return {
    name: FORM_UNLOCKED,
    timestamp: new Date(),
    tenantId: form.tenantId,
    correlationId: getCorrelationId(formResponse),
    context: {
      definitionId: form.definition.id,
      formId: form.id,
    },
    payload: {
      form: formResponse,
      unlockedBy: {
        id: user.id,
        name: user.name,
      },
    },
  };
}

export function formSetToDraft(apiId: AdspId, user: User, form: FormEntity): DomainEvent {
  const formResponse = mapForm(apiId, form);
  return {
    name: FORM_SET_TO_DRAFT,
    timestamp: new Date(),
    tenantId: form.tenantId,
    correlationId: getCorrelationId(formResponse),
    context: {
      definitionId: form.definition.id,
      formId: form.id,
    },
    payload: {
      form: formResponse,
      toDraftBy: {
        id: user.id,
        name: user.name,
      },
    },
  };
}

export function formSubmitted(
  apiId: AdspId,
  user: User,
  form: FormEntity,
  submission?: FormSubmissionEntity,
  dryRun?: boolean,
): DomainEvent {
  const formResponse = mapForm(apiId, form);
  return {
    name: FORM_SUBMITTED,
    timestamp: form.submitted,
    tenantId: form.tenantId,
    correlationId: getCorrelationId(formResponse),
    context: {
      definitionId: form.definition.id,
      formId: form.id,
    },
    payload: {
      form: formResponse,
      submission: submission
        ? {
            urn: `${formResponse.urn}/submissions/${submission.id}`,
            id: submission.id,
            createdBy: {
              id: submission.createdBy.id,
              name: submission.createdBy.name,
            },
          }
        : null,
      submittedBy: {
        id: user.id,
        name: user.name,
      },
      data: form.definition.includeDataInSubmission === true ? form.data : null,
      dryRun: dryRun,
    },
  };
}

export function customFormSubmitted(
  apiId: AdspId,
  user: User,
  form: FormEntity,
  submission?: FormSubmissionEntity,
  dryRun?: boolean,
): DomainEvent & { namespace: string } {
  if (!form.definition.customSubmissionEvent) {
    throw new Error('Form definition must have customSubmissionEvent configured to create custom submission event.');
  }

  const formResponse = mapForm(apiId, form);
  return {
    namespace: form.definition.customSubmissionEvent.namespace,
    name: form.definition.customSubmissionEvent.name,
    timestamp: form.submitted,
    tenantId: form.tenantId,
    correlationId: getCorrelationId(formResponse),
    context: {
      definitionId: form.definition.id,
      formId: form.id,
    },
    payload: {
      form: formResponse,
      submission: submission
        ? {
            urn: `${formResponse.urn}/submissions/${submission.id}`,
            id: submission.id,
            createdBy: {
              id: submission.createdBy.id,
              name: submission.createdBy.name,
            },
          }
        : null,
      submittedBy: {
        id: user.id,
        name: user.name,
      },
      data: form.data,
      dryRun: dryRun,
    },
  };
}

export function formArchived(apiId: AdspId, user: User, form: FormEntity): DomainEvent {
  const formResponse = mapForm(apiId, form);
  return {
    name: FORM_ARCHIVED,
    timestamp: new Date(),
    tenantId: form.tenantId,
    correlationId: getCorrelationId(formResponse),
    context: {
      definitionId: form.definition.id,
      formId: form.id,
    },
    payload: {
      id: form.id,
      archivedBy: {
        id: user.id,
        name: user.name,
      },
    },
  };
}

export function submissionDispositioned(apiId: AdspId, user: User, submission: FormSubmissionEntity): DomainEvent {
  const form = submission.form;
  const formResponse = form ? mapForm(apiId, form) : null;
  return {
    name: SUBMISSION_DISPOSITIONED,
    timestamp: new Date(),
    tenantId: submission.tenantId,
    correlationId: getCorrelationId(formResponse),
    context: {
      definitionId: submission.definition?.id,
      formId: form.id,
    },
    payload: {
      form: formResponse,
      submission: {
        urn: `${apiId}:/submissions/${submission.id}`,
        id: submission.id,
        disposition: {
          createdBy: {
            id: user.id,
            name: user.name,
          },
          status: submission.disposition.status,
          reason: submission.disposition.reason,
        },
      },
    },
  };
}

export function submissionDeleted(apiId: AdspId, user: User, submission: FormSubmissionEntity): DomainEvent {
  const form = submission.form;
  const formResponse = form ? mapForm(apiId, form) : null;
  return {
    name: SUBMISSION_DELETED,
    timestamp: new Date(),
    tenantId: submission.tenantId,
    correlationId: getCorrelationId(formResponse),
    context: {
      definitionId: submission.definition?.id,
      formId: form?.id,
    },
    payload: {
      urn: `${apiId}:/submissions/${submission.id}`,
      id: submission.id,
      deletedBy: {
        id: user.id,
        name: user.name,
      },
    },
  };
}

export const SubmittedFormPdfUpdatesStream: Stream = {
  id: 'submitted-form-pdf-updates',
  name: 'Submitted form PDF generation updates',
  description: 'Provides update events for submitted form PDF generation.',
  subscriberRoles: [
    `urn:ads:platform:form-service:${FormServiceRoles.Applicant}`,
    `urn:ads:platform:form-service:${FormServiceRoles.IntakeApp}`,
  ],
  publicSubscribe: false,
  events: [
    {
      namespace: 'pdf-service',
      name: 'pdf-generation-queued',
      criteria: {
        context: { templateId: SUBMITTED_FORM },
      },
      map: {
        timestamp: 'timestamp',
        jobId: 'payload.jobId',
        templateId: 'payload.templateId',
      },
    },
    {
      namespace: 'pdf-service',
      name: 'pdf-generated',
      criteria: {
        context: { templateId: SUBMITTED_FORM },
      },
      map: {
        timestamp: 'timestamp',
        jobId: 'payload.jobId',
        templateId: 'payload.templateId',
        file: 'payload.file',
      },
    },
    {
      namespace: 'pdf-service',
      name: 'pdf-generation-failed',
      criteria: {
        context: { templateId: SUBMITTED_FORM },
      },
      map: {
        timestamp: 'timestamp',
        jobId: 'payload.jobId',
        templateId: 'payload.templateId',
      },
    },
  ],
};

export const FormQuestionUpdatesStream: Stream = {
  id: 'form-questions-updates',
  name: 'Form questions topic updates',
  description: 'Provides update events on form questions topics.',
  subscriberRoles: [
    `urn:ads:platform:form-service:${FormServiceRoles.Admin}`,
    `urn:ads:platform:form-service:${FormServiceRoles.Applicant}`,
  ],
  publicSubscribe: false,
  events: [
    {
      namespace: 'comment-service',
      name: 'comment-created',
      criteria: {
        context: { topicTypeId: SUPPORT_COMMENT_TOPIC_TYPE_ID },
      },
      map: {
        timestamp: 'timestamp',
        topic: 'payload.topic',
        commentId: 'payload.comment.id',
      },
    },
    {
      namespace: 'comment-service',
      name: 'comment-updated',
      criteria: {
        context: { topicTypeId: SUPPORT_COMMENT_TOPIC_TYPE_ID },
      },
      map: {
        timestamp: 'timestamp',
        topic: 'payload.topic',
        commentId: 'payload.comment.id',
      },
    },
    {
      namespace: 'comment-service',
      name: 'comment-deleted',
      criteria: {
        context: { topicTypeId: SUPPORT_COMMENT_TOPIC_TYPE_ID },
      },
      map: {
        timestamp: 'timestamp',
        topic: 'payload.topic',
        commentId: 'payload.comment.id',
      },
    },
  ],
};

// Notification events for form messages. The payload carries only what the templates need; the
// message itself is included on the forwarded event alone, since that address is triaging the
// question rather than reading it in the app.
const messageFormSchema = {
  type: 'object',
  properties: {
    id: { type: 'string' },
    urn: { type: 'string' },
    definition: {
      type: 'object',
      properties: {
        id: { type: 'string' },
        name: { type: 'string', examples: ['Business licence application'] },
      },
    },
    // Links back to the response the message is about: the form app for the applicant, and the
    // form admin app for reviewers. Either can be absent, and the templates guard for that.
    formDraftUrl: { type: 'string' },
    formAdminUrl: { type: 'string' },
  },
};

export const FormMessageToApplicantDefinition: DomainEventDefinition = {
  name: FORM_MESSAGE_TO_APPLICANT,
  description: 'Signalled when a reviewer sends a message to the applicant of a form.',
  payloadSchema: {
    type: 'object',
    properties: {
      form: messageFormSchema,
      recipientEmail: { type: 'string' },
    },
  },
};

export const FormMessageToReviewerDefinition: DomainEventDefinition = {
  name: FORM_MESSAGE_TO_REVIEWER,
  description: 'Signalled when an applicant sends a message and a reviewer is part of the conversation.',
  payloadSchema: {
    type: 'object',
    properties: {
      form: messageFormSchema,
    },
  },
};

export const FormMessageForwardedDefinition: DomainEventDefinition = {
  name: FORM_MESSAGE_FORWARDED,
  description:
    'Signalled when an applicant sends a message, no reviewer is part of the conversation, and the ' +
    'form definition configures an address to forward questions to.',
  payloadSchema: {
    type: 'object',
    properties: {
      form: messageFormSchema,
      recipientEmail: { type: 'string' },
      message: { type: 'string' },
    },
  },
};

function mapMessageForm(apiId: AdspId, form: FormEntity, formAdminUrl?: string) {
  return {
    id: form.id,
    urn: `${apiId}:/forms/${form.id}`,
    definition: {
      id: form.definition?.id,
      name: form.definition?.name,
    },
    formDraftUrl: form.formDraftUrl,
    formAdminUrl,
  };
}

function messageCorrelationId(apiId: AdspId, form: FormEntity) {
  return `${apiId}:/forms/${form.id}`;
}

function messageContext(form: FormEntity) {
  return { definitionId: form.definition?.id, formId: form.id };
}

export function formMessageToApplicant(
  apiId: AdspId,
  form: FormEntity,
  recipientEmail: string,
  timestamp: Date,
): DomainEvent {
  return {
    name: FORM_MESSAGE_TO_APPLICANT,
    timestamp,
    tenantId: form.tenantId,
    correlationId: messageCorrelationId(apiId, form),
    context: messageContext(form),
    payload: { form: mapMessageForm(apiId, form), recipientEmail },
  };
}

export function formMessageToReviewer(
  apiId: AdspId,
  form: FormEntity,
  timestamp: Date,
  formAdminUrl?: string,
): DomainEvent {
  return {
    name: FORM_MESSAGE_TO_REVIEWER,
    timestamp,
    tenantId: form.tenantId,
    correlationId: messageCorrelationId(apiId, form),
    context: messageContext(form),
    payload: { form: mapMessageForm(apiId, form, formAdminUrl) },
  };
}

export function formMessageForwarded(
  apiId: AdspId,
  form: FormEntity,
  recipientEmail: string,
  message: string,
  timestamp: Date,
  formAdminUrl?: string,
): DomainEvent {
  return {
    name: FORM_MESSAGE_FORWARDED,
    timestamp,
    tenantId: form.tenantId,
    correlationId: messageCorrelationId(apiId, form),
    context: messageContext(form),
    payload: { form: mapMessageForm(apiId, form, formAdminUrl), recipientEmail, message },
  };
}

export const SharePointPushFailedDefinition: DomainEventDefinition = {
  name: SHAREPOINT_PUSH_FAILED,
  description:
    'Signalled once when a submitted form or its submission PDF could not be pushed to its SharePoint destination, ' +
    'after the retries ran out or the failure could not be fixed by retrying. It carries identifiers and the error ' +
    'code only.',
  payloadSchema: {
    type: 'object',
    properties: {
      formId: { type: 'string' },
      submissionId: { type: ['string', 'null'] },
      destinationId: { type: 'string', description: 'The SharePoint destination of the form definition.' },
      part: {
        type: 'string',
        enum: ['submission', 'submission-pdf'],
        description:
          'What did not arrive: the submission row and its files, or the submission PDF, which is pushed separately ' +
          'once it is generated.',
      },
      errorCode: {
        type: 'string',
        description:
          'Why the push failed, for example entra:AADSTS7000222 or graph:accessDenied, or pdf-generation-failed ' +
          'when the submission PDF could not be generated.',
        examples: ['entra:AADSTS7000222'],
      },
      attempts: {
        type: 'number',
        description:
          'The number of times the push was attempted. Left out when the submission PDF could not be generated, ' +
          'since nothing was pushed.',
      },
    },
  },
};

export function sharePointPushFailed(
  apiId: AdspId,
  push: FailedSharePointPush,
  part: SharePointPushPart,
  destinationId: string,
  errorCode: string,
  timestamp: Date,
): DomainEvent {
  return {
    name: SHAREPOINT_PUSH_FAILED,
    timestamp,
    tenantId: push.tenantId,
    correlationId: `${apiId}:/forms/${push.formId}`,
    context: { formId: push.formId, destinationId },
    payload: {
      formId: push.formId,
      submissionId: push.submissionId ?? null,
      destinationId,
      part,
      errorCode,
      attempts: push.attempts,
    },
  };
}

export const SharePointPushRetriedDefinition: DomainEventDefinition = {
  name: SHAREPOINT_PUSH_RETRIED,
  description:
    'Signalled after each retry of a push of a submitted form or its submission PDF to its SharePoint destination, ' +
    'with the attempt and its outcome. It carries identifiers and the error code only.',
  payloadSchema: {
    type: 'object',
    properties: {
      formId: { type: 'string' },
      submissionId: { type: ['string', 'null'] },
      destinationId: {
        type: ['string', 'null'],
        description: 'The SharePoint destination. Null for a dropped push stored before its destination was kept.',
      },
      part: { type: 'string', enum: ['submission', 'submission-pdf'] },
      attempt: { type: 'number', description: 'The attempt number; the first push is attempt 1.' },
      outcome: {
        type: 'string',
        enum: ['succeeded', 'failed', 'gave-up', 'dropped'],
        description:
          'failed: another attempt is scheduled. gave-up: no more attempts, and sharepoint-push-failed is sent. ' +
          'dropped: the form, submission or destination no longer exists, so nothing was attempted.',
      },
      errorCode: { type: 'string', description: 'Why the attempt failed, when it failed or gave up.' },
      nextAttemptAt: { type: 'string', format: 'date-time', description: 'When it failed, the next attempt.' },
      reason: {
        type: 'string',
        enum: ['form-deleted', 'submission-deleted', 'destination-removed'],
        description: 'When it was dropped, why.',
      },
    },
  },
};

export function sharePointPushRetried(
  apiId: AdspId,
  push: SharePointPush,
  destinationId: string | undefined,
  result: SharePointRetryOutcome,
  timestamp: Date,
): DomainEvent {
  return {
    name: SHAREPOINT_PUSH_RETRIED,
    timestamp,
    tenantId: push.tenantId,
    correlationId: `${apiId}:/forms/${push.formId}`,
    context: { formId: push.formId, ...(destinationId ? { destinationId } : {}) },
    payload: { formId: push.formId, ...toSharePointRetryDetails(push, destinationId, result) },
  };
}
