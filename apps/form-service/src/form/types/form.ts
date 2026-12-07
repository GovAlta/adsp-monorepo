import { AdspId } from '@abgov/adsp-service-sdk';
import { Subscriber } from '../../notification';
import { FormDefinition } from './definition';

export enum FormStatus {
  Draft = 'draft',
  Locked = 'locked',
  Submitted = 'submitted',
  Archived = 'archived',
}

export type SecurityClassificationType = 'protected a' | 'protected b' | 'protected c' | 'public';

export interface Form {
  definition?: FormDefinition;
  id: string;
  formDraftUrl: string;
  applicant?: Subscriber;
  anonymousApplicant: boolean;
  created: Date;
  createdBy: { id: string; name: string };
  locked: Date;
  submitted: Date;
  lastAccessed: Date;
  status: FormStatus;
  data: Record<string, unknown>;
  files: Record<string, AdspId>;
  securityClassification?: SecurityClassificationType;
  dryRun: boolean;
  registeredId?: string;
}

export type OutstandingDraftState = 'active' | 'inactive_90d' | 'locked';

// Draft and locked forms have not been submitted; they are counted as outstanding and deleted drafts.
export const OUTSTANDING_DRAFT_STATUSES = [FormStatus.Draft, FormStatus.Locked];

export interface OutstandingDraftCount {
  tenantId: string;
  anonymousApplicant: boolean;
  state: OutstandingDraftState;
  count: number;
}

export interface FormCriteria {
  tenantIdEquals?: AdspId;
  definitionIdEquals?: string;
  statusEquals?: FormStatus;
  lastAccessedBefore?: Date;
  lockedBefore?: Date;
  createdByIdEquals?: string;
  hashEquals?: string;
  anonymousApplicantEquals?: boolean;
  createDateAfter?: Date; // clean-code-ignore: RULE-19
  createDateBefore?: Date;
  dataCriteria?: Record<string, unknown>;
}
