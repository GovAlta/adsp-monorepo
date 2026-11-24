import { GoabButton } from '@abgov/react-components';
import { GoabButtonType } from '@abgov/ui-components-common';
import { FunctionComponent, useState } from 'react';
import { useDispatch } from 'react-redux';
import { Link, useNavigate } from 'react-router-dom';
import styled from 'styled-components';
import DataTable from '@components/DataTable';
import { JobStatus } from '@components/aiRequests/JobStatus';
import { formatWhen, requestPath, targetLabel, tokensLabel } from '@components/aiRequests/labels';
import { updateJob } from '@store/agentJobs/actions';
import { AgentJobView, JobOperation, JobStatus as Status } from '@store/agentJobs/model';
import { isWaiting } from '@store/agentJobs/transitions';
import { AppDispatch } from '@store/index';

/** The button that opens a request, for those with something to look at. */
const OPEN_BUTTONS: Partial<Record<Status, { label: string; type: GoabButtonType }>> = {
  running: { label: 'Open', type: 'secondary' },
  review: { label: 'Review', type: 'primary' },
  done: { label: 'Open', type: 'tertiary' },
};

function canRetry({ status }: AgentJobView): boolean {
  return status === 'failed' || status === 'cancelled';
}

function canRunSooner({ status, timing }: AgentJobView): boolean {
  return status === 'queued' && timing === 'tonight';
}

interface JobActionsProps {
  job: AgentJobView;
  /** Offers to open the request; off on the request's own page. */
  canOpen?: boolean;
}

/** Opens, cancels, runs sooner or tries a request again, depending on where it is. */
export const JobActions: FunctionComponent<JobActionsProps> = ({ job, canOpen = true }: JobActionsProps) => {
  const dispatch = useDispatch<AppDispatch>();
  const navigate = useNavigate();
  const [updating, setUpdating] = useState(false);
  const openButton = canOpen ? OPEN_BUTTONS[job.status] : undefined;

  const run = async (operation: JobOperation) => {
    setUpdating(true);
    await dispatch(updateJob(job.id, operation));
    setUpdating(false);
  };

  return (
    <ActionsDiv>
      {openButton && (
        <GoabButton
          type={openButton.type}
          size="compact"
          testId={`ai-request-open-${job.id}`}
          onClick={() => navigate(requestPath(job.id))}
        >
          {openButton.label}
        </GoabButton>
      )}
      {canRunSooner(job) && (
        <GoabButton
          type="secondary"
          size="compact"
          disabled={updating}
          testId={`ai-request-run-soon-${job.id}`}
          onClick={() => run('run-soon')}
        >
          Run sooner
        </GoabButton>
      )}
      {isWaiting(job.status) && (
        <GoabButton
          type="tertiary"
          size="compact"
          disabled={updating}
          testId={`ai-request-cancel-${job.id}`}
          onClick={() => run('cancel')}
        >
          Cancel
        </GoabButton>
      )}
      {canRetry(job) && (
        <GoabButton
          type="secondary"
          size="compact"
          disabled={updating}
          testId={`ai-request-retry-${job.id}`}
          onClick={() => run('retry')}
        >
          Try again
        </GoabButton>
      )}
    </ActionsDiv>
  );
};

interface JobsTableProps {
  jobs: AgentJobView[];
  quietStart?: string;
  /** Shows who sent each request, when listing everyone's. */
  showSender: boolean;
}

export const JobsTable: FunctionComponent<JobsTableProps> = ({ jobs, quietStart, showSender }: JobsTableProps) => (
  <DataTable data-testid="ai-requests-table">
    <thead>
      <tr>
        <th>Request</th>
        <th>Working on</th>
        <th>Status</th>
        <th>Sent</th>
        <th>AI tokens</th>
        <th aria-label="Actions" />
      </tr>
    </thead>
    <tbody>
      {jobs.map((job) => (
        <tr key={job.id} data-testid={`ai-request-${job.id}`}>
          <RequestCell>
            <span className="agent">{job.agentName}</span>
            <Link to={requestPath(job.id)}>{job.title}</Link>
            {showSender && <span className="sender">Sent by {job.user.name}</span>}
          </RequestCell>
          <td>{targetLabel(job)}</td>
          <td>
            <JobStatus job={job} quietStart={quietStart} />
          </td>
          <td>{formatWhen(job.createdAt)}</td>
          <td>{tokensLabel(job)}</td>
          <td>
            <JobActions job={job} />
          </td>
        </tr>
      ))}
    </tbody>
  </DataTable>
);

const RequestCell = styled.td`
  display: flex;
  flex-direction: column;

  .agent {
    text-transform: uppercase;
    color: var(--goa-color-text-secondary);
    font-size: var(--goa-font-size-2);
  }

  .sender {
    color: var(--goa-color-text-secondary);
    font-size: var(--goa-font-size-2);
  }
`;

const ActionsDiv = styled.div`
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: var(--goa-space-2xs);
`;
