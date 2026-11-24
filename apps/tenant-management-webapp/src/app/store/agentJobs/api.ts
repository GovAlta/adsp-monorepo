import axios from 'axios';
import { getAccessToken } from '@store/tenant/actions';
import type { AppDispatch, RootState } from '../index';
import type {
  AgentJobDetail,
  AgentJobView,
  JobCriteria,
  JobOperation,
  JobPage,
  JobSummary,
  QueueOperation,
  QueueOverview,
  QueueSettings,
  SizeCheck,
  ThreadMessage,
  ThreadSummary,
} from './model';

type GetState = () => RootState;

/** Calls agent-service with the signed-in user's token. Used by thunks of the AI request queue. */
async function callAgentService<T>(
  dispatch: AppDispatch,
  getState: GetState,
  method: 'get' | 'post' | 'put',
  path: string,
  { params, data }: { params?: Record<string, unknown>; data?: unknown } = {},
): Promise<T> {
  const { config } = getState();
  const url = new URL(path, config.serviceUrls?.agentServiceApiUrl || 'http://localhost:3380');
  const token = await dispatch(getAccessToken());
  const response = await axios.request<T>({
    method,
    url: url.href,
    params,
    data,
    headers: { Authorization: `Bearer ${token}` },
  });
  return response.data;
}

const encode = encodeURIComponent;

export const agentQueueApi = {
  checkSize: (dispatch: AppDispatch, getState: GetState, agentId: string, content: unknown, context: unknown) =>
    callAgentService<SizeCheck>(dispatch, getState, 'post', `/agent/v1/agents/${encode(agentId)}/size`, {
      data: { content, context },
    }),

  getJobs: (dispatch: AppDispatch, getState: GetState, { status, ...criteria }: JobCriteria = {}) =>
    callAgentService<JobPage>(dispatch, getState, 'get', '/agent/v1/jobs', {
      params: { ...criteria, ...(status?.length ? { status: status.join(',') } : {}) },
    }),

  getSummary: (dispatch: AppDispatch, getState: GetState) =>
    callAgentService<JobSummary>(dispatch, getState, 'get', '/agent/v1/jobs/summary'),

  getJob: (dispatch: AppDispatch, getState: GetState, jobId: string) =>
    callAgentService<AgentJobDetail>(dispatch, getState, 'get', `/agent/v1/jobs/${encode(jobId)}`),

  updateJob: (dispatch: AppDispatch, getState: GetState, jobId: string, operation: JobOperation, force?: boolean) =>
    callAgentService<AgentJobView>(dispatch, getState, 'post', `/agent/v1/jobs/${encode(jobId)}`, {
      data: { operation, ...(force ? { force } : {}) },
    }),

  getJobMessages: (dispatch: AppDispatch, getState: GetState, jobId: string) =>
    callAgentService<{ messages: ThreadMessage[] }>(
      dispatch,
      getState,
      'get',
      `/agent/v1/jobs/${encode(jobId)}/messages`,
    ),

  setPreferences: (dispatch: AppDispatch, getState: GetState, emailOnFinish: boolean) =>
    callAgentService<{ emailOnFinish: boolean }>(dispatch, getState, 'put', '/agent/v1/jobs/preferences', {
      data: { emailOnFinish },
    }),

  getThreads: (dispatch: AppDispatch, getState: GetState, agentId: string, targetId?: string) =>
    callAgentService<{ results: ThreadSummary[] }>(
      dispatch,
      getState,
      'get',
      `/agent/v1/agents/${encode(agentId)}/threads`,
      { params: targetId ? { targetId } : undefined },
    ),

  getThreadMessages: (dispatch: AppDispatch, getState: GetState, agentId: string, threadId: string) =>
    callAgentService<{ messages: ThreadMessage[] }>(
      dispatch,
      getState,
      'get',
      `/agent/v1/agents/${encode(agentId)}/threads/${encode(threadId)}/messages`,
    ),

  getQueue: (dispatch: AppDispatch, getState: GetState) =>
    callAgentService<QueueOverview>(dispatch, getState, 'get', '/agent/v1/queue'),

  updateQueueSettings: (dispatch: AppDispatch, getState: GetState, settings: Partial<QueueSettings>) =>
    callAgentService<QueueSettings>(dispatch, getState, 'put', '/agent/v1/queue/settings', { data: settings }),

  updateQueueJob: (dispatch: AppDispatch, getState: GetState, jobId: string, operation: QueueOperation) =>
    callAgentService<{ line: AgentJobView[] }>(dispatch, getState, 'post', `/agent/v1/queue/jobs/${encode(jobId)}`, {
      data: { operation },
    }),
};

/** Redux action other stores dispatch when agent-service pushes a job-update over the agent socket. */
export const JOB_UPDATED_ACTION = 'agentJobs/JOB_UPDATED';

export interface JobUpdatedAction {
  type: typeof JOB_UPDATED_ACTION;
  job: AgentJobView;
}

export function jobUpdated(job: AgentJobView): JobUpdatedAction {
  return { type: JOB_UPDATED_ACTION, job };
}
