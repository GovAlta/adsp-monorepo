import { GoabCheckbox, GoabIcon, GoabIconButton } from '@abgov/react-components';
import { GoabCheckboxOnChangeDetail } from '@abgov/ui-components-common';
import { FunctionComponent, RefObject, useCallback, useEffect, useRef, useState } from 'react';
import { useDispatch, useSelector } from 'react-redux';
import { Link } from 'react-router-dom';
import styled from 'styled-components';
import { jobNoticesShown, loadJobSummary, setEmailOnFinish, updateJob } from '@store/agentJobs/actions';
import { AgentJobView, JobSummary } from '@store/agentJobs/model';
import { jobNoticesSelector, jobSummarySelector } from '@store/agentJobs/selectors';
import { AppDispatch } from '@store/index';
import { SuccessNotification } from '@store/notifications/actions';
import {
  AI_REQUESTS_PATH,
  countsLabel,
  finishedHeadline,
  finishedNoticeMessage,
  formatWhen,
  requestPath,
  resultSubject,
  targetEditorPath,
} from './labels';
import { usePolling } from './usePolling';

const SUMMARY_POLL_MS = 30_000;

/** Announces each request that just finished with the app's notification banner. */
function useFinishedJobNotices(dispatch: AppDispatch): void {
  const notices = useSelector(jobNoticesSelector);

  useEffect(() => {
    if (!notices.length) {
      return;
    }
    notices.forEach((job) => dispatch(SuccessNotification({ message: finishedNoticeMessage(job) })));
    dispatch(jobNoticesShown(notices.map(({ id }) => id)));
    // The counts may still include the requests as running: a pushed update can't tell what was counted.
    dispatch(loadJobSummary());
  }, [dispatch, notices]);
}

function useCloseOnOutsideClick(ref: RefObject<HTMLElement>, open: boolean, close: () => void): void {
  useEffect(() => {
    if (!open) {
      return undefined;
    }
    const closeOnOutsideClick = (event: MouseEvent) => {
      if (!ref.current?.contains(event.target as Node)) {
        close();
      }
    };
    const closeOnEscape = (event: KeyboardEvent) => event.key === 'Escape' && close();
    document.addEventListener('mousedown', closeOnOutsideClick);
    document.addEventListener('keydown', closeOnEscape);
    return () => {
      document.removeEventListener('mousedown', closeOnOutsideClick);
      document.removeEventListener('keydown', closeOnEscape);
    };
  }, [ref, open, close]);
}

interface FinishedRequestProps {
  job: AgentJobView;
  onNavigate: () => void;
}

const FinishedRequestAction: FunctionComponent<FinishedRequestProps> = ({ job, onNavigate }: FinishedRequestProps) => {
  const dispatch = useDispatch<AppDispatch>();
  if (job.status === 'failed') {
    return (
      <button type="button" className="link-button" onClick={() => dispatch(updateJob(job.id, 'retry'))}>
        Try again
      </button>
    );
  }
  if (job.status === 'done' && job.target.type === 'form') {
    return (
      <Link to={targetEditorPath(job.target)} onClick={onNavigate}>
        Open form
      </Link>
    );
  }
  return (
    <Link to={requestPath(job.id)} onClick={onNavigate}>
      {job.status === 'review' ? 'Review' : 'Open'}
    </Link>
  );
};

const FinishedRequest: FunctionComponent<FinishedRequestProps> = ({ job, onNavigate }: FinishedRequestProps) => {
  const detail = job.status === 'failed' ? job.error : job.result?.summary;
  return (
    <li data-testid={`ai-requests-latest-${job.id}`}>
      <GoabIcon type={job.status === 'failed' ? 'warning' : 'checkmark-circle'} size="small" />
      <div>
        <div>
          <strong>{finishedHeadline(job)}:</strong> {resultSubject(job)}
        </div>
        {detail && <div>{detail}</div>}
        <div className="when">
          {formatWhen(job.finishedAt ?? job.createdAt)} · <FinishedRequestAction job={job} onNavigate={onNavigate} />
        </div>
      </div>
    </li>
  );
};

interface FinishedRequestsPanelProps {
  summary: JobSummary;
  onNavigate: () => void;
}

/** The latest finished requests, newest first, and whether to also email the user when one finishes. */
const FinishedRequestsPanel: FunctionComponent<FinishedRequestsPanelProps> = ({
  summary,
  onNavigate,
}: FinishedRequestsPanelProps) => {
  const dispatch = useDispatch<AppDispatch>();
  return (
    <PanelDiv role="dialog" aria-label="Finished AI requests" data-testid="ai-requests-panel">
      <div className="heading">
        <strong>AI requests</strong>
        <Link to={AI_REQUESTS_PATH} onClick={onNavigate}>
          See all
        </Link>
      </div>
      {summary.latest.length ? (
        <ul>
          {summary.latest.map((job) => (
            <FinishedRequest key={job.id} job={job} onNavigate={onNavigate} />
          ))}
        </ul>
      ) : (
        <p className="empty">Nothing has finished yet.</p>
      )}
      <div className="footer">
        <GoabCheckbox
          name="ai-requests-email-on-finish"
          testId="ai-requests-email-on-finish"
          checked={summary.emailOnFinish}
          text="Also email me when a request finishes"
          onChange={({ checked }: GoabCheckboxOnChangeDetail) => dispatch(setEmailOnFinish(checked))}
        />
      </div>
    </PanelDiv>
  );
};

/**
 * "AI requests" in the admin header: what's running or ready, the latest finished requests, and an alert when one
 * finishes. Hidden when agent-service doesn't offer the queue.
 */
export const AiRequestsMenu: FunctionComponent = () => {
  const dispatch = useDispatch<AppDispatch>();
  const summary = useSelector(jobSummarySelector);
  const [open, setOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const close = useCallback(() => setOpen(false), []);

  useEffect(() => {
    dispatch(loadJobSummary());
  }, [dispatch]);
  usePolling(true, SUMMARY_POLL_MS, () => dispatch(loadJobSummary()));
  useFinishedJobNotices(dispatch);
  useCloseOnOutsideClick(menuRef, open, close);

  if (!summary?.enabled) {
    return null;
  }

  const counts = countsLabel(summary.counts);
  return (
    <MenuDiv ref={menuRef} data-testid="ai-requests-menu">
      <Link to={AI_REQUESTS_PATH} className="requests-link" data-testid="ai-requests-link">
        AI requests
        {counts && (
          <span className="count-pill" data-testid="ai-requests-counts">
            {counts}
          </span>
        )}
      </Link>
      <GoabIconButton
        icon="notifications"
        size="medium"
        ariaLabel="Finished AI requests"
        title="Finished AI requests"
        testId="ai-requests-toggle"
        onClick={() => setOpen((wasOpen) => !wasOpen)}
      />
      {open && <FinishedRequestsPanel summary={summary} onNavigate={close} />}
    </MenuDiv>
  );
};

const MenuDiv = styled.div`
  position: relative;
  display: flex;
  align-items: center;
  gap: var(--goa-space-xs);
  margin-right: var(--goa-space-m);

  .requests-link {
    display: flex;
    align-items: center;
    gap: var(--goa-space-xs);
    white-space: nowrap;
  }

  .count-pill {
    padding: 0 var(--goa-space-xs);
    border-radius: var(--goa-border-radius-xl, 1rem);
    background: var(--goa-color-interactive-default);
    color: var(--goa-color-greyscale-white);
    font-size: var(--goa-font-size-2);
  }
`;

const PanelDiv = styled.div`
  position: absolute;
  top: 100%;
  right: 0;
  z-index: 1000;
  width: 26rem;
  margin-top: var(--goa-space-xs);
  background: var(--goa-color-greyscale-white);
  border: 1px solid var(--goa-color-greyscale-200);
  border-radius: var(--goa-border-radius-m);
  box-shadow: 0 4px 12px rgba(0, 0, 0, 0.15);

  .heading,
  .footer,
  .empty {
    padding: var(--goa-space-s) var(--goa-space-m);
    margin: 0;
  }

  .heading {
    display: flex;
    justify-content: space-between;
    border-bottom: 1px solid var(--goa-color-greyscale-200);
  }

  ul {
    list-style: none;
    margin: 0;
    padding: 0;
  }

  li {
    display: flex;
    gap: var(--goa-space-s);
    padding: var(--goa-space-s) var(--goa-space-m);
    border-bottom: 1px solid var(--goa-color-greyscale-200);
  }

  .when {
    color: var(--goa-color-text-secondary);
    font-size: var(--goa-font-size-2);
  }

  .link-button {
    padding: 0;
    border: none;
    background: none;
    color: var(--goa-color-interactive-default);
    text-decoration: underline;
    cursor: pointer;
    font: inherit;
  }
`;
