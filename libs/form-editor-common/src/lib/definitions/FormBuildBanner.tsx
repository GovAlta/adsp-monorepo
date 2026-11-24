import React, { FunctionComponent, useEffect, useState } from 'react';
import { useDispatch, useSelector } from 'react-redux';
import { useNavigate } from 'react-router-dom';
import { GoabButton, GoabButtonGroup, GoabCallout } from '@abgov/react-components';
import { agentRequestPath } from '@components/useAgentRequestQueue';
import { AppDispatch, RootState } from '@store/index';
import { cancelQueuedRequest, findActiveRequest } from '@store/agent/actions';
import { targetJobSelector } from '@store/agent/selectors';
import type { AgentJobView } from '@store/agentJobs/model';

const POLL_INTERVAL_MS = 10_000;

function isActive(job: AgentJobView | undefined): boolean {
  return job?.status === 'queued' || job?.status === 'running';
}

/** The heading while the AI builds the form: which page it's on, once it knows how many there are. */
export function describeRunningBuild({ progress }: AgentJobView): string {
  if (!progress?.total) {
    return 'The AI is building this form';
  }
  const page = Math.min((progress.saved ?? 0) + 1, progress.total);
  return `The AI is building this form (page ${page} of ${progress.total})`;
}

/**
 * The AI request waiting or running for a form, if any. agent-service is asked every few seconds while the editor is
 * open, and the request's job-update events show changes in between.
 */
function useActiveFormBuild(definitionId: string | undefined, enabled: boolean): AgentJobView | undefined {
  const dispatch = useDispatch<AppDispatch>();
  const pushed = useSelector((state: RootState) => (definitionId ? targetJobSelector(state, definitionId) : undefined));
  const [job, setJob] = useState<AgentJobView>();

  useEffect(() => {
    // An update about another request that has finished must not hide the one still running.
    if (pushed) {
      setJob((current) => (isActive(pushed) || pushed.id === current?.id ? pushed : current));
    }
  }, [pushed]);

  useEffect(() => {
    if (!enabled || !definitionId) {
      return;
    }
    let stopped = false;
    const poll = async () => {
      try {
        const active = await dispatch(findActiveRequest(definitionId));
        if (!stopped) {
          setJob(active);
        }
      } catch {
        // A failed poll keeps what was last known rather than flashing the banner away; the next poll tries again.
      }
    };
    poll();
    const timer = setInterval(poll, POLL_INTERVAL_MS);
    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }, [dispatch, definitionId, enabled]);

  return isActive(job) ? job : undefined;
}

interface FormBuildBannerProps {
  definitionId?: string;
  /** Whether Form AI is on for the tenant; without it there is nothing to show. */
  enabled: boolean;
}

/**
 * Warns while an AI build of the form is queued or running, since changes made in the editor meanwhile may be
 * overwritten, and lets the user follow or stop it.
 */
export const FormBuildBanner: FunctionComponent<FormBuildBannerProps> = ({ definitionId, enabled }) => {
  const dispatch = useDispatch<AppDispatch>();
  const navigate = useNavigate();
  const job = useActiveFormBuild(definitionId, enabled);

  if (!job) {
    return null;
  }

  const running = job.status === 'running';
  return (
    <GoabCallout
      type="important"
      size="medium"
      mt="s"
      mb="s"
      testId="form-ai-build-banner"
      heading={running ? describeRunningBuild(job) : 'An AI build of this form is waiting in the queue.'}
    >
      {running && <p>Changes you make to the form now may be overwritten. Wait for it to finish, or stop the build.</p>}
      <GoabButtonGroup alignment="start" mt="s">
        <GoabButton
          type="secondary"
          size="compact"
          testId="form-ai-build-view"
          onClick={() => navigate(agentRequestPath(job.id))}
        >
          View progress
        </GoabButton>
        <GoabButton
          type="tertiary"
          size="compact"
          testId="form-ai-build-cancel"
          onClick={() => dispatch(cancelQueuedRequest(job.id))}
        >
          {running ? 'Stop build' : 'Cancel'}
        </GoabButton>
      </GoabButtonGroup>
    </GoabCallout>
  );
};
