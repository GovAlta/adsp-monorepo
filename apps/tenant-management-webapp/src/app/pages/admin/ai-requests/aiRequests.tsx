import { GoabButton, GoabCallout, GoabCircularProgress, GoabDropdown, GoabDropdownItem } from '@abgov/react-components';
import { GoabDropdownOnChangeDetail } from '@abgov/ui-components-common';
import { FunctionComponent, useEffect, useMemo, useState } from 'react';
import { useDispatch, useSelector } from 'react-redux';
import styled from 'styled-components';
import { Main, Page } from '@components/Html';
import { formatQuietTime, QUEUEABLE_AGENTS } from '@components/aiRequests/labels';
import { usePolling } from '@components/aiRequests/usePolling';
import { canSeeTenantJobs, loadJobs, loadMoreJobs, refreshJobs } from '@store/agentJobs/actions';
import { JobCounts, JobCriteria, JobStatus, JobSummary } from '@store/agentJobs/model';
import {
  agentJobsBusySelector,
  hasWaitingJobsSelector,
  jobListSelector,
  jobSummarySelector,
} from '@store/agentJobs/selectors';
import { AppDispatch } from '@store/index';
import { selectTenantName } from '@store/session/selectors';
import { JobsTable } from './jobsTable';

const LIST_REFRESH_MS = 10_000;
const ALL_AGENTS = 'all';

type Scope = 'mine' | 'tenant';

interface StatusFilter {
  key: string;
  label: string;
  statuses: JobStatus[];
}

const STATUS_FILTERS: StatusFilter[] = [
  { key: 'all', label: 'All', statuses: [] },
  { key: 'waiting', label: 'Waiting', statuses: ['queued'] },
  { key: 'running', label: 'Running', statuses: ['running'] },
  { key: 'review', label: 'Ready to review', statuses: ['review'] },
  { key: 'done', label: 'Done', statuses: ['done'] },
  { key: 'failed', label: "Didn't finish", statuses: ['failed', 'cancelled'] },
];

function countOf(counts: JobCounts, { statuses }: StatusFilter): number {
  const counted = statuses.length ? statuses : (Object.keys(counts) as JobStatus[]);
  return counted.reduce((total, status) => total + (counts[status] ?? 0), 0);
}

function criteriaOf(filter: StatusFilter, agentId: string, scope: Scope): JobCriteria {
  return {
    ...(filter.statuses.length ? { status: filter.statuses } : {}),
    ...(agentId !== ALL_AGENTS ? { agentId } : {}),
    scope,
  };
}

interface QuietHoursCalloutProps {
  quietHours: JobSummary['quietHours'];
}

const QuietHoursCallout: FunctionComponent<QuietHoursCalloutProps> = ({ quietHours }: QuietHoursCalloutProps) => (
  <GoabCallout type="information" size="medium" testId="ai-requests-quiet-hours">
    {quietHours.now ? (
      <>
        <strong>Quiet hours until {formatQuietTime(quietHours.end)}.</strong> Big AI requests run now, while the AI
        service is free.
      </>
    ) : (
      <>
        <strong>Quiet hours start at {formatQuietTime(quietHours.start)}.</strong> Big AI requests run when the AI
        service has room, or overnight.
      </>
    )}
  </GoabCallout>
);

interface StatusFiltersProps {
  selected: StatusFilter;
  /** The user's own counts; left out when listing everyone's requests. */
  counts?: JobCounts;
  onSelect: (filter: StatusFilter) => void;
}

const StatusFilters: FunctionComponent<StatusFiltersProps> = ({ selected, counts, onSelect }: StatusFiltersProps) => (
  <FilterPills role="group" aria-label="Show requests">
    {STATUS_FILTERS.map((filter) => (
      <button
        key={filter.key}
        type="button"
        aria-pressed={filter.key === selected.key}
        data-testid={`ai-requests-filter-${filter.key}`}
        onClick={() => onSelect(filter)}
      >
        {filter.label}
        {counts && ` ${countOf(counts, filter)}`}
      </button>
    ))}
  </FilterPills>
);

/** Every queued request of the user, or of everyone in the tenant for tenant admins: waiting, running, and done. */
export const AiRequests: FunctionComponent = () => {
  const dispatch = useDispatch<AppDispatch>();
  const summary = useSelector(jobSummarySelector);
  const list = useSelector(jobListSelector);
  const busy = useSelector(agentJobsBusySelector);
  const hasWaitingJobs = useSelector(hasWaitingJobsSelector);
  const tenantName = useSelector(selectTenantName);
  const [filter, setFilter] = useState<StatusFilter>(STATUS_FILTERS[0]);
  const [agentId, setAgentId] = useState(ALL_AGENTS);
  const [scope, setScope] = useState<Scope>('mine');
  const [canSeeTenant, setCanSeeTenant] = useState(false);
  const criteria = useMemo(() => criteriaOf(filter, agentId, scope), [filter, agentId, scope]);

  useEffect(() => {
    dispatch(loadJobs(criteria));
  }, [dispatch, criteria]);

  useEffect(() => {
    dispatch(canSeeTenantJobs()).then(setCanSeeTenant);
  }, [dispatch]);

  usePolling(hasWaitingJobs, LIST_REFRESH_MS, () => dispatch(refreshJobs()));

  return (
    <Page>
      <Main>
        <h1 data-testid="ai-requests-title">AI requests</h1>
        {summary && <QuietHoursCallout quietHours={summary.quietHours} />}
        <FiltersDiv>
          <StatusFilters
            selected={filter}
            counts={scope === 'mine' ? summary?.counts : undefined}
            onSelect={setFilter}
          />
          <div className="selects">
            <GoabDropdown
              name="ai-requests-agent"
              testId="ai-requests-agent"
              value={agentId}
              onChange={({ value }: GoabDropdownOnChangeDetail) => setAgentId(value || ALL_AGENTS)}
            >
              <GoabDropdownItem value={ALL_AGENTS} label="All agents" />
              {QUEUEABLE_AGENTS.map(({ id, name }) => (
                <GoabDropdownItem key={id} value={id} label={name} />
              ))}
            </GoabDropdown>
            {canSeeTenant && (
              <GoabDropdown
                name="ai-requests-scope"
                testId="ai-requests-scope"
                value={scope}
                onChange={({ value }: GoabDropdownOnChangeDetail) => setScope(value === 'tenant' ? 'tenant' : 'mine')}
              >
                <GoabDropdownItem value="mine" label="My requests" />
                <GoabDropdownItem value="tenant" label={`Everyone in ${tenantName}`} />
              </GoabDropdown>
            )}
          </div>
        </FiltersDiv>
        {list.error && (
          <GoabCallout type="important" heading="The list may be out of date" testId="ai-requests-error">
            {list.error}
          </GoabCallout>
        )}
        {list.results.length > 0 && (
          <JobsTable jobs={list.results} quietStart={summary?.quietHours.start} showSender={scope === 'tenant'} />
        )}
        {list.loaded && !list.results.length && !list.error && (
          <p data-testid="ai-requests-empty">
            {filter.statuses.length || agentId !== ALL_AGENTS
              ? 'No requests match these filters.'
              : 'No AI requests yet. When you ask Form AI, PDF template AI or Email template AI for something big, the request waits here and runs in the background.'}
          </p>
        )}
        <GoabCircularProgress visible={busy.list && !list.loaded} variant="inline" size="small" />
        {list.next && (
          <GoabButton
            type="secondary"
            mt="l"
            disabled={busy.list}
            testId="ai-requests-load-more"
            onClick={() => dispatch(loadMoreJobs())}
          >
            Load more
          </GoabButton>
        )}
      </Main>
    </Page>
  );
};

const FiltersDiv = styled.div`
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  align-items: center;
  gap: var(--goa-space-m);
  margin: var(--goa-space-l) 0;

  .selects {
    display: flex;
    gap: var(--goa-space-s);
  }
`;

const FilterPills = styled.div`
  display: flex;
  flex-wrap: wrap;
  gap: var(--goa-space-xs);

  button {
    padding: var(--goa-space-2xs) var(--goa-space-m);
    border: 1px solid var(--goa-color-greyscale-400);
    border-radius: 2rem;
    background: var(--goa-color-greyscale-white);
    color: var(--goa-color-text-default);
    font: inherit;
    cursor: pointer;
  }

  button[aria-pressed='true'] {
    border-color: var(--goa-color-greyscale-black);
    background: var(--goa-color-greyscale-black);
    color: var(--goa-color-greyscale-white);
  }
`;
