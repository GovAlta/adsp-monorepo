import { JOB_UPDATED_ACTION } from './api';
import {
  AgentJobsActionTypes,
  JOB_NOTICES_SHOWN_ACTION,
  LOAD_JOB_ACTION,
  LOAD_JOB_FAILED_ACTION,
  LOAD_JOB_MESSAGES_SUCCESS_ACTION,
  LOAD_JOB_SUCCESS_ACTION,
  LOAD_JOB_SUMMARY_FAILED_ACTION,
  LOAD_JOB_SUMMARY_SUCCESS_ACTION,
  LOAD_JOBS_ACTION,
  LOAD_JOBS_FAILED_ACTION,
  LOAD_JOBS_SUCCESS_ACTION,
  LOAD_QUEUE_SUCCESS_ACTION,
  LoadJobsSuccessAction,
  UPDATE_EMAIL_ON_FINISH_SUCCESS_ACTION,
  UPDATE_JOB_SUCCESS_ACTION,
  UPDATE_QUEUE_LINE_SUCCESS_ACTION,
  UPDATE_QUEUE_SETTINGS_SUCCESS_ACTION,
} from './actions';
import { AgentJobsState, AgentJobView, JobCriteria, JobStatus, JobSummary } from './model';
import {
  finishedSincePoll,
  finishKey,
  hasJustFinished,
  isSameCriteria,
  listWithJob,
  summaryWithJob,
} from './transitions';

/** Enough remembered finishes to never announce one twice in a working session. */
const ANNOUNCED_LIMIT = 200;

const defaultAgentJobsState: AgentJobsState = {
  list: { criteria: {}, results: [], loaded: false },
  detail: {},
  statuses: {},
  notices: [],
  announced: [],
  busy: { list: false, detail: false },
};

type FinishTest = (previous: JobStatus | undefined, job: AgentJobView) => boolean;

/** Records the status of each request seen, and queues a notice for each that just finished. */
function withSeenJobs(state: AgentJobsState, jobs: AgentJobView[], justFinished: FinishTest): AgentJobsState {
  const finished = jobs.filter(
    (job) => justFinished(state.statuses[job.id], job) && !state.announced.includes(finishKey(job)),
  );
  return {
    ...state,
    statuses: { ...state.statuses, ...Object.fromEntries(jobs.map(({ id, status }) => [id, status])) },
    notices: [...state.notices, ...finished],
    announced: [...state.announced, ...finished.map(finishKey)].slice(-ANNOUNCED_LIMIT),
  };
}

const finishedSinceSeen: FinishTest = (previous, job) => hasJustFinished(previous, job, false);

function withSummary(state: AgentJobsState, summary: JobSummary): AgentJobsState {
  const finishedSinceLastPoll = new Set(finishedSincePoll(state.summary, summary).map(({ id }) => id));
  return withSeenJobs(
    { ...state, summary },
    summary.latest,
    (previous, job) => finishedSinceLastPoll.has(job.id) || finishedSinceSeen(previous, job),
  );
}

/** Applies a changed request everywhere it shows: the summary, the list, and the open request. */
function withChangedJob(state: AgentJobsState, job: AgentJobView, pushed: boolean): AgentJobsState {
  const previous = state.statuses[job.id];
  const { detail } = state;
  return withSeenJobs(
    {
      ...state,
      summary: state.summary && summaryWithJob(state.summary, previous, job),
      list: listWithJob(state.list, job),
      detail: detail.job?.id === job.id ? { ...detail, job: { ...detail.job, ...job } } : detail,
    },
    [job],
    (previousStatus, changed) => hasJustFinished(previousStatus, changed, pushed),
  );
}

function withLoadingJobs(state: AgentJobsState, criteria: JobCriteria): AgentJobsState {
  const list = isSameCriteria(state.list.criteria, criteria) ? state.list : { criteria, results: [], loaded: false };
  return { ...state, list, busy: { ...state.busy, list: true } };
}

function withLoadedJobs(state: AgentJobsState, { criteria, page, append }: LoadJobsSuccessAction): AgentJobsState {
  if (!isSameCriteria(state.list.criteria, criteria)) {
    // A response to filters no longer shown; the newer request updates the list.
    return state;
  }
  const appended = page.results.filter(({ id }) => !state.list.results.some((listed) => listed.id === id));
  const results = append ? [...state.list.results, ...appended] : page.results;
  return withSeenJobs(
    { ...state, list: { criteria, results, next: page.page.next, loaded: true }, busy: { ...state.busy, list: false } },
    page.results,
    finishedSinceSeen,
  );
}

function reduceList(state: AgentJobsState, action: AgentJobsActionTypes): AgentJobsState {
  switch (action.type) {
    case LOAD_JOBS_ACTION:
      return withLoadingJobs(state, action.criteria);
    case LOAD_JOBS_SUCCESS_ACTION:
      return withLoadedJobs(state, action);
    case LOAD_JOBS_FAILED_ACTION:
      return isSameCriteria(state.list.criteria, action.criteria)
        ? { ...state, list: { ...state.list, loaded: true, error: action.error }, busy: { ...state.busy, list: false } }
        : state;
    default:
      return state;
  }
}

function reduceDetail(state: AgentJobsState, action: AgentJobsActionTypes): AgentJobsState {
  const { detail } = state;
  switch (action.type) {
    case LOAD_JOB_ACTION:
      return {
        ...state,
        detail: detail.jobId === action.jobId ? detail : { jobId: action.jobId },
        busy: { ...state.busy, detail: true },
      };
    case LOAD_JOB_SUCCESS_ACTION:
      return detail.jobId === action.job.id
        ? withSeenJobs(
            {
              ...state,
              detail: { ...detail, job: action.job, error: undefined },
              busy: { ...state.busy, detail: false },
            },
            [action.job],
            finishedSinceSeen,
          )
        : state;
    case LOAD_JOB_MESSAGES_SUCCESS_ACTION:
      return detail.jobId === action.jobId ? { ...state, detail: { ...detail, messages: action.messages } } : state;
    case LOAD_JOB_FAILED_ACTION:
      return detail.jobId === action.jobId
        ? { ...state, detail: { ...detail, error: action.error }, busy: { ...state.busy, detail: false } }
        : state;
    default:
      return state;
  }
}

function reduceQueue(state: AgentJobsState, action: AgentJobsActionTypes): AgentJobsState {
  switch (action.type) {
    case LOAD_QUEUE_SUCCESS_ACTION:
      return { ...state, queue: action.queue };
    case UPDATE_QUEUE_SETTINGS_SUCCESS_ACTION:
      return state.queue ? { ...state, queue: { ...state.queue, settings: action.settings } } : state;
    case UPDATE_QUEUE_LINE_SUCCESS_ACTION:
      return state.queue ? { ...state, queue: { ...state.queue, line: action.line } } : state;
    default:
      return state;
  }
}

function reduceSummary(state: AgentJobsState, action: AgentJobsActionTypes): AgentJobsState {
  switch (action.type) {
    case LOAD_JOB_SUMMARY_SUCCESS_ACTION:
      return withSummary(state, action.summary);
    case LOAD_JOB_SUMMARY_FAILED_ACTION:
      return { ...state, summary: undefined };
    case UPDATE_EMAIL_ON_FINISH_SUCCESS_ACTION:
      return state.summary ? { ...state, summary: { ...state.summary, emailOnFinish: action.emailOnFinish } } : state;
    case JOB_NOTICES_SHOWN_ACTION:
      return { ...state, notices: state.notices.filter(({ id }) => !action.jobIds.includes(id)) };
    default:
      return state;
  }
}

export default function (state: AgentJobsState = defaultAgentJobsState, action: AgentJobsActionTypes): AgentJobsState {
  switch (action.type) {
    case JOB_UPDATED_ACTION:
      return withChangedJob(state, action.job, true);
    case UPDATE_JOB_SUCCESS_ACTION:
      return withChangedJob(state, action.job, false);
    default:
      return [reduceSummary, reduceList, reduceDetail, reduceQueue].reduce(
        (reduced, reduce) => reduce(reduced, action),
        state,
      );
  }
}
