import { adspId, User } from '@abgov/adsp-service-sdk';
import { RegistrationStatus } from '../types';
import { FormRegistrationEntity, normalizeEmail } from './registration';

describe('FormRegistrationEntity', () => {
  const tenantId = adspId`urn:ads:platform:tenant-service:v2:/tenants/test`;
  const reviewer = { id: 'reviewer-1', name: 'Reviewer' } as User;
  const applicant = { id: 'applicant-1', name: 'Test User' } as User;

  const createRegistration = () =>
    FormRegistrationEntity.create(tenantId, 'medical-intake', applicant, {
      firstName: ' Test ',
      lastName: ' User ',
      email: ' Test.User@Gov.AB.ca ',
      data: { profession: 'nurse' },
    });

  describe('normalizeEmail', () => {
    it('trims and lower-cases the address', () => {
      expect(normalizeEmail('  A.B@Example.COM ')).toBe('a.b@example.com');
    });
  });

  describe('create', () => {
    it('creates a pending registration with a generated id and submission time', () => {
      const entity = createRegistration();

      expect(entity.id).toMatch(/^[0-9a-f-]{36}$/);
      expect(entity.tenantId).toBe(tenantId);
      expect(entity.formDefinitionId).toBe('medical-intake');
      expect(entity.status).toBe(RegistrationStatus.Pending);
      expect(entity.submittedAt).toBeInstanceOf(Date);
      expect(entity.reviewedAt).toBeUndefined();
      expect(entity.reviewedBy).toBeUndefined();
    });

    it("records the applicant's user ID", () => {
      expect(createRegistration().userId).toBe('applicant-1');
    });

    it('normalizes the names and email', () => {
      const entity = createRegistration();

      expect(entity.firstName).toBe('Test');
      expect(entity.lastName).toBe('User');
      expect(entity.email).toBe('test.user@gov.ab.ca');
    });

    it('defaults the additional data to an empty object', () => {
      const entity = FormRegistrationEntity.create(tenantId, 'medical-intake', applicant, {
        firstName: 'Test',
        lastName: 'User',
        email: 'test.user@gov.ab.ca',
      });

      expect(entity.data).toEqual({});
    });
  });

  describe('review', () => {
    it('records the status, reviewer and review time', () => {
      const entity = createRegistration().review(reviewer, RegistrationStatus.Approved);

      expect(entity.status).toBe(RegistrationStatus.Approved);
      expect(entity.reviewedBy).toEqual({ id: 'reviewer-1', name: 'Reviewer' });
      expect(entity.reviewedAt).toBeInstanceOf(Date);
      expect(entity.reviewComment).toBeUndefined();
    });

    it('records a trimmed review comment', () => {
      const entity = createRegistration().review(reviewer, RegistrationStatus.Denied, '  Licence not found.  ');

      expect(entity.reviewComment).toBe('Licence not found.');
    });

    it('does not record a blank review comment', () => {
      expect(createRegistration().review(reviewer, RegistrationStatus.Denied, '   ').reviewComment).toBeUndefined();
    });

    it.each([
      [RegistrationStatus.Denied, 'Licence not found.'],
      [RegistrationStatus.Approved, undefined],
    ])('shares the review comment of a %s request with the applicant: %s', (status, expected) => {
      const entity = createRegistration().review(reviewer, status, 'Licence not found.');

      expect(entity.applicantComment).toBe(expected);
    });

    // Rejections stored before reviewers were told the applicant sees the comment don't have the flag.
    it('keeps the comment of an earlier rejection private', () => {
      const { reviewCommentShared: _shared, ...earlier } = createRegistration().review(
        reviewer,
        RegistrationStatus.Denied,
        'Licence not found.',
      );

      expect(new FormRegistrationEntity(earlier).applicantComment).toBeUndefined();
    });

    it.each([RegistrationStatus.Approved, RegistrationStatus.Denied])(
      'throws a conflict when the registration is already %s',
      (status) => {
        const entity = createRegistration().review(reviewer, status);

        expect(() => entity.review(reviewer, RegistrationStatus.Approved)).toThrow(
          expect.objectContaining({ extra: expect.objectContaining({ statusCode: 409 }) }),
        );
      },
    );
  });
});
