import { JsonSchema, UISchemaElement } from '@jsonforms/core';

export const CONFIGURATION_SERVICE_ID = 'urn:ads:platform:configuration-service';
export const PUSH_SERVICE_ID = 'urn:ads:platform:push-service';
export const FORM_SERVICE_ID = 'urn:ads:platform:form-service';
export const EXPORT_SERVICE_ID = 'urn:ads:platform:export-service';
export const CALENDAR_SERVICE_ID = 'urn:ads:platform:calendar-service';
export const DIRECTORY_SERVICE_ID = 'urn:ads:platform:directory-service';
export const CACHE_SERVICE_ID = 'urn:ads:platform:cache-service';

export interface PagedResults<T> {
  results: T[];
  page: {
    after: string;
    next: string;
    total?: number;
  };
}

export interface CalendarEvent {
  urn: string;
  id: number;
  start: string;
  end?: string;
  name: string;
  description: string;
  recordId: string;
}

interface DispositionState {
  id: string;
  name: string;
  description: string;
}

export interface Intake {
  urn: string;
  start: string;
  end?: string;
  isAllDay: boolean;
  isUpcoming: boolean;
}

export interface ReviewColumn {
  path: string;
}

export interface ReviewConfiguration {
  columns: ReviewColumn[];
}

export interface FormDefinition {
  urn: string;
  id: string;
  revision: number;
  created?: string; // clean-code-ignore: RULE-19
  name: string;
  description: string;
  dataSchema: JsonSchema;
  uiSchema: UISchemaElement;
  applicantRoles: string[];
  clerkRoles: string[];
  assessorRoles: string[];
  dispositionStates: DispositionState[];
  submissionRecords: boolean;
  anonymousApply: boolean;
  oneFormPerApplicant: boolean;
  generatesPdf: boolean;
  scheduledIntakes: boolean;
  supportTopic: boolean;
  intake?: Intake;
  reviewConfiguration?: ReviewConfiguration;
  registration?: RegistrationConfiguration;
}

// Settings of a form that accepts access requests; the questions are shown read-only with each request's answers.
export interface RegistrationConfiguration {
  enabled: boolean;
  dataSchema?: JsonSchema;
  uiSchema?: UISchemaElement;
}

export type AccessRequestStatus = 'pending' | 'approved' | 'denied';

export interface AccessRequest {
  id: string;
  formDefinitionId: string;
  status: AccessRequestStatus;
  firstName: string;
  lastName: string;
  email: string;
  data: Record<string, unknown>;
  submittedAt: string;
  reviewedAt: string | null;
  reviewedBy: { id: string; name: string } | null;
  reviewComment: string | null;
}

export enum FormStatus {
  draft = 'Draft',
  submitted = 'Submitted',
  archived = 'Archived',
}

export interface Form {
  urn: string;
  id: string;
  formId: string;
  status: FormStatus;
  created: string;
  createdBy: { id: string; name: string };
  submitted: string;
  lastAccessed: string;
  applicant: { addressAs: string };
  data?: Record<string, unknown>;
  files?: Record<string, string>;
  submission?: FormSubmission;
  dryRun?: boolean;
}

export interface FormDisposition {
  id: string;
  status: string;
  reason: string;
  date: string;
}

// clean-code-ignore: RULE-19 — type declarations only.
export interface FormSubmissionNote {
  id: string;
  content: string;
  created: string;
  createdBy: {
    id: string;
    name: string;
  };
}

export interface FormSubmission {
  urn: string;
  id: string;
  formId: string;
  formDefinitionId: string;
  formData: Record<string, string>;
  formFiles: Record<string, string>;
  created: string;
  createdBy: {
    id: string;
    name: string;
  };
  disposition: FormDisposition;
  notes?: FormSubmissionNote[];
  updated: string;
  updatedBy: {
    id: string;
    name: string;
  };
  hash: string;
}

export interface SerializedAxiosError {
  status: number;
  message: string;
}

export type FeedbackMessageLevel = 'info' | 'success' | 'warn' | 'error';
export interface FeedbackMessage {
  id: string;
  level: FeedbackMessageLevel;
  message: string;
  in?: string;
}
