import { GoabCallout, GoabCircularProgress } from '@abgov/react-components';
import { FunctionComponent, useEffect, useRef } from 'react';
import { useDispatch, useSelector } from 'react-redux';
import { Link, useParams } from 'react-router-dom';
import styled from 'styled-components';
import { Main, Page } from '@components/Html';
import { JobStatusBadge } from '@components/aiRequests/JobStatus';
import {
  AI_REQUESTS_PATH,
  runTimeLabel,
  targetEditorPath,
  targetTypeLabel,
  tokensLabel,
} from '@components/aiRequests/labels';
import { usePolling } from '@components/aiRequests/usePolling';
import { connectAgent, disconnectAgent } from '@store/agent/actions';
import { loadJob, refreshJob } from '@store/agentJobs/actions';
import { AgentJobDetail, JobStatus } from '@store/agentJobs/model';
import { agentJobsBusySelector, jobDetailSelector, jobSummarySelector } from '@store/agentJobs/selectors';
import { isWaiting } from '@store/agentJobs/transitions';
import { AppDispatch } from '@store/index';
import { RequestConversation } from './requestConversation';
import { RequestResult } from './requestResult';

const DETAIL_REFRESH_MS = 10_000;

/**
 * Reads the request again once it stops waiting or running: an update pushed over the socket doesn't carry the draft
 * of a finished request.
 */
function useRefreshOnFinish(status: JobStatus | undefined, refresh: () => void): void {
  const previousStatus = useRef(status);
  const refreshRef = useRef(refresh);
  refreshRef.current = refresh;

  useEffect(() => {
    if (isWaiting(previousStatus.current) && status && !isWaiting(status)) {
      refreshRef.current();
    }
    previousStatus.current = status;
  }, [status]);
}

interface RequestMetaProps {
  job: AgentJobDetail;
}

const RequestMeta: FunctionComponent<RequestMetaProps> = ({ job }: RequestMetaProps) => (
  <MetaP data-testid="ai-request-meta">
    {job.agentName} · {targetTypeLabel(job.target.type)}{' '}
    <Link to={targetEditorPath(job.target)}>{job.target.name ?? 'open'}</Link> · {runTimeLabel(job)} ·{' '}
    {tokensLabel(job, ' AI tokens')}
  </MetaP>
);

/** One AI request: what it changed or built, its saved conversation, and follow-ups while it waits for review. */
export const RequestDetail: FunctionComponent = () => {
  const { jobId } = useParams<{ jobId: string }>();
  const dispatch = useDispatch<AppDispatch>();
  const { job, messages, error } = useSelector(jobDetailSelector);
  const busy = useSelector(agentJobsBusySelector);
  const quietStart = useSelector(jobSummarySelector)?.quietHours.start;
  const shownJob = job?.id === jobId ? job : undefined;

  useEffect(() => {
    dispatch(loadJob(jobId));
  }, [dispatch, jobId]);

  useEffect(() => {
    // The agent socket brings follow-up replies, and pushes changes to the user's requests.
    dispatch(connectAgent());
    return () => {
      dispatch(disconnectAgent());
    };
  }, [dispatch]);

  usePolling(isWaiting(shownJob?.status), DETAIL_REFRESH_MS, () => dispatch(refreshJob(jobId)));
  useRefreshOnFinish(shownJob?.status, () => dispatch(refreshJob(jobId)));

  return (
    <Page>
      <Main>
        <Breadcrumb>
          <Link to={AI_REQUESTS_PATH}>AI requests</Link> › {shownJob?.title ?? 'Request'}
        </Breadcrumb>
        {error && (
          <GoabCallout
            type={shownJob ? 'important' : 'emergency'}
            heading={shownJob ? 'This may be out of date' : "Couldn't open this request"}
            testId="ai-request-load-error"
          >
            {error}
          </GoabCallout>
        )}
        <GoabCircularProgress visible={busy.detail && !shownJob} variant="inline" size="small" />
        {shownJob && (
          <>
            <TitleDiv>
              <h1 data-testid="ai-request-title">{shownJob.title}</h1>
              <JobStatusBadge job={shownJob} />
            </TitleDiv>
            <RequestMeta job={shownJob} />
            <Columns>
              <div className="result">
                <RequestResult job={shownJob} quietStart={quietStart} />
              </div>
              <RequestConversation key={shownJob.id} job={shownJob} transcript={messages} />
            </Columns>
          </>
        )}
      </Main>
    </Page>
  );
};

const Breadcrumb = styled.nav`
  margin-bottom: var(--goa-space-s);
  color: var(--goa-color-text-secondary);
`;

const MetaP = styled.p`
  margin-top: var(--goa-space-s) !important;
  color: var(--goa-color-text-secondary);
`;

const TitleDiv = styled.div`
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: var(--goa-space-m);

  h1 {
    margin: 0 !important;
  }
`;

const Columns = styled.div`
  display: grid;
  grid-template-columns: minmax(0, 3fr) minmax(0, 2fr);
  gap: var(--goa-space-xl);
  align-items: start;

  @media (max-width: 1200px) {
    grid-template-columns: minmax(0, 1fr);
  }

  .result h2 {
    margin-top: 0;
  }
`;
