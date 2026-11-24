import { GoabButton, GoabButtonGroup, GoabCallout, GoabIcon, GoabModal } from '@abgov/react-components';
import { GoabIconType } from '@abgov/ui-components-common';
import { FunctionComponent, useState } from 'react';
import { useDispatch, useSelector } from 'react-redux';
import { Link, useNavigate } from 'react-router-dom';
import styled from 'styled-components';
import { JobStatus } from '@components/aiRequests/JobStatus';
import { formatWhen, resolvedByLabel, targetEditorPath } from '@components/aiRequests/labels';
import { Tab, Tabs } from '@components/Tabs';
import { LiveTemplateChangedError, updateJob } from '@store/agentJobs/actions';
import { AgentJobDetail, JobProgressStep, JobTargetType } from '@store/agentJobs/model';
import { isWaiting } from '@store/agentJobs/transitions';
import { AppDispatch, RootState } from '@store/index';
import { SuccessNotification } from '@store/notifications/actions';
import { DraftChanges, isTemplateTarget } from './draftChanges';
import { DraftPdfPreview } from './draftPdfPreview';
import { JobActions } from './jobsTable';

const STEP_ICONS: Record<JobProgressStep['status'], GoabIconType> = {
  pending: 'ellipse',
  running: 'sync',
  saved: 'checkmark-circle',
  failed: 'close-circle',
};

const RESOLUTION_NOTES = {
  applied: (by: string) => `Applied to the template${by}`,
  discarded: (by: string) => `Discarded${by}. The template wasn't changed`,
};

interface ResultProps {
  job: AgentJobDetail;
}

const OpenTargetButton: FunctionComponent<ResultProps> = ({ job }: ResultProps) => {
  const navigate = useNavigate();
  return (
    <GoabButton type="secondary" testId="ai-request-open-editor" onClick={() => navigate(targetEditorPath(job.target))}>
      Open in editor
    </GoabButton>
  );
};

/**
 * Applies, opens or discards the draft of a request ready for review. Asks first when applying would replace changes
 * made to the live template since the request was queued.
 */
const ReviewActions: FunctionComponent<ResultProps> = ({ job }: ResultProps) => {
  const dispatch = useDispatch<AppDispatch>();
  const [updating, setUpdating] = useState(false);
  const [confirmingReplace, setConfirmingReplace] = useState(false);

  const apply = async (force?: boolean) => {
    setUpdating(true);
    try {
      if (await dispatch(updateJob(job.id, 'apply', force))) {
        dispatch(SuccessNotification({ message: 'Applied to the template.' }));
      }
    } catch (err) {
      if (!(err instanceof LiveTemplateChangedError)) {
        throw err;
      }
      setConfirmingReplace(true);
    } finally {
      setUpdating(false);
    }
  };

  const discard = async () => {
    setUpdating(true);
    await dispatch(updateJob(job.id, 'discard'));
    setUpdating(false);
  };

  return (
    <>
      <GoabButtonGroup alignment="start" mt="m">
        <GoabButton type="primary" disabled={updating} testId="ai-request-apply" onClick={() => apply()}>
          Apply to template
        </GoabButton>
        <OpenTargetButton job={job} />
        <GoabButton type="tertiary" disabled={updating} testId="ai-request-discard" onClick={discard}>
          Discard
        </GoabButton>
      </GoabButtonGroup>
      <GoabModal
        open={confirmingReplace}
        heading="Replace the template?"
        testId="ai-request-replace-modal"
        onClose={() => setConfirmingReplace(false)}
        actions={
          <GoabButtonGroup alignment="end">
            <GoabButton type="secondary" testId="ai-request-replace-cancel" onClick={() => setConfirmingReplace(false)}>
              Cancel
            </GoabButton>
            <GoabButton
              type="primary"
              testId="ai-request-replace-confirm"
              onClick={() => {
                setConfirmingReplace(false);
                apply(true);
              }}
            >
              Replace it
            </GoabButton>
          </GoabButtonGroup>
        }
      >
        <p>The template changed since this request was queued. Replace it anyway?</p>
      </GoabModal>
    </>
  );
};

const ResolutionNote: FunctionComponent<ResultProps> = ({ job }: ResultProps) => {
  const currentUserId = useSelector((state: RootState) => state.session?.userInfo?.sub);
  const resolution = job.result?.resolution;
  return (
    <>
      {resolution && (
        <p data-testid="ai-request-resolution">
          {RESOLUTION_NOTES[resolution](resolvedByLabel(job.result?.resolvedBy, currentUserId))}
          {job.result?.resolvedAt && ` · ${formatWhen(job.result.resolvedAt)}`}
        </p>
      )}
      <OpenTargetButton job={job} />
    </>
  );
};

interface DraftReviewProps extends ResultProps {
  type: Exclude<JobTargetType, 'form'>;
}

const DraftReview: FunctionComponent<DraftReviewProps> = ({ job, type }: DraftReviewProps) => (
  <>
    {type === 'pdf-template' && job.draft ? (
      <Tabs activeIndex={0}>
        <Tab label="Changes" testId="ai-request-changes">
          <DraftChanges type={type} draft={job.draft} />
        </Tab>
        <Tab label="Preview" testId="ai-request-preview">
          <DraftPdfPreview fields={job.draft.current} />
        </Tab>
      </Tabs>
    ) : (
      <>
        <h2>Changes</h2>
        {job.draft && <DraftChanges type={type} draft={job.draft} />}
      </>
    )}
    {job.status === 'review' ? (
      <>
        {job.liveChanged && (
          <GoabCallout type="important" testId="ai-request-live-changed">
            Someone changed the live template since this request was queued. Applying replaces their changes.
          </GoabCallout>
        )}
        <GoabCallout type="information" testId="ai-request-not-applied">
          Nothing has changed on your live template yet. Applying replaces the current version with this one.
        </GoabCallout>
        <ReviewActions job={job} />
      </>
    ) : (
      <ResolutionNote job={job} />
    )}
  </>
);

/** A finished form build, or a reply that changed nothing: what the AI said, and where to see the result. */
const FinishedResult: FunctionComponent<ResultProps> = ({ job }: ResultProps) => (
  <>
    <h2>Result</h2>
    {job.result?.summary && <p data-testid="ai-request-result-summary">{job.result.summary}</p>}
    {job.result?.text && <ResultText data-testid="ai-request-result-text">{job.result.text}</ResultText>}
    {job.target.type === 'form' ? (
      <Link to={targetEditorPath(job.target)} data-testid="ai-request-open-form">
        Open form
      </Link>
    ) : (
      <OpenTargetButton job={job} />
    )}
  </>
);

interface ProgressStepsProps {
  steps: JobProgressStep[];
}

const ProgressSteps: FunctionComponent<ProgressStepsProps> = ({ steps }: ProgressStepsProps) => (
  <StepList data-testid="ai-request-steps">
    {steps.map((step) => (
      <li key={step.index} data-status={step.status}>
        <GoabIcon type={STEP_ICONS[step.status]} size="small" />
        {step.label}
      </li>
    ))}
  </StepList>
);

interface WaitingResultProps extends ResultProps {
  quietStart?: string;
}

const WaitingResult: FunctionComponent<WaitingResultProps> = ({ job, quietStart }: WaitingResultProps) => (
  <>
    <h2>{job.status === 'running' ? 'Progress' : 'Waiting in the queue'}</h2>
    <JobStatus job={job} quietStart={quietStart} />
    {job.progress?.steps?.length ? <ProgressSteps steps={job.progress.steps} /> : null}
    <p>You can close this page — we'll let you know when it's ready.</p>
    <JobActions job={job} canOpen={false} />
  </>
);

const StoppedResult: FunctionComponent<ResultProps> = ({ job }: ResultProps) => (
  <>
    {job.status === 'failed' ? (
      <GoabCallout type="emergency" heading="Didn't finish" testId="ai-request-error">
        {job.error ?? 'The request stopped before it finished.'}
      </GoabCallout>
    ) : (
      <p data-testid="ai-request-cancelled">This request was cancelled.</p>
    )}
    <JobActions job={job} canOpen={false} />
  </>
);

/** What a request did, or is doing, with what the user can do about it next. */
export const RequestResult: FunctionComponent<WaitingResultProps> = ({ job, quietStart }: WaitingResultProps) => {
  const { status, target } = job;
  if (isWaiting(status)) {
    return <WaitingResult job={job} quietStart={quietStart} />;
  }
  if (status === 'failed' || status === 'cancelled') {
    return <StoppedResult job={job} />;
  }
  if (isTemplateTarget(target.type) && (job.draft || status === 'review')) {
    return <DraftReview job={job} type={target.type} />;
  }
  return <FinishedResult job={job} />;
};

const ResultText = styled.div`
  white-space: pre-wrap;
  margin-bottom: var(--goa-space-m);
`;

const StepList = styled.ul`
  list-style: none;
  padding: 0 !important;
  margin: var(--goa-space-m) 0;

  li {
    display: flex;
    align-items: center;
    gap: var(--goa-space-xs);
  }

  li[data-status='saved'] {
    color: var(--goa-color-success-default);
  }

  li[data-status='pending'] {
    color: var(--goa-color-text-secondary);
  }
`;
