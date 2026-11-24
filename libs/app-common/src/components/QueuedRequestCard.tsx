import { GoabButton, GoabIcon, GoabRadioGroup, GoabRadioItem } from '@abgov/react-components';
import { GoabIconType, GoabRadioGroupOnChangeDetail } from '@abgov/ui-components-common';
import { FunctionComponent, ReactNode, useEffect, useState } from 'react';
import { Link, useInRouterContext } from 'react-router-dom';
import styled from 'styled-components';
import { QueuedReply, QueuedRequest, QueuedRequestStep, QueuedRequestTiming } from '../types/agent';
import {
  QUEUE_EXPLANATION,
  QUIET_HOURS_DESCRIPTION,
  describeFinishedRequest,
  describeSoonStart,
  describeStarted,
  progressPercent,
  summarizeSteps,
} from './queuedRequestText';

export interface QueuedRequestActions {
  /**
   * Changes when the request runs; without it the timing can't be changed here. Resolving false means the change
   * wasn't made, and the choice goes back.
   */
  onTimingChange?: (jobId: string, timing: QueuedRequestTiming) => void | Promise<boolean>;
  onCancel?: (jobId: string) => void;
  /** Where the request is shown among the user's AI requests. */
  href?: string;
}

interface QueuedRequestCardProps extends QueuedRequestActions {
  reply: QueuedReply;
}

/** Within the app's router the link navigates without reloading the page; elsewhere it is a plain link. */
const RequestLink: FunctionComponent<{ href: string; children: ReactNode }> = ({ href, children }) =>
  useInRouterContext() ? (
    <Link className="request-link" to={href}>
      {children}
    </Link>
  ) : (
    <a className="request-link" href={href}>
      {children}
    </a>
  );

const RequestActionButtons: FunctionComponent<Omit<QueuedRequestActions, 'onTimingChange'> & { jobId: string }> = ({
  jobId,
  href,
  onCancel,
}) => {
  if (!href && !onCancel) {
    return null;
  }
  return (
    <div className="actions">
      {href && <RequestLink href={href}>View in AI requests</RequestLink>}
      {onCancel && (
        <GoabButton type="tertiary" size="compact" testId="queued-request-cancel" onClick={() => onCancel(jobId)}>
          Cancel request
        </GoabButton>
      )}
    </div>
  );
};

const TimingChoice: FunctionComponent<{
  job: QueuedRequest;
  onChange: (jobId: string, timing: QueuedRequestTiming) => void | Promise<boolean>;
}> = ({ job, onChange }) => {
  // Shows the choice right away; agent-service's answer then arrives as the job's timing.
  const [timing, setTiming] = useState(job.timing);
  useEffect(() => setTiming(job.timing), [job.timing]);

  const change = async ({ value }: GoabRadioGroupOnChangeDetail) => {
    const selected = value as QueuedRequestTiming;
    setTiming(selected);
    if ((await onChange(job.id, selected)) === false) {
      setTiming(job.timing);
    }
  };

  return (
    <>
      <strong>When should it run?</strong>
      <GoabRadioGroup
        name={`queued-request-timing-${job.id}`}
        value={timing}
        size="compact"
        ariaLabel="When should it run?"
        testId="queued-request-timing"
        onChange={change}
      >
        <GoabRadioItem value="soon" label="As soon as there's room" description={describeSoonStart(job)} />
        <GoabRadioItem value="tonight" label="Tonight, in quiet hours" description={QUIET_HOURS_DESCRIPTION} />
      </GoabRadioGroup>
    </>
  );
};

const WaitingRequest: FunctionComponent<QueuedRequestCardProps> = ({
  reply: { job, reason },
  onTimingChange,
  ...actions
}) => (
  <CardDiv data-testid="queued-request" data-status={job.status}>
    <h4>
      <GoabIcon type="checkmark-circle" size="small" />
      Added to the queue
    </h4>
    <p>{[reason, QUEUE_EXPLANATION].filter(Boolean).join(' ')}</p>
    {onTimingChange && <TimingChoice job={job} onChange={onTimingChange} />}
    <p>You can close this page — we'll let you know when it's ready.</p>
    <RequestActionButtons jobId={job.id} {...actions} />
  </CardDiv>
);

const STEP_ICONS: Record<QueuedRequestStep['status'], GoabIconType> = {
  saved: 'checkmark-circle',
  running: 'sync',
  failed: 'close-circle',
  pending: 'radio-button-off',
};

const ProgressSteps: FunctionComponent<{ steps: QueuedRequestStep[] }> = ({ steps }) => {
  const { shown, more } = summarizeSteps(steps);
  return (
    <ul className="steps">
      {shown.map((step) => (
        <li key={step.index} data-status={step.status}>
          <GoabIcon type={STEP_ICONS[step.status]} size="small" />
          {step.label}
        </li>
      ))}
      {more > 0 && <li className="more">… and {more} more</li>}
    </ul>
  );
};

const ProgressBar: FunctionComponent<{ percent: number }> = ({ percent }) => (
  <div className="progress-bar" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent}>
    <span style={{ width: `${percent}%` }} />
  </div>
);

const RunningRequest: FunctionComponent<QueuedRequestCardProps> = ({ reply: { job }, href, onCancel }) => {
  const percent = progressPercent(job);
  const started = describeStarted(job);
  const steps = job.progress?.steps ?? [];
  return (
    <CardDiv data-testid="queued-request" data-status={job.status}>
      <div className="heading-row">
        <h4>Running in the background</h4>
        {started && <span className="muted">{started}</span>}
      </div>
      {percent !== undefined && <ProgressBar percent={percent} />}
      {job.progress?.message && <p>{job.progress.message}</p>}
      {steps.length > 0 && <ProgressSteps steps={steps} />}
      <p className="muted">You can close this page. It keeps going.</p>
      <RequestActionButtons jobId={job.id} href={href} onCancel={onCancel} />
    </CardDiv>
  );
};

const FinishedRequest: FunctionComponent<{ job: QueuedRequest; href?: string }> = ({ job, href }) => (
  <FinishedDiv data-testid="queued-request" data-status={job.status} role="status">
    <strong>{describeFinishedRequest(job)}</strong>
    {href && (
      <>
        {' · '}
        <RequestLink href={href}>View in AI requests</RequestLink>
      </>
    )}
  </FinishedDiv>
);

/**
 * Shown in place of the agent's reply when agent-service queued the message: while it waits, when it should run; while
 * it runs, its progress; once it's finished, one line about how it ended.
 */
export const QueuedRequestCard: FunctionComponent<QueuedRequestCardProps> = (props) => {
  switch (props.reply.job.status) {
    case 'queued':
      return <WaitingRequest {...props} />;
    case 'running':
      return <RunningRequest {...props} />;
    default:
      return <FinishedRequest job={props.reply.job} href={props.href} />;
  }
};

const CardDiv = styled.div`
  margin: var(--goa-space-m) var(--goa-space-xl) var(--goa-space-l) var(--goa-space-xl);
  padding: var(--goa-space-m);
  display: flex;
  flex-direction: column;
  gap: var(--goa-space-s);
  background: var(--goa-color-info-background, var(--goa-color-info-light));
  border-left: 4px solid var(--goa-color-info-default);
  border-radius: 0 var(--goa-border-radius-m) var(--goa-border-radius-m) 0;
  font-size: var(--goa-font-size-3);
  text-align: left;

  &[data-status='running'] {
    background: var(--goa-color-greyscale-white);
    border: var(--goa-border-width-s) solid var(--goa-color-greyscale-200);
    border-radius: var(--goa-border-radius-m);
  }

  h4 {
    display: flex;
    align-items: center;
    gap: var(--goa-space-xs);
    margin: 0;
  }

  p {
    margin: 0;
  }

  .heading-row {
    display: flex;
    justify-content: space-between;
    align-items: baseline;
    gap: var(--goa-space-s);
  }

  .muted {
    color: var(--goa-color-text-secondary);
    font-size: var(--goa-font-size-2);
  }

  .progress-bar {
    height: 6px;
    border-radius: 3px;
    background: var(--goa-color-greyscale-200);
    overflow: hidden;

    span {
      display: block;
      height: 100%;
      background: var(--goa-color-interactive-default);
    }
  }

  .steps {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: var(--goa-space-2xs);

    li {
      display: flex;
      align-items: center;
      gap: var(--goa-space-xs);
    }

    li[data-status='saved'] {
      color: var(--goa-color-success-default);
    }

    li[data-status='running'] {
      font-weight: var(--goa-font-weight-bold);
    }

    li[data-status='failed'] {
      color: var(--goa-color-emergency-default);
    }

    li[data-status='pending'],
    li.more {
      color: var(--goa-color-text-secondary);
    }
  }

  .actions {
    display: flex;
    align-items: center;
    gap: var(--goa-space-m);
    margin-top: var(--goa-space-xs);
  }

  .request-link {
    padding: var(--goa-space-2xs) var(--goa-space-s);
    border: 2px solid var(--goa-color-interactive-default);
    border-radius: var(--goa-border-radius-m);
    color: var(--goa-color-interactive-default);
    font-size: var(--goa-font-size-3);
    text-decoration: none;
  }

  .request-link:hover {
    border-color: var(--goa-color-interactive-hover);
    color: var(--goa-color-interactive-hover);
  }
`;

const FinishedDiv = styled.div`
  margin: var(--goa-space-m) var(--goa-space-xl) var(--goa-space-l) var(--goa-space-xl);
  font-size: var(--goa-font-size-3);
  text-align: left;

  &[data-status='failed'] strong {
    color: var(--goa-color-emergency-default);
  }

  .request-link {
    color: var(--goa-color-interactive-default);
  }
`;
