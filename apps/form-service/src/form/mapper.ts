import { AdspId } from '@abgov/adsp-service-sdk';
import { FormRegistrationEntity, FormSubmissionEntity } from './model';
import { FormDefinition, Intake } from './types';
import { FormEntityWithJobId } from './router';

// clean-code-ignore: RULE-19
export function mapFormDefinition(entity: FormDefinition, revision: number, intake?: Intake, created?: Date) {
  return {
    id: entity.id,
    revision,
    name: entity.name,
    description: entity.description,
    anonymousApply: entity.anonymousApply,
    oneFormPerApplicant: entity.oneFormPerApplicant,
    applicantRoles: entity.applicantRoles,
    assessorRoles: entity.assessorRoles,
    clerkRoles: entity.clerkRoles,
    formDraftUrlTemplate: entity.formDraftUrlTemplate,
    dataSchema: entity.dataSchema,
    uiSchema: entity.uiSchema,
    dispositionStates: entity.dispositionStates,
    generatesPdf: !!entity.submissionPdfTemplate && !entity.anonymousApply,
    submissionRecords: entity.submissionRecords,
    scheduledIntakes: entity.scheduledIntakes,
    supportTopic: entity.supportTopic,
    registeredId: entity.registeredId,
    // Only the columns are of interest to clients; the questions email is internal routing
    // configuration and is deliberately not exposed to form applicants.
    reviewConfiguration: { columns: entity.reviewConfiguration?.columns || [] },
    // Access group, approver group and notification email are internal configuration and are not exposed here;
    // mapAdminFormDefinition adds the access group for form-admin callers.
    registration: entity.registration
      ? {
          enabled: entity.registration.enabled,
          dataSchema: entity.registration.dataSchema,
          uiSchema: entity.registration.uiSchema,
        }
      : { enabled: false },
    created,
    intake: intake ? intake : null,
  };
}

// Only for responses to form-admin callers.
export function mapAdminFormDefinition(entity: FormDefinition, revision: number, intake?: Intake, created?: Date) {
  const mapped = {
    ...mapFormDefinition(entity, revision, intake, created),
    securityClassification: entity.securityClassification,
  };
  const accessGroup = entity.registration?.accessGroup;
  return accessGroup ? { ...mapped, registration: { ...mapped.registration, accessGroup } } : mapped;
}

export function mapRegistration(entity: FormRegistrationEntity) {
  return {
    id: entity.id,
    formDefinitionId: entity.formDefinitionId,
    status: entity.status,
    firstName: entity.firstName,
    lastName: entity.lastName,
    email: entity.email,
    data: entity.data,
    submittedAt: entity.submittedAt,
    reviewedAt: entity.reviewedAt ?? null,
    reviewedBy: entity.reviewedBy ?? null,
    reviewComment: entity.reviewComment ?? null,
  };
}

export function mapForm(apiId: AdspId, entity: FormEntityWithJobId, includeData = false) {
  return {
    urn: `${apiId}:/forms/${entity.id}`,
    id: entity.id,
    jobId: entity?.jobId,
    securityClassification: entity?.securityClassification,
    definition: entity.definition
      ? {
          id: entity.definition.id,
          name: entity.definition.name,
          description: entity.definition.description,
        }
      : null,
    formDraftUrl: entity.formDraftUrl,
    status: entity.status,
    created: entity.created,
    createdBy: entity.createdBy,
    locked: entity.locked,
    submitted: entity.submitted,
    lastAccessed: entity.lastAccessed,
    applicant: entity.applicant
      ? {
          addressAs: entity.applicant.addressAs,
        }
      : null,
    data: includeData ? entity.data : undefined,
    files: includeData ? entity.files : undefined,
    _links: {
      self: { href: `${apiId}:/forms/${entity.id}` },
      data: { href: `${apiId}:/forms/${entity.id}/data` },
      submissions: entity.definition?.submissionRecords && { href: `${apiId}:/forms/${entity.id}/submissions` },
      collection: { href: `${apiId}:/forms` },
    },
    dryRun: entity.dryRun,
  };
}

export function mapFormWithFormSubmission(
  apiId: AdspId,
  entity: FormEntityWithJobId,
  submissionEntity: FormSubmissionEntity,
  includeData = false,
) {
  const result = mapForm(apiId, entity, includeData);
  return {
    ...result,
    submission: {
      id: submissionEntity.id,
      urn: submissionEntity.formSubmissionUrn,
      disposition: submissionEntity.disposition
        ? { status: submissionEntity.disposition.status, date: submissionEntity.disposition.date }
        : null,
    },
  };
}

export function mapFormSubmission(apiId: AdspId, entity: FormSubmissionEntity) {
  return {
    urn: `${apiId}:/submissions/${entity.id}`,
    id: entity.id,
    formId: entity.formId,
    formDefinitionId: entity.formDefinitionId,
    formDefinitionRevision: entity.formDefinitionRevision,
    formData: entity.formData,
    formFiles: Object.entries(entity.formFiles || {}).reduce((f, [k, v]) => ({ ...f, [k]: v?.toString() }), {}),
    created: entity.created,
    createdBy: { id: entity.createdBy.id, name: entity.createdBy.name },
    securityClassification: entity.securityClassification,
    disposition: entity.disposition
      ? {
          id: entity.disposition.id,
          date: entity.disposition.date,
          status: entity.disposition.status,
          reason: entity.disposition.reason,
        }
      : null,
    notes: (entity.notes || []).map((note) => ({
      id: note.id,
      content: note.content,
      created: note.created,
      createdBy: { id: note.createdBy.id, name: note.createdBy.name },
    })),
    updated: entity.updated,
    updatedBy: { id: entity.updatedBy.id, name: entity.updatedBy.name },
    hash: entity.hash,
    _links: {
      self: { href: `${apiId}:/submissions/${entity.id}` },
      alternate: { href: `${apiId}:/forms/${entity.formId}/submissions/${entity.id}` },
      form: { href: `${apiId}:/forms/${entity.formId}` },
      collection: { href: `${apiId}:/submissions` },
    },
  };
}
