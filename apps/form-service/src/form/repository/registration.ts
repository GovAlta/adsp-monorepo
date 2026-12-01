// clean-code-ignore: RULE-19 — repository interface declaration; the mongo implementation is
// covered by ../../mongo/registration.spec.ts.
import { AdspId } from '@abgov/adsp-service-sdk';
import { Results } from '@core-services/core-common';
import { FormRegistrationEntity } from '../model';
import { FormRegistrationCriteria } from '../types';

export interface FormRegistrationRepository {
  get(tenantId: AdspId, definitionId: string, id: string): Promise<FormRegistrationEntity>;
  getLatestByEmail(tenantId: AdspId, definitionId: string, email: string): Promise<FormRegistrationEntity>;
  find(top: number, after: string, criteria: FormRegistrationCriteria): Promise<Results<FormRegistrationEntity>>;
  create(entity: FormRegistrationEntity): Promise<FormRegistrationEntity>;
  // Reserves a pending registration for one review while its approval changes Keycloak, so another review can't be
  // applied until the lock is released or expires. Resolves the lock ID, or null if the registration isn't pending or
  // another review holds it.
  lockForReview(entity: FormRegistrationEntity, until: Date): Promise<string>;
  releaseReviewLock(entity: FormRegistrationEntity, lockId: string): Promise<void>;
  // Applies the review only if the stored registration is still pending and not locked by another review (an expired
  // lock doesn't count); resolves null otherwise.
  updateIfPending(entity: FormRegistrationEntity, lockId?: string): Promise<FormRegistrationEntity>;
  deleteAll(tenantId: AdspId, definitionId: string): Promise<number>;
}
