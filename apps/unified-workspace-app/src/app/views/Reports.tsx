import { useEffect, useRef, useState } from 'react';
import { GoabButton, GoabContainer, GoabTab, GoabTabs, GoabText } from '@abgov/react-components';
import { isPlatformUser } from '../access';
import { responseError } from '../apiError';
import { EmptyState } from '../components/EmptyState';
import { LoadState } from '../components/LoadState';
import { PageHeader } from '../components/PageHeader';
import { useLinks } from '../links';
import type { SessionResponse } from '../types';
import { useApi } from '../useApi';

interface ReportsProps {
  session: SessionResponse;
}

interface TenantRow {
  id: string;
  name: string;
  realm: string;
  status: string;
  roles: string[] | null;
}

type Preset = 'last7Days' | 'last30Days' | 'last90Days' | 'last12Months' | 'custom';

interface TenantOption {
  id: string;
  name: string;
  realm: string;
}

interface PdfRow {
  tenantId: string;
  tenantName: string;
  tenantRealm: string;
  period: { from: string; to: string };
  data: {
    pdfRequested: number;
    pdfGenerated: number;
    pdfFailed: number;
    unreconciled: number;
    generationDuration: number;
    generationDurationMax: number;
    templatesUsed: number;
  };
}

const PRESET_LABELS: Record<Preset, string> = {
  last7Days: 'Last 7 days',
  last30Days: 'Last 30 days',
  last90Days: 'Last 90 days',
  last12Months: 'Last 12 months',
  custom: 'Custom range',
};

const isActive = ({ status }: TenantRow) => ['active', ''].includes((status || '').toLowerCase().trim());

// The gateway signs the user in, checks that they may view the tenant's metrics, and opens its usage dashboard.
export function usageDashboardUrl(tenantMetricsUrl: string, tenantId: string): string {
  return `${tenantMetricsUrl}/gateway/open?tenant=${encodeURIComponent(tenantId)}`;
}

function TenantUsage() {
  const { tenantMetricsUrl } = useLinks();
  const api = useApi<{ tenants?: TenantRow[] }>('/api/tenants?pageSize=1000');
  const tenants = (api.data?.tenants ?? []).filter((tenant) => tenant.roles && isActive(tenant));

  return (
    <LoadState loading={api.loading} error={api.error} onRetry={api.reload}>
      {tenants.length === 0 ? (
        <EmptyState icon="bar-chart" heading="You aren't a member of any active tenant" />
      ) : (
        <>
          <GoabText tag="p" size="body-s" color="secondary" mt="none" mb="m">
            {tenantMetricsUrl
              ? "Each tenant's usage dashboard opens in tenant Grafana. Tenant admins can view it; other members need the tenant-metrics-viewer role from a tenant admin."
              : "Usage dashboards aren't available in this environment yet."}
          </GoabText>
          <div className="tenants-list">
            {tenants.map((tenant) => (
              <GoabContainer key={tenant.id} type="non-interactive" padding="compact">
                <div className="tenants-list__item">
                  <div className="tenants-list__header">
                    <GoabText tag="h3" size="heading-xs" mt="none" mb="none">
                      {tenant.name}
                    </GoabText>
                  </div>
                  <div className="tenants-list__fields">
                    <div className="tenants-list__field">
                      <GoabText tag="div" size="body-xs" color="secondary" mt="none" mb="none">
                        Realm ID
                      </GoabText>
                      <GoabText tag="span" size="body-s" mt="none" mb="none">
                        {tenant.realm}
                      </GoabText>
                    </div>
                  </div>
                  {tenantMetricsUrl && (
                    <div className="tenants-list__actions">
                      <GoabButton
                        size="compact"
                        trailingIcon="open"
                        onClick={() =>
                          window.open(usageDashboardUrl(tenantMetricsUrl, tenant.id), '_blank', 'noopener,noreferrer')
                        }
                      >
                        Open usage dashboard
                      </GoabButton>
                    </div>
                  )}
                </div>
              </GoabContainer>
            ))}
          </div>
        </>
      )}
    </LoadState>
  );
}

function PdfReports() {
  const [pdfPreset, setPdfPreset] = useState<Preset>('last30Days');
  const [pdfFrom, setPdfFrom] = useState('');
  const [pdfTo, setPdfTo] = useState('');
  const [tenantOptions, setTenantOptions] = useState<TenantOption[]>([]);
  const [selectedTenantIds, setSelectedTenantIds] = useState<Set<string>>(new Set(['all']));
  const [pdfRows, setPdfRows] = useState<PdfRow[]>([]);
  const [pdfLoading, setPdfLoading] = useState(false);
  const [pdfError, setPdfError] = useState('');
  const [pdfPeriod, setPdfPeriod] = useState<{ from: string; to: string } | null>(null);
  const tenantDropdownRef = useRef<HTMLDivElement>(null);
  const [tenantDropdownOpen, setTenantDropdownOpen] = useState(false);

  useEffect(() => {
    fetch('/api/reports/tenants')
      .then((r) => (r.ok ? r.json() : { tenants: [] }))
      .then((d) => setTenantOptions(d.tenants ?? []))
      .catch(() => {});
  }, []);

  // Close dropdown on outside click
  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (tenantDropdownRef.current && !tenantDropdownRef.current.contains(e.target as Node)) {
        setTenantDropdownOpen(false);
      }
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, []);

  function toggleTenant(id: string) {
    setSelectedTenantIds((prev) => {
      const next = new Set(prev);
      if (id === 'all') return new Set(['all']);
      next.delete('all');
      if (next.has(id)) next.delete(id);
      else next.add(id);
      if (next.size === 0) return new Set(['all']);
      return next;
    });
  }

  async function fetchPdfReport() {
    setPdfLoading(true);
    setPdfError('');
    try {
      const params = new URLSearchParams();
      if (pdfPreset !== 'custom') {
        params.set('preset', pdfPreset);
      } else {
        if (pdfFrom) params.set('from', pdfFrom);
        if (pdfTo) params.set('to', pdfTo);
        params.set('preset', 'custom');
      }
      if (!selectedTenantIds.has('all')) {
        params.set('tenantIds', Array.from(selectedTenantIds).join(','));
      }
      const res = await fetch(`/api/reports/pdf?${params}`);
      if (!res.ok) throw new Error(await responseError(res));
      const data = await res.json();
      setPdfRows(data.rows ?? []);
      setPdfPeriod(data.period ?? null);
    } catch (err: unknown) {
      setPdfError(err instanceof Error ? err.message : 'Failed to load PDF report');
    } finally {
      setPdfLoading(false);
    }
  }

  const tenantLabel = selectedTenantIds.has('all')
    ? 'All Tenants'
    : selectedTenantIds.size === 1
      ? (tenantOptions.find((t) => selectedTenantIds.has(t.id))?.name ?? '1 tenant')
      : `${selectedTenantIds.size} tenants`;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
      {/* Controls row */}
      <div
        style={{
          background: '#fff',
          borderRadius: '8px',
          border: '1px solid #e5e7eb',
          padding: '16px 20px',
          display: 'flex',
          gap: '12px',
          flexWrap: 'wrap',
          alignItems: 'flex-end',
        }}
      >
        {/* Preset selector */}
        <div style={{ flex: '1 1 180px' }}>
          <label style={{ display: 'block', fontSize: '12px', fontWeight: 600, color: '#374151', marginBottom: '5px' }}>
            Reporting Period
          </label>
          <select
            value={pdfPreset}
            onChange={(e) => setPdfPreset(e.target.value as Preset)}
            style={{
              width: '100%',
              padding: '7px 10px',
              border: '1px solid #d1d5db',
              borderRadius: '6px',
              fontSize: '13px',
            }}
          >
            {(Object.keys(PRESET_LABELS) as Preset[]).map((p) => (
              <option key={p} value={p}>
                {PRESET_LABELS[p]}
              </option>
            ))}
          </select>
        </div>

        {/* Custom date range */}
        {pdfPreset === 'custom' && (
          <>
            <div style={{ flex: '1 1 140px' }}>
              <label
                style={{
                  display: 'block',
                  fontSize: '12px',
                  fontWeight: 600,
                  color: '#374151',
                  marginBottom: '5px',
                }}
              >
                From
              </label>
              <input
                type="date"
                value={pdfFrom}
                onChange={(e) => setPdfFrom(e.target.value)}
                style={{
                  width: '100%',
                  padding: '7px 10px',
                  border: '1px solid #d1d5db',
                  borderRadius: '6px',
                  fontSize: '13px',
                  boxSizing: 'border-box',
                }}
              />
            </div>
            <div style={{ flex: '1 1 140px' }}>
              <label
                style={{
                  display: 'block',
                  fontSize: '12px',
                  fontWeight: 600,
                  color: '#374151',
                  marginBottom: '5px',
                }}
              >
                To
              </label>
              <input
                type="date"
                value={pdfTo}
                onChange={(e) => setPdfTo(e.target.value)}
                style={{
                  width: '100%',
                  padding: '7px 10px',
                  border: '1px solid #d1d5db',
                  borderRadius: '6px',
                  fontSize: '13px',
                  boxSizing: 'border-box',
                }}
              />
            </div>
          </>
        )}

        {/* Tenant multi-select */}
        <div style={{ flex: '1 1 200px', position: 'relative' }} ref={tenantDropdownRef}>
          <label style={{ display: 'block', fontSize: '12px', fontWeight: 600, color: '#374151', marginBottom: '5px' }}>
            Tenants
          </label>
          <button
            type="button"
            onClick={() => setTenantDropdownOpen((v) => !v)}
            style={{
              width: '100%',
              padding: '7px 10px',
              border: '1px solid #d1d5db',
              borderRadius: '6px',
              fontSize: '13px',
              textAlign: 'left',
              background: '#fff',
              cursor: 'pointer',
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
            }}
          >
            <span>{tenantLabel}</span>
            <span style={{ fontSize: '10px', color: '#9CA3AF' }}>▼</span>
          </button>
          {tenantDropdownOpen && (
            <div
              style={{
                position: 'absolute',
                top: '100%',
                left: 0,
                right: 0,
                zIndex: 100,
                background: '#fff',
                border: '1px solid #d1d5db',
                borderRadius: '6px',
                boxShadow: '0 4px 12px rgba(0,0,0,0.12)',
                maxHeight: '240px',
                overflowY: 'auto',
                marginTop: '2px',
              }}
            >
              <div
                onClick={() => toggleTenant('all')}
                style={{
                  padding: '8px 12px',
                  cursor: 'pointer',
                  fontSize: '13px',
                  background: selectedTenantIds.has('all') ? '#EFF6FF' : 'transparent',
                  color: selectedTenantIds.has('all') ? '#1D4ED8' : '#111827',
                  fontWeight: selectedTenantIds.has('all') ? 600 : 400,
                  borderBottom: '1px solid #f3f4f6',
                }}
              >
                ✓ All Tenants
              </div>
              {tenantOptions.map((t) => (
                <div
                  key={t.id}
                  onClick={() => toggleTenant(t.id)}
                  style={{
                    padding: '8px 12px',
                    cursor: 'pointer',
                    fontSize: '13px',
                    background: selectedTenantIds.has(t.id) ? '#EFF6FF' : 'transparent',
                    color: selectedTenantIds.has(t.id) ? '#1D4ED8' : '#374151',
                    fontWeight: selectedTenantIds.has(t.id) ? 600 : 400,
                  }}
                >
                  {selectedTenantIds.has(t.id) ? '✓ ' : '  '}
                  {t.name}
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Run button */}
        <button
          onClick={fetchPdfReport}
          disabled={pdfLoading}
          style={{
            padding: '8px 20px',
            background: pdfLoading ? '#9CA3AF' : '#0070C4',
            color: '#fff',
            border: 'none',
            borderRadius: '6px',
            fontWeight: 600,
            fontSize: '13px',
            cursor: pdfLoading ? 'not-allowed' : 'pointer',
            flexShrink: 0,
          }}
        >
          {pdfLoading ? 'Loading…' : 'Run Report'}
        </button>
      </div>

      {pdfError && (
        <div
          style={{
            padding: '10px 14px',
            background: '#FEE2E2',
            border: '1px solid #FECACA',
            borderRadius: '6px',
            color: '#991B1B',
            fontSize: '13px',
          }}
        >
          {pdfError}
        </div>
      )}

      {/* Results table */}
      {pdfRows.length > 0 && (
        <div style={{ background: '#fff', borderRadius: '8px', border: '1px solid #e5e7eb', overflow: 'auto' }}>
          {pdfPeriod && (
            <div
              style={{
                padding: '12px 16px',
                borderBottom: '1px solid #f3f4f6',
                fontSize: '12px',
                color: '#6B7280',
              }}
            >
              Period: <strong>{pdfPeriod.from}</strong> → <strong>{pdfPeriod.to}</strong>
              {' · '}
              {pdfRows.length} tenant{pdfRows.length !== 1 ? 's' : ''} with data
            </div>
          )}
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '13px' }}>
            <thead>
              <tr style={{ background: '#f9fafb', borderBottom: '1px solid #e5e7eb' }}>
                {[
                  'Tenant',
                  'Requested',
                  'Generated',
                  'Failed',
                  'Unreconciled',
                  'Avg Duration (s)',
                  'Max Duration (s)',
                  'Templates',
                ].map((h) => (
                  <th
                    key={h}
                    style={{
                      padding: '10px 14px',
                      textAlign: 'left',
                      fontSize: '11px',
                      fontWeight: 600,
                      color: '#6B7280',
                      letterSpacing: '.04em',
                      whiteSpace: 'nowrap',
                    }}
                  >
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {pdfRows.map((row, i) => (
                <tr key={row.tenantId} style={{ borderBottom: i < pdfRows.length - 1 ? '1px solid #f3f4f6' : 'none' }}>
                  <td style={{ padding: '10px 14px', fontWeight: 500, color: '#111827' }}>{row.tenantName}</td>
                  <td style={{ padding: '10px 14px', color: '#374151' }}>{row.data.pdfRequested.toLocaleString()}</td>
                  <td style={{ padding: '10px 14px', color: '#21A450', fontWeight: 600 }}>
                    {row.data.pdfGenerated.toLocaleString()}
                  </td>
                  <td
                    style={{
                      padding: '10px 14px',
                      color: row.data.pdfFailed > 0 ? '#E0291D' : '#9CA3AF',
                      fontWeight: row.data.pdfFailed > 0 ? 600 : 400,
                    }}
                  >
                    {row.data.pdfFailed.toLocaleString()}
                  </td>
                  <td style={{ padding: '10px 14px', color: row.data.unreconciled > 0 ? '#D97706' : '#9CA3AF' }}>
                    {row.data.unreconciled.toLocaleString()}
                  </td>
                  <td style={{ padding: '10px 14px', color: '#374151' }}>{row.data.generationDuration.toFixed(1)}</td>
                  <td style={{ padding: '10px 14px', color: '#374151' }}>
                    {row.data.generationDurationMax.toFixed(1)}
                  </td>
                  <td style={{ padding: '10px 14px', color: '#374151' }}>{row.data.templatesUsed.toLocaleString()}</td>
                </tr>
              ))}
            </tbody>
            {pdfRows.length > 1 && (
              <tfoot>
                <tr style={{ background: '#f9fafb', borderTop: '2px solid #e5e7eb' }}>
                  <td style={{ padding: '10px 14px', fontWeight: 700, color: '#111827' }}>Totals</td>
                  {(['pdfRequested', 'pdfGenerated', 'pdfFailed', 'unreconciled'] as const).map((k) => (
                    <td key={k} style={{ padding: '10px 14px', fontWeight: 700, color: '#111827' }}>
                      {pdfRows.reduce((s, r) => s + r.data[k], 0).toLocaleString()}
                    </td>
                  ))}
                  <td style={{ padding: '10px 14px', color: '#6B7280', fontSize: '11px' }}>avg</td>
                  <td style={{ padding: '10px 14px', color: '#6B7280', fontSize: '11px' }}>avg</td>
                  <td style={{ padding: '10px 14px', fontWeight: 700, color: '#111827' }}>
                    {pdfRows.reduce((s, r) => s + r.data.templatesUsed, 0).toLocaleString()}
                  </td>
                </tr>
              </tfoot>
            )}
          </table>
        </div>
      )}

      {!pdfLoading && pdfRows.length === 0 && !pdfError && (
        <div
          style={{
            background: '#fff',
            borderRadius: '8px',
            border: '1px solid #e5e7eb',
            padding: '40px',
            textAlign: 'center',
            color: '#9CA3AF',
            fontSize: '14px',
          }}
        >
          Select a period and tenants above, then click <strong>Run Report</strong>.
        </div>
      )}
    </div>
  );
}

export function Reports({ session }: ReportsProps) {
  const platformUser = isPlatformUser(session);

  return (
    <div className="page">
      <PageHeader
        title="Reports"
        description={platformUser ? 'Tenant usage dashboards and PDF reports' : 'Usage dashboards of your tenants'}
      />
      {platformUser ? (
        <GoabTabs navigation="none" initialTab={1}>
          <GoabTab heading="Tenant Usage">
            <TenantUsage />
          </GoabTab>
          <GoabTab heading="PDF Reports">
            <PdfReports />
          </GoabTab>
        </GoabTabs>
      ) : (
        <TenantUsage />
      )}
    </div>
  );
}
