import type { FormBuildCheckpoint } from './types';

/** Request context key of the queued job a turn runs for. Set only by agent-service, never from client context. */
export const AGENT_JOB_KEY = 'agentJob';

export interface JobDraftHandle {
  /** The draft template, which the agent reads instead of the live one. */
  read(): Record<string, unknown>;
  /** Replaces the draft with the agent's changes; the live template is untouched. */
  write(fields: Record<string, unknown>): void;
}

export interface FormBuildHandle {
  /** Where an earlier run of this job got to. */
  checkpoint?: FormBuildCheckpoint;
  /** Saves how far the build has got, so a run stopped by a restart continues from there. */
  save(checkpoint: FormBuildCheckpoint): Promise<void>;
}

/** What tools need to know when a turn runs as a queued job rather than live in the editor. */
export interface JobRunHandle {
  jobId: string;
  draft?: JobDraftHandle;
  formBuild?: FormBuildHandle;
  /** The files attached to the request; a job may only download these. */
  attachmentUrns: ReadonlySet<string>;
}

interface ContextReader {
  get(key: string): unknown;
}

export function getJobRun(requestContext?: ContextReader): JobRunHandle | undefined {
  const value = requestContext?.get(AGENT_JOB_KEY) as JobRunHandle | undefined;
  return value && typeof value === 'object' && typeof value.jobId === 'string' ? value : undefined;
}
