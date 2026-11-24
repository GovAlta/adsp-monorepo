import { GoabBadge, GoabLinearProgress } from '@abgov/react-components';
import { GoabBadgeType, GoabIconType } from '@abgov/ui-components-common';
import { FunctionComponent } from 'react';
import styled from 'styled-components';
import { AgentJobView, JobStatus as Status } from '@store/agentJobs/model';
import { progressPercent, statusDetail, statusLabel } from './labels';

const BADGE_TYPES: Record<Status, GoabBadgeType> = {
  queued: 'default',
  running: 'information',
  review: 'success',
  done: 'archived',
  failed: 'emergency',
  cancelled: 'archived',
};

const BADGE_ICONS: Partial<Record<Status, GoabIconType>> = {
  queued: 'time',
  running: 'sync',
  review: 'checkmark-circle',
  failed: 'warning',
};

function badgeIconOf({ status, timing }: AgentJobView): GoabIconType | undefined {
  return status === 'queued' && timing === 'tonight' ? 'moon' : BADGE_ICONS[status];
}

interface JobStatusBadgeProps {
  job: AgentJobView;
}

export const JobStatusBadge: FunctionComponent<JobStatusBadgeProps> = ({ job }: JobStatusBadgeProps) => (
  <GoabBadge
    type={BADGE_TYPES[job.status]}
    content={statusLabel(job)}
    iconType={badgeIconOf(job)}
    testId={`ai-request-status-${job.id}`}
  />
);

interface JobStatusProps {
  job: AgentJobView;
  /** Start of quiet hours as 'HH:mm', for when requests waiting for tonight start. */
  quietStart?: string;
}

/** A request's status badge, with its progress while it runs and a line about what's next or what went wrong. */
export const JobStatus: FunctionComponent<JobStatusProps> = ({ job, quietStart }: JobStatusProps) => {
  const detail = statusDetail(job, quietStart);
  return (
    <StatusDiv>
      <JobStatusBadge job={job} />
      {job.status === 'running' && (
        <GoabLinearProgress
          progress={progressPercent(job) ?? null}
          percentVisibility="hidden"
          ariaLabel={`Progress of ${job.title}`}
          testId={`ai-request-progress-${job.id}`}
        />
      )}
      {detail && (
        <span className="detail" data-testid={`ai-request-detail-${job.id}`}>
          {detail}
        </span>
      )}
    </StatusDiv>
  );
};

const StatusDiv = styled.div`
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: var(--goa-space-2xs);

  goa-linear-progress {
    width: 100%;
  }

  .detail {
    color: var(--goa-color-text-secondary);
    font-size: var(--goa-font-size-2);
  }
`;
