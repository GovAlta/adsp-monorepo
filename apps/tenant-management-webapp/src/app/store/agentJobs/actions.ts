import { ErrorNotification } from '@store/notifications/actions';
import { Notification } from '@store/notifications/models';
import type { AppDispatch, RootState } from '../index';
import { agentQueueApi, JobUpdatedAction } from './api';
import {
  AgentJobDetail,
  AgentJobView,
  JobCriteria,
  JobOperation,
  JobPage,
  JobSummary,
  QueueOperation,
  QueueOverview,
  QueueSettings,
  ThreadMessage,
} from './model';

export const LOAD_JOB_SUMMARY_SUCCESS_ACTION = 'agentJobs/LOAD_JOB_SUMMARY_SUCCESS';
export const LOAD_JOB_SUMMARY_FAILED_ACTION = 'agentJobs/LOAD_JOB_SUMMARY_FAILED';
export const UPDATE_EMAIL_ON_FINISH_SUCCESS_ACTION = 'agentJobs/UPDATE_EMAIL_ON_FINISH_SUCCESS';

export const LOAD_JOBS_ACTION = 'agentJobs/LOAD_JOBS';
export const LOAD_JOBS_SUCCESS_ACTION = 'agentJobs/LOAD_JOBS_SUCCESS';
export const LOAD_JOBS_FAILED_ACTION = 'agentJobs/LOAD_JOBS_FAILED';

export const LOAD_JOB_ACTION = 'agentJobs/LOAD_JOB';
export const LOAD_JOB_SUCCESS_ACTION = 'agentJobs/LOAD_JOB_SUCCESS';
export const LOAD_JOB_MESSAGES_SUCCESS_ACTION = 'agentJobs/LOAD_JOB_MESSAGES_SUCCESS';
export const LOAD_JOB_FAILED_ACTION = 'agentJobs/LOAD_JOB_FAILED';

export const UPDATE_JOB_SUCCESS_ACTION = 'agentJobs/UPDATE_JOB_SUCCESS';
export const JOB_NOTICES_SHOWN_ACTION = 'agentJobs/JOB_NOTICES_SHOWN';

export const LOAD_QUEUE_SUCCESS_ACTION = 'agentJobs/LOAD_QUEUE_SUCCESS';
export const UPDATE_QUEUE_SETTINGS_SUCCESS_ACTION = 'agentJobs/UPDATE_QUEUE_SETTINGS_SUCCESS';
export const UPDATE_QUEUE_LINE_SUCCESS_ACTION = 'agentJobs/UPDATE_QUEUE_LINE_SUCCESS';

/** Requests per page of the AI requests page. */
export const JOBS_PAGE_SIZE = 20;

export interface LoadJobSummarySuccessAction {
  type: typeof LOAD_JOB_SUMMARY_SUCCESS_ACTION;
  summary: JobSummary;
}

export interface LoadJobSummaryFailedAction {
  type: typeof LOAD_JOB_SUMMARY_FAILED_ACTION;
}

export interface UpdateEmailOnFinishSuccessAction {
  type: typeof UPDATE_EMAIL_ON_FINISH_SUCCESS_ACTION;
  emailOnFinish: boolean;
}

export interface LoadJobsAction {
  type: typeof LOAD_JOBS_ACTION;
  criteria: JobCriteria;
}

export interface LoadJobsSuccessAction {
  type: typeof LOAD_JOBS_SUCCESS_ACTION;
  criteria: JobCriteria;
  page: JobPage;
  /** Adds the page after the requests already listed, instead of replacing them. */
  append: boolean;
}

export interface LoadJobsFailedAction {
  type: typeof LOAD_JOBS_FAILED_ACTION;
  criteria: JobCriteria;
  error: string;
}

export interface LoadJobAction {
  type: typeof LOAD_JOB_ACTION;
  jobId: string;
}

export interface LoadJobSuccessAction {
  type: typeof LOAD_JOB_SUCCESS_ACTION;
  job: AgentJobDetail;
}

export interface LoadJobMessagesSuccessAction {
  type: typeof LOAD_JOB_MESSAGES_SUCCESS_ACTION;
  jobId: string;
  messages: ThreadMessage[];
}

export interface LoadJobFailedAction {
  type: typeof LOAD_JOB_FAILED_ACTION;
  jobId: string;
  error: string;
}

export interface UpdateJobSuccessAction {
  type: typeof UPDATE_JOB_SUCCESS_ACTION;
  job: AgentJobView;
}

export interface JobNoticesShownAction {
  type: typeof JOB_NOTICES_SHOWN_ACTION;
  jobIds: string[];
}

export interface LoadQueueSuccessAction {
  type: typeof LOAD_QUEUE_SUCCESS_ACTION;
  queue: QueueOverview;
}

export interface UpdateQueueSettingsSuccessAction {
  type: typeof UPDATE_QUEUE_SETTINGS_SUCCESS_ACTION;
  settings: QueueSettings;
}

export interface UpdateQueueLineSuccessAction {
  type: typeof UPDATE_QUEUE_LINE_SUCCESS_ACTION;
  line: AgentJobView[];
}

export type AgentJobsActionTypes =
  | LoadJobSummarySuccessAction
  | LoadJobSummaryFailedAction
  | UpdateEmailOnFinishSuccessAction
  | LoadJobsAction
  | LoadJobsSuccessAction
  | LoadJobsFailedAction
  | LoadJobAction
  | LoadJobSuccessAction
  | LoadJobMessagesSuccessAction
  | LoadJobFailedAction
  | UpdateJobSuccessAction
  | JobUpdatedAction
  | JobNoticesShownAction
  | LoadQueueSuccessAction
  | UpdateQueueSettingsSuccessAction
  | UpdateQueueLineSuccessAction;

type GetState = () => RootState;

/** Applying a request's result would replace changes made to the live template since the request was queued. */
export class LiveTemplateChangedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'LiveTemplateChangedError';
  }
}

const OPERATION_DESCRIPTIONS: Record<JobOperation | QueueOperation, string> = {
  cancel: 'cancel the request',
  'run-soon': 'move the request up',
  'run-tonight': 'move the request to tonight',
  retry: 'send the request again',
  apply: 'apply the changes',
  discard: 'discard the changes',
  'move-up': 'move the request up',
  'move-down': 'move the request down',
};

interface ServiceError {
  response?: { status?: number; data?: { errorMessage?: string } };
}

function statusOf(err: unknown): number | undefined {
  return (err as ServiceError)?.response?.status;
}

/** The plain-language reason agent-service gives for refusing a call, or the fallback when it gives none. */
function errorMessageOf(err: unknown, fallback: string): string {
  return (err as ServiceError)?.response?.data?.errorMessage || fallback;
}

function notifyError(message: string, err: unknown) {
  return ErrorNotification({ message, error: err as Notification['error'] });
}

export function jobNoticesShown(jobIds: string[]): JobNoticesShownAction {
  return { type: JOB_NOTICES_SHOWN_ACTION, jobIds };
}

/** Reads the header's counts and latest finished requests. Without them, the queue UI stays hidden. */
export function loadJobSummary() {
  return async (dispatch: AppDispatch, getState: GetState): Promise<void> => {
    try {
      const summary = await agentQueueApi.getSummary(dispatch, getState);
      dispatch({ type: LOAD_JOB_SUMMARY_SUCCESS_ACTION, summary });
    } catch {
      // Hides the queue UI: agent-service may not offer the queue, or may be unreachable for now.
      dispatch({ type: LOAD_JOB_SUMMARY_FAILED_ACTION });
    }
  };
}

export function setEmailOnFinish(emailOnFinish: boolean) {
  return async (dispatch: AppDispatch, getState: GetState): Promise<void> => {
    try {
      const preferences = await agentQueueApi.setPreferences(dispatch, getState, emailOnFinish);
      dispatch({ type: UPDATE_EMAIL_ON_FINISH_SUCCESS_ACTION, emailOnFinish: preferences.emailOnFinish });
    } catch (err) {
      dispatch(notifyError("Couldn't save your email choice", err));
    }
  };
}

async function fetchJobs(
  dispatch: AppDispatch,
  getState: GetState,
  criteria: JobCriteria,
  paging: Pick<JobCriteria, 'top' | 'after'>,
  append = false,
): Promise<void> {
  dispatch({ type: LOAD_JOBS_ACTION, criteria });
  try {
    const page = await agentQueueApi.getJobs(dispatch, getState, { top: JOBS_PAGE_SIZE, ...criteria, ...paging });
    dispatch({ type: LOAD_JOBS_SUCCESS_ACTION, criteria, page, append });
  } catch (err) {
    dispatch({ type: LOAD_JOBS_FAILED_ACTION, criteria, error: errorMessageOf(err, "Couldn't load the AI requests.") });
  }
}

/** Loads the first page of requests matching the filters. */
export function loadJobs(criteria: JobCriteria) {
  return (dispatch: AppDispatch, getState: GetState): Promise<void> => fetchJobs(dispatch, getState, criteria, {});
}

/** Loads the page after the requests already listed. */
export function loadMoreJobs() {
  return (dispatch: AppDispatch, getState: GetState): Promise<void> => {
    const { criteria, next } = getState().agentJobs.list;
    return fetchJobs(dispatch, getState, criteria, { after: next }, true);
  };
}

/** Reloads every request listed, so their status and progress are current. */
export function refreshJobs() {
  return (dispatch: AppDispatch, getState: GetState): Promise<void> => {
    const { criteria, results } = getState().agentJobs.list;
    return fetchJobs(dispatch, getState, criteria, { top: Math.max(JOBS_PAGE_SIZE, results.length) });
  };
}

/** Whether the user may see everyone's requests in the tenant. agent-service refuses (403) anyone but tenant admins. */
export function canSeeTenantJobs() {
  return async (dispatch: AppDispatch, getState: GetState): Promise<boolean> => {
    try {
      await agentQueueApi.getJobs(dispatch, getState, { scope: 'tenant', top: 1 });
      return true;
    } catch {
      // Refused or unreachable: the user only gets their own requests.
      return false;
    }
  };
}

function describeJobLoadError(err: unknown): string {
  return statusOf(err) === 404
    ? "This request doesn't exist any more. Finished requests are deleted after a while."
    : errorMessageOf(err, "Couldn't open this request.");
}

/** Opens a request with its saved conversation. */
export function loadJob(jobId: string) {
  return async (dispatch: AppDispatch, getState: GetState): Promise<void> => {
    dispatch({ type: LOAD_JOB_ACTION, jobId });
    try {
      const [job, { messages }] = await Promise.all([
        agentQueueApi.getJob(dispatch, getState, jobId),
        agentQueueApi.getJobMessages(dispatch, getState, jobId),
      ]);
      dispatch({ type: LOAD_JOB_SUCCESS_ACTION, job });
      dispatch({ type: LOAD_JOB_MESSAGES_SUCCESS_ACTION, jobId, messages });
    } catch (err) {
      dispatch({ type: LOAD_JOB_FAILED_ACTION, jobId, error: describeJobLoadError(err) });
    }
  };
}

/** Reloads the open request, such as its draft after a follow-up, leaving its conversation as shown. */
export function refreshJob(jobId: string) {
  return async (dispatch: AppDispatch, getState: GetState): Promise<void> => {
    try {
      const job = await agentQueueApi.getJob(dispatch, getState, jobId);
      dispatch({ type: LOAD_JOB_SUCCESS_ACTION, job });
    } catch (err) {
      dispatch({ type: LOAD_JOB_FAILED_ACTION, jobId, error: describeJobLoadError(err) });
    }
  };
}

/**
 * Cancels, retimes, retries, applies or discards a request. Resolves to the updated request, or undefined when
 * agent-service refused (the user is told why). Rejects with LiveTemplateChangedError when applying would replace
 * newer changes to the live template; apply again with force once the user confirms.
 */
export function updateJob(jobId: string, operation: JobOperation, force?: boolean) {
  return async (dispatch: AppDispatch, getState: GetState): Promise<AgentJobView | undefined> => {
    try {
      const job = await agentQueueApi.updateJob(dispatch, getState, jobId, operation, force);
      dispatch({ type: UPDATE_JOB_SUCCESS_ACTION, job });
      return job;
    } catch (err) {
      if (operation === 'apply' && statusOf(err) === 409) {
        throw new LiveTemplateChangedError(errorMessageOf(err, 'The template changed since this request was queued.'));
      }
      dispatch(notifyError(`Couldn't ${OPERATION_DESCRIPTIONS[operation]}`, err));
      return undefined;
    }
  };
}

/** Reads the queue across all tenants. Only the platform team may; agent-service answers 403 to everyone else. */
export function loadQueue() {
  return async (dispatch: AppDispatch, getState: GetState): Promise<QueueOverview> => {
    const queue = await agentQueueApi.getQueue(dispatch, getState);
    dispatch({ type: LOAD_QUEUE_SUCCESS_ACTION, queue });
    return queue;
  };
}

/** Saves queue settings. Rejects with agent-service's reason when it refuses them, such as an invalid value. */
export function updateQueueSettings(settings: Partial<QueueSettings>) {
  return async (dispatch: AppDispatch, getState: GetState): Promise<QueueSettings> => {
    try {
      const saved = await agentQueueApi.updateQueueSettings(dispatch, getState, settings);
      dispatch({ type: UPDATE_QUEUE_SETTINGS_SUCCESS_ACTION, settings: saved });
      return saved;
    } catch (err) {
      throw new Error(errorMessageOf(err, "Couldn't save the queue settings."));
    }
  };
}

/** Moves a waiting request up or down the queue, or cancels it, for the platform team. */
export function updateQueueJob(jobId: string, operation: QueueOperation) {
  return async (dispatch: AppDispatch, getState: GetState): Promise<void> => {
    try {
      const { line } = await agentQueueApi.updateQueueJob(dispatch, getState, jobId, operation);
      dispatch({ type: UPDATE_QUEUE_LINE_SUCCESS_ACTION, line });
    } catch (err) {
      dispatch(notifyError(`Couldn't ${OPERATION_DESCRIPTIONS[operation]}`, err));
    }
  };
}
