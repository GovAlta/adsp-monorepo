import { AgentJobView, JobCounts, JobCriteria, JobListState, JobStatus, JobSummary, WAITING_STATUSES } from './model';

/** Statuses of finished requests with a result to look at; the summary lists the latest of them. */
export const RESULT_STATUSES: JobStatus[] = ['review', 'done', 'failed'];
/** How many finished requests the summary lists. */
export const LATEST_LIMIT = 5;

export function isWaiting(status?: JobStatus): boolean {
  return !!status && WAITING_STATUSES.includes(status);
}

/** Finished by the AI, rather than by the user applying or discarding its result. */
export function isFreshFinish(job: AgentJobView): boolean {
  return RESULT_STATUSES.includes(job.status) && !job.result?.resolution;
}

/** Identifies one run of a request; a request that is tried again finishes again. */
export function finishKey(job: AgentJobView): string {
  return `${job.id}@${job.finishedAt ?? ''}`;
}

/**
 * Whether a request just finished, given the status it had when last seen. A pushed update of a request not seen
 * before counts too, since agent-service pushes changes as they happen; a loaded one doesn't, as it may be old news.
 */
export function hasJustFinished(previous: JobStatus | undefined, job: AgentJobView, pushed: boolean): boolean {
  const unseenPush = previous === undefined && pushed;
  return isFreshFinish(job) && (isWaiting(previous) || unseenPush);
}

function finishTime(job: AgentJobView): number {
  return job.finishedAt ? Date.parse(job.finishedAt) : 0;
}

/**
 * The finished requests a summary lists that the previous summary didn't, and that finished after everything it did.
 * Catches requests that finished while the app never saw them running, such as ones sent from another tab.
 */
export function finishedSincePoll(previous: JobSummary | undefined, next: JobSummary): AgentJobView[] {
  if (!previous) {
    return [];
  }
  const listedBefore = new Set(previous.latest.map(({ id }) => id));
  const lastFinish = Math.max(0, ...previous.latest.map(finishTime));
  return next.latest.filter((job) => isFreshFinish(job) && !listedBefore.has(job.id) && finishTime(job) > lastFinish);
}

function countsWithJob(counts: JobCounts, previous: JobStatus | undefined, status: JobStatus): JobCounts {
  // A request not seen before may already be counted; the next summary poll corrects the counts then.
  if (!previous || previous === status) {
    return counts;
  }
  return { ...counts, [previous]: Math.max(0, (counts[previous] ?? 0) - 1), [status]: (counts[status] ?? 0) + 1 };
}

function latestWithJob(latest: AgentJobView[], job: AgentJobView): AgentJobView[] {
  const listed = latest.some(({ id }) => id === job.id);
  if (!RESULT_STATUSES.includes(job.status)) {
    return listed ? latest.filter(({ id }) => id !== job.id) : latest;
  }
  if (listed) {
    return latest.map((listedJob) => (listedJob.id === job.id ? job : listedJob));
  }
  return [job, ...latest].slice(0, LATEST_LIMIT);
}

/** The summary after a request changed from the status it had when last seen. */
export function summaryWithJob(summary: JobSummary, previous: JobStatus | undefined, job: AgentJobView): JobSummary {
  return {
    ...summary,
    counts: countsWithJob(summary.counts, previous, job.status),
    latest: latestWithJob(summary.latest, job),
  };
}

export function matchesCriteria(criteria: JobCriteria, job: AgentJobView): boolean {
  const statusMatches = !criteria.status?.length || criteria.status.includes(job.status);
  const agentMatches = !criteria.agentId || criteria.agentId === job.agentId;
  const targetMatches = !criteria.targetId || criteria.targetId === job.target.id;
  return statusMatches && agentMatches && targetMatches;
}

function isNewerThanListed(list: JobListState, job: AgentJobView): boolean {
  const [newest] = list.results;
  return list.loaded && (!newest || Date.parse(job.createdAt) > Date.parse(newest.createdAt));
}

/** The list after a request changed: updated where listed, or added on top when it's a new one the list would show. */
export function listWithJob(list: JobListState, job: AgentJobView): JobListState {
  if (list.results.some(({ id }) => id === job.id)) {
    return { ...list, results: list.results.map((listed) => (listed.id === job.id ? job : listed)) };
  }
  return isNewerThanListed(list, job) && matchesCriteria(list.criteria, job)
    ? { ...list, results: [job, ...list.results] }
    : list;
}

/** Whether two searches ask for the same requests, whatever page they're on. */
export function isSameCriteria(first: JobCriteria, second: JobCriteria): boolean {
  const filtersOf = ({ status, agentId, targetId, scope }: JobCriteria) =>
    JSON.stringify([status ?? [], agentId ?? '', targetId ?? '', scope ?? 'mine']);
  return filtersOf(first) === filtersOf(second);
}
