import { AjvValidationService } from '@core-services/core-common';
import { adspId, User } from '@abgov/adsp-service-sdk';
import { Logger } from 'winston';
import {
  FormCreatedDefinition,
  FormDeletedDefinition,
  FormStatusLockedDefinition,
  FormStatusUnlockedDefinition,
  FormStatusArchivedDefinition,
  FormStatusSetToDraftDefinition,
  FormStatusSubmittedDefinition,
  SubmissionDispositionedDefinition,
  formSchema,
  SubmissionDeletedDefinition,
  SharePointPushFailedDefinition,
  sharePointPushFailed,
  SHAREPOINT_PUSH_FAILED,
  SharePointPushRetriedDefinition,
  sharePointPushRetried,
  SHAREPOINT_PUSH_RETRIED,
  RegistrationReviewedDefinition,
  registrationReviewed,
  RegistrationSubmittedDefinition,
  registrationSubmitted,
} from './events';
import { FormRegistrationEntity } from './model';
import { RegistrationStatus } from './types';

describe('events', () => {
  const logger = {
    debug: jest.fn(),
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
  };

  it('form-created is valid json schema', () => {
    const service = new AjvValidationService(logger as unknown as Logger);
    service.setSchema('payload', { $ref: 'http://json-schema.org/draft-07/schema#' });
    service.validate('test', 'payload', FormCreatedDefinition.payloadSchema);
  });

  it('form-deleted is valid json schema', () => {
    const service = new AjvValidationService(logger as unknown as Logger);
    service.setSchema('payload', { $ref: 'http://json-schema.org/draft-07/schema#' });
    service.validate('test', 'payload', FormDeletedDefinition.payloadSchema);
  });

  it('form-locked is valid json schema', () => {
    const service = new AjvValidationService(logger as unknown as Logger);
    service.setSchema('payload', { $ref: 'http://json-schema.org/draft-07/schema#' });
    service.validate('test', 'payload', FormStatusLockedDefinition.payloadSchema);
  });

  it('form-unlocked is valid json schema', () => {
    const service = new AjvValidationService(logger as unknown as Logger);
    service.setSchema('payload', { $ref: 'http://json-schema.org/draft-07/schema#' });
    service.validate('test', 'payload', FormStatusUnlockedDefinition.payloadSchema);
  });

  it('form-archived is valid json schema', () => {
    const service = new AjvValidationService(logger as unknown as Logger);
    service.setSchema('payload', { $ref: 'http://json-schema.org/draft-07/schema#' });
    service.validate('test', 'payload', FormStatusArchivedDefinition.payloadSchema);
  });

  it('form-to-draft is valid json schema', () => {
    const service = new AjvValidationService(logger as unknown as Logger);
    service.setSchema('payload', { $ref: 'http://json-schema.org/draft-07/schema#' });
    service.validate('test', 'payload', FormStatusSetToDraftDefinition.payloadSchema);
  });

  it('form-submitted is valid json schema', () => {
    const service = new AjvValidationService(logger as unknown as Logger);
    service.setSchema('payload', { $ref: 'http://json-schema.org/draft-07/schema#' });
    service.validate('test', 'payload', FormStatusSubmittedDefinition.payloadSchema);
  });

  it('submission-dispositioned is valid json schema', () => {
    const service = new AjvValidationService(logger as unknown as Logger);
    service.setSchema('payload', { $ref: 'http://json-schema.org/draft-07/schema#' });
    service.validate('test', 'payload', SubmissionDispositionedDefinition.payloadSchema);
  });

  it('submission-deleted is valid json schema', () => {
    const service = new AjvValidationService(logger as unknown as Logger);
    service.setSchema('payload', { $ref: 'http://json-schema.org/draft-07/schema#' });
    service.validate('test', 'payload', SubmissionDeletedDefinition.payloadSchema);
  });

  it('form definition schema is valid json schema', () => {
    const service = new AjvValidationService(logger as unknown as Logger);
    service.setSchema('payload', { $ref: 'http://json-schema.org/draft-07/schema#' });
    service.validate('test', 'payload', formSchema);
  });

  it('sharepoint-push-failed is valid json schema', () => {
    const service = new AjvValidationService(logger as unknown as Logger);
    service.setSchema('payload', { $ref: 'http://json-schema.org/draft-07/schema#' });
    service.validate('test', 'payload', SharePointPushFailedDefinition.payloadSchema);
  });

  it('sharepoint-push-failed carries identifiers and the error code only', () => {
    const tenantId = adspId`urn:ads:platform:tenant-service:v2:/tenants/test`;
    const timestamp = new Date('2026-11-19T12:00:00Z');

    const event = sharePointPushFailed(
      adspId`urn:ads:platform:form-service:v1`,
      { tenantId, formId: 'form-1', submissionId: 'submission-1', attempts: 5 },
      'submission-pdf',
      'hr-intake',
      'entra:AADSTS7000222',
      timestamp,
    );

    expect(event).toEqual({
      name: SHAREPOINT_PUSH_FAILED,
      timestamp,
      tenantId,
      correlationId: 'urn:ads:platform:form-service:v1:/forms/form-1',
      context: { formId: 'form-1', destinationId: 'hr-intake' },
      payload: {
        formId: 'form-1',
        submissionId: 'submission-1',
        destinationId: 'hr-intake',
        part: 'submission-pdf',
        errorCode: 'entra:AADSTS7000222',
        attempts: 5,
      },
    });
  });

  it('sharepoint-push-retried is valid json schema', () => {
    const service = new AjvValidationService(logger as unknown as Logger);
    service.setSchema('payload', { $ref: 'http://json-schema.org/draft-07/schema#' });
    service.validate('test', 'payload', SharePointPushRetriedDefinition.payloadSchema);
  });

  it('sharepoint-push-retried carries the attempt, its outcome and identifiers only', () => {
    const tenantId = adspId`urn:ads:platform:tenant-service:v2:/tenants/test`;
    const timestamp = new Date('2026-11-19T12:00:00Z');
    const nextAttemptAt = new Date('2026-11-19T12:05:00Z');

    const event = sharePointPushRetried(
      adspId`urn:ads:platform:form-service:v1`,
      { id: 'push-1', tenantId, formId: 'form-1', submissionId: 'submission-1', attempts: 2, nextAttemptAt: timestamp },
      'hr-intake',
      { outcome: 'failed', errorCode: 'graph:serviceNotAvailable', nextAttemptAt },
      timestamp,
    );

    expect(event).toEqual({
      name: SHAREPOINT_PUSH_RETRIED,
      timestamp,
      tenantId,
      correlationId: 'urn:ads:platform:form-service:v1:/forms/form-1',
      context: { formId: 'form-1', destinationId: 'hr-intake' },
      payload: {
        formId: 'form-1',
        submissionId: 'submission-1',
        destinationId: 'hr-intake',
        part: 'submission',
        attempt: 2,
        outcome: 'failed',
        errorCode: 'graph:serviceNotAvailable',
        nextAttemptAt,
      },
    });
  });

  it('registration-reviewed is valid json schema', () => {
    const service = new AjvValidationService(logger as unknown as Logger);
    service.setSchema('payload', { $ref: 'http://json-schema.org/draft-07/schema#' });
    service.validate('test', 'payload', RegistrationReviewedDefinition.payloadSchema);
  });

  describe('registrationReviewed', () => {
    const tenantId = adspId`urn:ads:platform:tenant-service:v2:/tenants/test`;
    const definition = { id: 'medical-intake', name: 'Medical intake' };
    const createReviewed = (status: RegistrationStatus) =>
      FormRegistrationEntity.create(tenantId, definition.id, { id: 'applicant-1' } as User, {
        firstName: 'Test',
        lastName: 'User',
        email: 'test.user@gov.ab.ca',
        data: { licence: '123' },
      }).review({ id: 'reviewer-1', name: 'Reviewer' } as User, status, 'Licence checked.');

    it.each([
      [RegistrationStatus.Approved, true],
      [RegistrationStatus.Denied, false],
    ])('flags whether a %s request was approved, with the form name', (status, approved) => {
      const event = registrationReviewed(createReviewed(status), definition);

      expect(event.correlationId).toBe((event.payload.registration as { id: string }).id);
      expect(event.payload).toMatchObject({ definition, approved, registration: { status } });
    });

    it('leaves out the applicant details and answers', () => {
      const payload = JSON.stringify(registrationReviewed(createReviewed(RegistrationStatus.Denied), definition));

      expect(payload).not.toContain('test.user@gov.ab.ca');
      expect(payload).not.toContain('123');
      expect(payload).not.toContain('applicant-1');
    });

    it.each([
      [RegistrationStatus.Denied, true],
      [RegistrationStatus.Approved, false],
    ])('includes the review comment of a %s request: %s', (status, included) => {
      const { payload } = registrationReviewed(createReviewed(status), definition);

      if (included) {
        expect(payload.reviewComment).toBe('Licence checked.');
      } else {
        expect(payload).not.toHaveProperty('reviewComment');
      }
    });
  });

  describe('registrationSubmitted', () => {
    const tenantId = adspId`urn:ads:platform:tenant-service:v2:/tenants/test`;
    const definition = { id: 'medical-intake', name: 'Medical intake' };
    const registration = FormRegistrationEntity.create(tenantId, definition.id, { id: 'applicant-1' } as User, {
      firstName: 'Test',
      lastName: 'User',
      email: 'test.user@gov.ab.ca',
      data: { licence: '123' },
    });

    it('is valid json schema', () => {
      const service = new AjvValidationService(logger as unknown as Logger);
      service.setSchema('payload', { $ref: 'http://json-schema.org/draft-07/schema#' });
      service.validate('test', 'payload', RegistrationSubmittedDefinition.payloadSchema);
    });

    it("carries the form's notification email and the link for reviewers, but not the applicant", () => {
      const event = registrationSubmitted(registration, definition, {
        notificationEmail: 'reviewers@gov.ab.ca',
        formAdminUrl: 'https://form-admin/realm/definitions/medical-intake/access-requests',
      });

      expect(event.payload).toMatchObject({
        notificationEmail: 'reviewers@gov.ab.ca',
        formAdminUrl: 'https://form-admin/realm/definitions/medical-intake/access-requests',
      });
      expect(JSON.stringify(event.payload)).not.toContain('test.user@gov.ab.ca');
    });

    it('leaves the address out when the form has no notification email', () => {
      expect(registrationSubmitted(registration, definition).payload).not.toHaveProperty('notificationEmail');
    });
  });
});
