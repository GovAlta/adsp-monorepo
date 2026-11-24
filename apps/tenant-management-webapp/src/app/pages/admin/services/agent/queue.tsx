import {
  GoabBadge,
  GoabButton,
  GoabCallout,
  GoabCheckbox,
  GoabIcon,
  GoabIconButton,
  GoabLinearProgress,
} from '@abgov/react-components';
import { GoabCheckboxOnChangeDetail } from '@abgov/ui-components-common';
import { FunctionComponent, useEffect, useState } from 'react';
import { useDispatch, useSelector } from 'react-redux';
import { useNavigate } from 'react-router-dom';
import styled from 'styled-components';
import DataTable from '@components/DataTable';
import { formatQuietTime, formatShortTokens, formatTokens } from '@components/aiRequests/labels';
import { usePolling } from '@components/aiRequests/usePolling';
import { loadQueue, updateQueueJob, updateQueueSettings } from '@store/agentJobs/actions';
import { AgentJobView, QueueOperation, QueueOverview } from '@store/agentJobs/model';
import { queueOverviewSelector } from '@store/agentJobs/selectors';
import { AppDispatch } from '@store/index';
import { QueueSettingsForm } from './queueSettingsForm';

const QUEUE_REFRESH_MS = 5_000;

const toPercent = (share: number) => Math.round(share * 100);

interface UsageCardProps {
  usage: QueueOverview['usage'];
}

const UsageCard: FunctionComponent<UsageCardProps> = ({ usage }: UsageCardProps) => {
  const percent = usage.per5Minutes ? Math.min(100, toPercent(usage.last5Minutes / usage.per5Minutes)) : 0;
  return (
    <Card data-testid="agent-queue-usage">
      <span>Key use, last 5 minutes</span>
      <span className="figure">
        <strong>{formatTokens(usage.last5Minutes)}</strong> / {formatTokens(usage.per5Minutes)}
      </span>
      <GoabLinearProgress progress={percent} percentVisibility="hidden" ariaLabel="Key use, last 5 minutes" />
    </Card>
  );
};

interface QueueLineProps {
  line: AgentJobView[];
}

const WaitingCard: FunctionComponent<QueueLineProps> = ({ line }: QueueLineProps) => {
  const waiting = line.filter(({ status }) => status === 'queued');
  const tokens = waiting.reduce((total, { estimateTokens }) => total + estimateTokens, 0);
  const tonight = waiting.filter(({ timing }) => timing === 'tonight').length;
  return (
    <Card data-testid="agent-queue-waiting">
      <span>Waiting in the queue</span>
      <span className="figure">
        <strong>
          {waiting.length} {waiting.length === 1 ? 'request' : 'requests'}
        </strong>
      </span>
      <span>
        about {formatTokens(tokens)} tokens · {tonight} waiting for tonight
      </span>
    </Card>
  );
};

/** How much of the AI service key background requests may use right now; live chats always come first. */
interface KeyShareProps {
  queue: QueueOverview;
}

const KeyShare: FunctionComponent<KeyShareProps> = ({ queue }: KeyShareProps) => {
  const background = toPercent(queue.share);
  const live = 100 - background;
  const { backgroundShare, quietHours } = queue.settings;
  const otherPeriod = queue.quietNow
    ? `Daytime: background may use up to ${toPercent(backgroundShare.day)}%`
    : `Quiet hours ${formatQuietTime(quietHours.start)} – ${formatQuietTime(quietHours.end)}: background may use up to ${toPercent(backgroundShare.quiet)}%`;
  return (
    <ShareBox data-testid="agent-queue-share">
      <div className="heading">
        <strong>How the key is shared right now ({queue.quietNow ? 'quiet hours' : 'daytime'})</strong>
        <span>{otherPeriod}</span>
      </div>
      <div className="bar">
        <div className="live" style={{ flexBasis: `${live}%` }}>
          Live chats · always first ({live}%)
        </div>
        <div className="background" style={{ flexBasis: `${background}%` }}>
          Background · up to {background}%
        </div>
      </div>
    </ShareBox>
  );
};

interface QueueLineRowProps {
  job: AgentJobView;
  canMoveUp: boolean;
  canMoveDown: boolean;
}

const QueueLineRow: FunctionComponent<QueueLineRowProps> = ({ job, canMoveUp, canMoveDown }: QueueLineRowProps) => {
  const dispatch = useDispatch<AppDispatch>();
  const update = (operation: QueueOperation) => dispatch(updateQueueJob(job.id, operation));
  const running = job.status === 'running';
  return (
    <tr data-testid={`agent-queue-job-${job.id}`}>
      <td>{running ? <GoabIcon type="sync" size="small" ariaLabel="Running" /> : job.position}</td>
      <td>{job.tenantName ?? ''}</td>
      <td>
        <span className="agent">{job.agentName}</span>
        <span>{job.target.name ?? job.title}</span>
      </td>
      <td>{formatShortTokens(job.estimateTokens)}</td>
      <td>
        {running ? <GoabBadge type="information" content="Running" /> : job.timing === 'tonight' ? 'Tonight' : 'Soon'}
      </td>
      <td className="actions">
        {!running && (
          <>
            <GoabIconButton
              icon="arrow-up"
              size="small"
              ariaLabel="Move up"
              disabled={!canMoveUp}
              testId={`agent-queue-up-${job.id}`}
              onClick={() => update('move-up')}
            />
            <GoabIconButton
              icon="arrow-down"
              size="small"
              ariaLabel="Move down"
              disabled={!canMoveDown}
              testId={`agent-queue-down-${job.id}`}
              onClick={() => update('move-down')}
            />
          </>
        )}
        <GoabButton
          type="tertiary"
          size="compact"
          testId={`agent-queue-cancel-${job.id}`}
          onClick={() => update('cancel')}
        >
          {running ? 'Stop' : 'Cancel'}
        </GoabButton>
      </td>
    </tr>
  );
};

/** Running requests first, then waiting ones in the order they'll start, across every tenant. */
const QueueLine: FunctionComponent<QueueLineProps> = ({ line }: QueueLineProps) => {
  const waitingIds = line.filter(({ status }) => status === 'queued').map(({ id }) => id);
  return (
    <LineTable data-testid="agent-queue-line">
      <thead>
        <tr>
          <th>#</th>
          <th>Tenant</th>
          <th>Request</th>
          <th>Size</th>
          <th>When</th>
          <th aria-label="Actions" />
        </tr>
      </thead>
      <tbody>
        {line.length ? (
          line.map((job) => (
            <QueueLineRow
              key={job.id}
              job={job}
              canMoveUp={waitingIds.indexOf(job.id) > 0}
              canMoveDown={waitingIds.indexOf(job.id) < waitingIds.length - 1}
            />
          ))
        ) : (
          <tr>
            <td colSpan={6}>Nothing is waiting or running.</td>
          </tr>
        )}
      </tbody>
    </LineTable>
  );
};

interface QueueTabProps {
  /** Position of this tab, so the page can mark it active. */
  tabIndex: number;
  setActiveIndex: (index: number) => void;
}

/** The background queue across all tenants, and its settings, for the platform team. */
export const QueueTab: FunctionComponent<QueueTabProps> = ({ tabIndex, setActiveIndex }: QueueTabProps) => {
  const dispatch = useDispatch<AppDispatch>();
  const navigate = useNavigate();
  const queue = useSelector(queueOverviewSelector);
  const [error, setError] = useState<string>();

  useEffect(() => {
    setActiveIndex(tabIndex);
    navigate('../queue', { replace: true });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  usePolling(true, QUEUE_REFRESH_MS, () =>
    dispatch(loadQueue()).then(
      () => setError(undefined),
      () => setError("Couldn't read the queue. The figures below may be out of date."),
    ),
  );

  const setPaused = ({ checked }: GoabCheckboxOnChangeDetail) =>
    dispatch(updateQueueSettings({ paused: checked })).then(
      () => setError(undefined),
      (err: Error) => setError(err.message),
    );

  if (!queue) {
    return null;
  }
  return (
    <section data-testid="agent-queue">
      <p>
        Big AI requests wait here and run in the background. Live chats always come first; background requests only use
        the room they leave on the AI service key.
      </p>
      {error && (
        <GoabCallout type="important" heading="Live updates paused" testId="agent-queue-error">
          {error}
        </GoabCallout>
      )}
      <Cards>
        <UsageCard usage={queue.usage} />
        <WaitingCard line={queue.line} />
      </Cards>
      <KeyShare queue={queue} />
      <Columns>
        <div>
          <div className="line-heading">
            <h3>Queue across all tenants</h3>
            <GoabCheckbox
              name="agent-queue-paused"
              testId="agent-queue-paused"
              checked={queue.settings.paused}
              text="Pause background queue"
              onChange={setPaused}
            />
          </div>
          <QueueLine line={queue.line} />
        </div>
        <QueueSettingsForm settings={queue.settings} />
      </Columns>
    </section>
  );
};

const Cards = styled.div`
  display: flex;
  flex-wrap: wrap;
  gap: var(--goa-space-l);
  margin: var(--goa-space-l) 0;
`;

const Card = styled.div`
  flex: 1 1 280px;
  display: flex;
  flex-direction: column;
  gap: var(--goa-space-2xs);
  padding: var(--goa-space-m);
  border: 1px solid var(--goa-color-greyscale-200);
  border-radius: var(--goa-border-radius-m);
  background: var(--goa-color-greyscale-white);

  .figure {
    font-size: var(--goa-font-size-5);
  }
`;

const ShareBox = styled.div`
  padding: var(--goa-space-m);
  margin-bottom: var(--goa-space-l);
  border: 1px solid var(--goa-color-greyscale-200);
  border-radius: var(--goa-border-radius-m);
  background: var(--goa-color-greyscale-white);

  .heading {
    display: flex;
    flex-wrap: wrap;
    justify-content: space-between;
    gap: var(--goa-space-s);
    margin-bottom: var(--goa-space-s);

    span {
      color: var(--goa-color-text-secondary);
    }
  }

  .bar {
    display: flex;
    overflow: hidden;
    border-radius: var(--goa-border-radius-s);
    color: var(--goa-color-greyscale-white);
    font-size: var(--goa-font-size-2);
    white-space: nowrap;
  }

  .live,
  .background {
    padding: var(--goa-space-2xs) var(--goa-space-s);
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .live {
    background: var(--goa-color-interactive-default);
  }

  .background {
    background: var(--goa-color-success-default);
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

  .line-heading {
    display: flex;
    flex-wrap: wrap;
    justify-content: space-between;
    align-items: center;

    h3 {
      margin: 0;
    }
  }
`;

const LineTable = styled(DataTable)`
  .agent {
    display: block;
    text-transform: uppercase;
    color: var(--goa-color-text-secondary);
    font-size: var(--goa-font-size-2);
  }

  .actions {
    display: flex;
    align-items: center;
    gap: var(--goa-space-2xs);
  }
`;
