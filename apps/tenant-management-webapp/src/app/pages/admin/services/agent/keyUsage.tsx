import { GoabCallout } from '@abgov/react-components';
import { FunctionComponent, useEffect, useState } from 'react';
import { useDispatch } from 'react-redux';
import { useNavigate } from 'react-router-dom';
import styled from 'styled-components';
import DataTable from '@components/DataTable';
import { watchKeyUsage } from '@store/agent/actions';
import { KeyUsageBreakdown, KeyUsageSummary } from '@store/agent/model';
import { AppDispatch } from '@store/index';

interface KeyUsageProps {
  initial: KeyUsageSummary;
  /** Position of this tab, so the page can mark it active. */
  tabIndex: number;
  setActiveIndex: (index: number) => void;
}

const WARN_RATIO = 0.7;
const ALERT_RATIO = 0.9;

const formatTokens = (tokens: number) => tokens.toLocaleString('en-CA');
const formatTime = (value: string) => new Date(value).toLocaleTimeString('en-CA');

function levelOf(used: number, limit: number): 'ok' | 'warn' | 'alert' {
  if (!limit) {
    return 'ok';
  }
  const ratio = used / limit;
  return ratio >= ALERT_RATIO ? 'alert' : ratio >= WARN_RATIO ? 'warn' : 'ok';
}

interface MeterProps {
  label: string;
  used: number;
  limit: number;
  calls: number;
}

const Meter: FunctionComponent<MeterProps> = ({ label, used, limit, calls }) => {
  const percent = limit ? Math.min(100, Math.round((used / limit) * 100)) : 0;
  return (
    <MeterBox data-testid={`key-usage-meter-${label.replace(/\s+/g, '-').toLowerCase()}`}>
      <strong>{label}</strong>
      <span className="figure">
        {formatTokens(used)} {limit ? `of ${formatTokens(limit)} tokens (${percent}%)` : 'tokens (no limit set)'}
      </span>
      {limit > 0 && (
        <div
          className="track"
          role="meter"
          aria-label={label}
          aria-valuenow={used}
          aria-valuemin={0}
          aria-valuemax={limit}
        >
          <div className="bar" data-level={levelOf(used, limit)} style={{ width: `${percent}%` }} />
        </div>
      )}
      <span className="calls">
        {calls} model {calls === 1 ? 'call' : 'calls'}
      </span>
    </MeterBox>
  );
};

interface BreakdownTableProps {
  testId: string;
  heading: string;
  rows: (KeyUsageBreakdown & { key: string; name: string })[];
}

const BreakdownTable: FunctionComponent<BreakdownTableProps> = ({ testId, heading, rows }) => (
  <DataTable data-testid={testId}>
    <thead>
      <tr>
        <th>{heading}</th>
        <th style={{ textAlign: 'right' }}>Last 5 minutes</th>
        <th style={{ textAlign: 'right' }}>Last hour</th>
        <th style={{ textAlign: 'right' }}>Calls (last hour)</th>
      </tr>
    </thead>
    <tbody>
      {rows.length ? (
        rows.map((row) => (
          <tr key={row.key}>
            <td>{row.name}</td>
            <td style={{ textAlign: 'right' }}>{formatTokens(row.tokensLast5Minutes)}</td>
            <td style={{ textAlign: 'right' }}>{formatTokens(row.tokensLastHour)}</td>
            <td style={{ textAlign: 'right' }}>{row.callsLastHour}</td>
          </tr>
        ))
      ) : (
        <tr>
          <td colSpan={4}>No calls in the last hour.</td>
        </tr>
      )}
    </tbody>
  </DataTable>
);

/** Live usage of the model key every agent shares, for the platform team. */
export const KeyUsage: FunctionComponent<KeyUsageProps> = ({ initial, tabIndex, setActiveIndex }) => {
  const dispatch = useDispatch<AppDispatch>();
  const navigate = useNavigate();
  const [usage, setUsage] = useState<KeyUsageSummary>(initial);
  const [error, setError] = useState<string>();

  useEffect(() => {
    setActiveIndex(tabIndex);
    navigate('../usage', { replace: true });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(
    () =>
      dispatch(
        watchKeyUsage(
          (next) => {
            setUsage(next);
            setError(undefined);
          },
          (message) => setError(message),
        ),
      ),
    [dispatch],
  );

  const busiestMinute = Math.max(1, ...usage.perMinute.map((minute) => minute.tokens));
  const { limitHits } = usage;

  return (
    <section data-testid="key-usage">
      <p>
        Every agent, in every tenant, calls the AI model with one shared key. This shows how much of the key's limits
        that traffic uses, and updates as calls are made.
      </p>
      {error && (
        <GoabCallout type="important" heading="Live updates paused" testId="key-usage-error">
          {error} The figures below are from {formatTime(usage.generatedAt)}.
        </GoabCallout>
      )}

      <Meters>
        <Meter
          label="Last minute"
          used={usage.lastMinute.tokens}
          limit={usage.limits.perMinute}
          calls={usage.lastMinute.calls}
        />
        <Meter
          label="Last 5 minutes"
          used={usage.last5Minutes.tokens}
          limit={usage.limits.per5Minutes}
          calls={usage.last5Minutes.calls}
        />
      </Meters>
      <p data-testid="key-usage-totals">
        Last hour: {formatTokens(usage.lastHour.tokens)} tokens in {usage.lastHour.calls} calls. Last 24 hours:{' '}
        {formatTokens(usage.last24Hours.tokens)} tokens in {usage.last24Hours.calls} calls. Updated{' '}
        {formatTime(usage.generatedAt)}.
      </p>

      <h3>Tokens per minute, last hour</h3>
      <MinuteChart aria-label="Tokens per minute over the last hour" data-testid="key-usage-chart">
        {usage.perMinute.map((minute) => (
          <div
            key={minute.minute}
            className="bar"
            title={`${formatTime(minute.minute)}: ${formatTokens(minute.tokens)} tokens`}
            style={{ height: `${Math.round((minute.tokens / busiestMinute) * 100)}%` }}
          />
        ))}
      </MinuteChart>

      <h3>When limits were hit, last hour</h3>
      <ul data-testid="key-usage-limit-hits">
        <li>The AI service refused {limitHits.maasLastHour} calls for the key's limit.</li>
        <li>Agent service turned away {limitHits.budgetLastHour} messages to stay within the limit.</li>
        <li>{limitHits.errorsLastHour} calls failed for another reason.</li>
      </ul>
      {limitHits.latest && (
        <p data-testid="key-usage-latest-hit">
          Latest: {formatTime(limitHits.latest.at)}
          {limitHits.latest.agent ? `, ${limitHits.latest.agent}` : ''}
          {limitHits.latest.tenantName ? ` in ${limitHits.latest.tenantName}` : ''}.
          {limitHits.latest.reported &&
            ` The AI service counted ${formatTokens(limitHits.latest.reported.used)} of ${formatTokens(
              limitHits.latest.reported.limit,
            )} tokens per ${limitHits.latest.reported.window}, including any other environment that shares the key.`}
        </p>
      )}

      <h3>By agent</h3>
      <BreakdownTable
        testId="key-usage-agents"
        heading="Agent"
        rows={usage.agents.map((row) => ({
          ...row,
          key: row.agent ?? '',
          name: row.agent ?? 'Other (outside a chat)',
        }))}
      />
      <h3>By tenant</h3>
      <BreakdownTable
        testId="key-usage-tenants"
        heading="Tenant"
        rows={usage.tenants.map((row) => ({
          ...row,
          key: row.tenantId ?? '',
          name: row.tenantName ?? row.tenantId ?? 'Other (outside a chat)',
        }))}
      />
    </section>
  );
};

const Meters = styled.div`
  display: flex;
  flex-wrap: wrap;
  gap: var(--goa-space-l);
  margin: var(--goa-space-l) 0;
`;

const MeterBox = styled.div`
  flex: 1 1 280px;
  display: flex;
  flex-direction: column;
  gap: var(--goa-space-2xs);
  padding: var(--goa-space-m);
  border: 1px solid var(--goa-color-greyscale-200);
  border-radius: var(--goa-border-radius-m);

  & .figure {
    font-size: var(--goa-font-size-5);
  }

  & .calls {
    color: var(--goa-color-text-secondary);
    font-size: var(--goa-font-size-2);
  }

  & .track {
    height: var(--goa-space-s);
    background: var(--goa-color-greyscale-100);
    border-radius: var(--goa-border-radius-s);
    overflow: hidden;
  }

  & .bar {
    height: 100%;
    background: var(--goa-color-success-default);

    &[data-level='warn'] {
      background: var(--goa-color-warning-default);
    }

    &[data-level='alert'] {
      background: var(--goa-color-emergency-default);
    }
  }
`;

const MinuteChart = styled.div`
  display: flex;
  align-items: flex-end;
  gap: 2px;
  height: 80px;
  padding: var(--goa-space-2xs);
  border-bottom: 1px solid var(--goa-color-greyscale-200);

  & .bar {
    flex: 1;
    min-height: 1px;
    background: var(--goa-color-interactive-default);
  }
`;
