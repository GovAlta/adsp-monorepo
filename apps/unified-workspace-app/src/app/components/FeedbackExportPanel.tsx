import { useEffect, useRef, useState } from 'react';
import { GoabButton, GoabCallout, GoabCheckbox, GoabContainer, GoabText } from '@abgov/react-components';
import type { AuditTenant, AuditTimeRange } from '../auditLog/types';
import { buildFeedbackCsv, feedbackFileName } from '../feedback/exportCsv';
import { collectFeedback, downloadCsv, recordFeedbackExport } from '../feedback/exportFeedback';
import type { FeedbackSource } from '../feedback/types';

interface FeedbackExportPanelProps {
  tenant: AuditTenant;
  sites: string[];
  allSites: boolean;
  selected: string[];
  matches: 'loading' | 'found' | 'none';
  range: AuditTimeRange | null;
  source: FeedbackSource;
  onAllSites: (checked: boolean) => void;
  onToggleSite: (site: string, checked: boolean) => void;
}

type ExportState =
  | { status: 'idle' }
  | { status: 'running'; count: number }
  | { status: 'empty' }
  | { status: 'failed' }
  | { status: 'done'; count: number; truncated: boolean };

const plural = (count: number) => `${count} submission${count === 1 ? '' : 's'}`;

export function FeedbackExportPanel({
  tenant,
  sites,
  allSites,
  selected,
  matches,
  range,
  source,
  onAllSites,
  onToggleSite,
}: FeedbackExportPanelProps) {
  const [state, setState] = useState<ExportState>({ status: 'idle' });
  const controller = useRef<AbortController | null>(null);
  const running = state.status === 'running';
  const chosenSites = allSites ? [] : selected;
  const hasSites = allSites || selected.length > 0;
  const noMatches = hasSites && matches === 'none';

  useEffect(() => () => controller.current?.abort(), []);

  useEffect(() => {
    setState((current) => (current.status === 'running' ? current : { status: 'idle' }));
  }, [allSites, selected]);

  const cancel = () => controller.current?.abort();

  const run = async () => {
    if (!range || !hasSites || noMatches) return;
    const current = new AbortController();
    controller.current = current;
    setState({ status: 'running', count: 0 });
    try {
      const { rows, truncated } = await collectFeedback({
        source,
        tenant,
        sites: chosenSites,
        range,
        signal: current.signal,
        onProgress: (count) => setState({ status: 'running', count }),
      });
      if (rows.length === 0) {
        setState({ status: 'empty' });
        void recordFeedbackExport({
          tenantId: tenant.id,
          range,
          sites: chosenSites,
          status: 'success',
          recordCount: 0,
        });
        return;
      }
      const { csv, rowCount } = await buildFeedbackCsv(rows, tenant.name);
      downloadCsv(feedbackFileName(tenant.name, range.occurredFrom, range.occurredTo), csv);
      setState({ status: 'done', count: rowCount, truncated });
      void recordFeedbackExport({
        tenantId: tenant.id,
        range,
        sites: chosenSites,
        status: 'success',
        recordCount: rowCount,
      });
    } catch {
      if (current.signal.aborted) {
        setState({ status: 'idle' });
        return;
      }
      setState({ status: 'failed' });
      void recordFeedbackExport({ tenantId: tenant.id, range, sites: chosenSites, status: 'failure' });
    }
  };

  return (
    <GoabContainer type="non-interactive" title="Export feedback" mb="m">
      <div className="form-stack">
        <GoabText tag="div" size="body-s" color="secondary" mt="none" mb="none">
          {`Downloads a CSV of ${tenant.name}'s feedback for the time range chosen above.`}
        </GoabText>
        <div className="tenant-picker__list">
          <GoabCheckbox
            name="feedback-export-all-sites"
            text="All sites"
            checked={allSites}
            disabled={running}
            onChange={(detail) => onAllSites(detail.checked)}
          />
          {sites.map((site) => (
            <GoabCheckbox
              key={site}
              name={`feedback-export-site-${site}`}
              text={site}
              checked={selected.includes(site)}
              disabled={running}
              onChange={(detail) => onToggleSite(site, detail.checked)}
            />
          ))}
        </div>
        {!hasSites && (
          <GoabText tag="div" size="body-s" color="secondary" mt="none" mb="none">
            Choose at least one site, or all sites.
          </GoabText>
        )}
        {!range && (
          <GoabText tag="div" size="body-s" color="secondary" mt="none" mb="none">
            Choose a valid time range to export.
          </GoabText>
        )}
        <div>
          {running ? (
            <GoabButton type="secondary" onClick={cancel}>
              Cancel export
            </GoabButton>
          ) : (
            <GoabButton type="primary" disabled={!range || !hasSites || noMatches} onClick={run}>
              Download CSV
            </GoabButton>
          )}
        </div>
        {state.status === 'running' && (
          <GoabText tag="div" size="body-s" color="secondary" mt="none" mb="none">
            {`Collected ${plural(state.count)}…`}
          </GoabText>
        )}
        {(noMatches || state.status === 'empty') && (
          <GoabCallout type="information" heading="No matching feedback found">
            There is no feedback for the selected sites in this time range. Try other sites or a wider time range.
          </GoabCallout>
        )}
        {state.status === 'failed' && (
          <GoabCallout type="emergency" heading="The export failed">
            Feedback couldn't be read, so the export didn't finish. Try again.
          </GoabCallout>
        )}
        {state.status === 'done' && (
          <GoabCallout
            type={state.truncated ? 'important' : 'success'}
            heading={state.truncated ? 'Export limited' : 'Export complete'}
          >
            {state.truncated
              ? `The file holds the first ${plural(state.count)}. Narrow the sites or time range to export the rest.`
              : `The file holds ${plural(state.count)}.`}
          </GoabCallout>
        )}
      </div>
    </GoabContainer>
  );
}
