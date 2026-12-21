// clean-code-ignore: RULE-19 — repository interface declaration; the mongo implementation is
// covered by ../../mongo/form.spec.ts.
import { AdspId } from '@abgov/adsp-service-sdk';
import { Results } from '@core-services/core-common';
import { FormEntity } from '../model';
import { FormCriteria, OutstandingDraftCount, ResultsSort } from '../types';

export interface FormRepository {
  get(tenantId: AdspId, id: string): Promise<FormEntity>;
  find(top: number, after: string, criteria: FormCriteria, sort?: ResultsSort): Promise<Results<FormEntity>>;
  save(entity: FormEntity): Promise<FormEntity>;
  delete(entity: FormEntity): Promise<boolean>;
}

export interface OutstandingDraftRepository {
  /**
   * Counts draft and locked forms, excluding dry runs, by tenant, anonymous applicant and state. Drafts last
   * accessed before inactiveBefore are counted as inactive_90d.
   */
  countOutstandingDrafts(inactiveBefore: Date): Promise<OutstandingDraftCount[]>;
}

export interface SubmissionCountRepository {
  countSubmittedByDefinition(tenantId: AdspId, definitionIds: string[]): Promise<Record<string, number>>;
}
