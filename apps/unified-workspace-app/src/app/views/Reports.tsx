import { useState, useEffect, useRef } from 'react';
import { responseError } from '../apiError';
import type { SessionResponse } from '../types';
import { MOCK_PLATFORM_SERVICES, MOCK_TENANTS } from '../mockData';

interface ReportsProps {
  session: SessionResponse;
}

type TimeRange = '7d' | '30d' | '90d' | '12m';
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

function Sparkline({ data, color = '#0070C4' }: { data: number[]; color?: string }) {
  const max = Math.max(...data, 1);
  const w = 80;
  const h = 32;
  const pts = data.map((v, i) => `${(i / (data.length - 1)) * w},${h - (v / max) * h}`).join(' ');
  return (
    <svg width={w} height={h} style={{ display: 'block' }}>
      <polyline points={pts} fill="none" stroke={color} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

const SPARKLINE_DATA: Record<string, number[]> = {
  'Form Service': [420, 480, 460, 510, 530, 490, 560],
  'File Service': [180, 200, 220, 210, 230, 250, 240],
  'Notification Service': [310, 290, 320, 340, 300, 350, 370],
  'PDF Service': [150, 160, 155, 175, 180, 165, 190],
  'Event Service': [800, 850, 820, 880, 900, 870, 920],
  'Status Service': [80, 90, 85, 95, 88, 92, 100],
  'Calendar Service': [40, 45, 42, 48, 50, 46, 52],
  'Configuration Service': [600, 620, 610, 640, 650, 630, 660],
  'Directory Service': [700, 720, 710, 730, 740, 720, 750],
};

export function Reports({ session }: ReportsProps) {
  const [activeTab, setActiveTab] = useState<'tenant' | 'platform' | 'pdf'>('tenant');
  const [selectedTenant, setSelectedTenant] = useState(MOCK_TENANTS[0]?.id ?? '');
  const [timeRange, setTimeRange] = useState<TimeRange>('30d');
  const isOperator =
    session.platformRoles.includes('platform:operator') ||
    session.platformRoles.includes('platform:metrics-reader') ||
    session.platformRole === 'admin' ||
    session.platformRole === 'operator';

  // PDF Reports state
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

  const tenant = MOCK_TENANTS.find((t) => t.id === selectedTenant);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <div>
          <h2 style={{ margin: 0, fontSize: '20px', fontWeight: 700, color: '#111827' }}>Reports</h2>
          <p style={{ margin: '4px 0 0', color: '#6B7280', fontSize: '14px' }}>
            Service usage analytics and platform metrics
          </p>
        </div>
        <div
          style={{ display: 'flex', gap: '0', border: '1px solid #d1d5db', borderRadius: '8px', overflow: 'hidden' }}
        >
          {(['7d', '30d', '90d', '12m'] as TimeRange[]).map((r, i, arr) => (
            <button
              key={r}
              onClick={() => setTimeRange(r)}
              style={{
                padding: '6px 12px',
                background: timeRange === r ? '#0070C4' : '#fff',
                color: timeRange === r ? '#fff' : '#374151',
                border: 'none',
                borderRight: i < arr.length - 1 ? '1px solid #d1d5db' : 'none',
                fontSize: '12px',
                fontWeight: 500,
                cursor: 'pointer',
              }}
            >
              {r}
            </button>
          ))}
        </div>
      </div>

      {/* Tabs */}
      <div style={{ display: 'flex', gap: '0', borderBottom: '2px solid #e5e7eb' }}>
        <button
          onClick={() => setActiveTab('tenant')}
          style={{
            padding: '10px 20px',
            background: 'none',
            border: 'none',
            borderBottom: activeTab === 'tenant' ? '2px solid #0070C4' : '2px solid transparent',
            marginBottom: '-2px',
            color: activeTab === 'tenant' ? '#0070C4' : '#6B7280',
            fontWeight: 600,
            fontSize: '14px',
            cursor: 'pointer',
          }}
        >
          Tenant Analytics
        </button>
        {isOperator && (
          <button
            onClick={() => setActiveTab('platform')}
            style={{
              padding: '10px 20px',
              background: 'none',
              border: 'none',
              borderBottom: activeTab === 'platform' ? '2px solid #0070C4' : '2px solid transparent',
              marginBottom: '-2px',
              color: activeTab === 'platform' ? '#0070C4' : '#6B7280',
              fontWeight: 600,
              fontSize: '14px',
              cursor: 'pointer',
            }}
          >
            Platform Analytics
          </button>
        )}
        {isOperator && (
          <button
            onClick={() => setActiveTab('pdf')}
            style={{
              padding: '10px 20px',
              background: 'none',
              border: 'none',
              borderBottom: activeTab === 'pdf' ? '2px solid #0070C4' : '2px solid transparent',
              marginBottom: '-2px',
              color: activeTab === 'pdf' ? '#0070C4' : '#6B7280',
              fontWeight: 600,
              fontSize: '14px',
              cursor: 'pointer',
            }}
          >
            PDF Reports
          </button>
        )}
      </div>

      {activeTab === 'tenant' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
          <div>
            <label
              style={{ fontSize: '13px', fontWeight: 500, color: '#374151', marginBottom: '6px', display: 'block' }}
            >
              Select Tenant
            </label>
            <select
              value={selectedTenant}
              onChange={(e) => setSelectedTenant(e.target.value)}
              style={{
                padding: '8px 12px',
                border: '1px solid #d1d5db',
                borderRadius: '8px',
                fontSize: '14px',
                outline: 'none',
                background: '#fff',
              }}
            >
              {MOCK_TENANTS.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
          </div>
          {tenant && (
            <div>
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(auto-fill, minmax(180px, 1fr))',
                  gap: '12px',
                  marginBottom: '16px',
                }}
              >
                {[
                  { label: 'Services Used', value: tenant.serviceCount },
                  { label: 'Active Users (30d)', value: Math.floor(Math.random() * 100 + 20) },
                  { label: 'Form Submissions', value: Math.floor(Math.random() * 500 + 100) },
                  { label: 'Files Uploaded', value: Math.floor(Math.random() * 200 + 50) },
                ].map((m) => (
                  <div
                    key={m.label}
                    style={{ background: '#fff', padding: '16px', borderRadius: '8px', border: '1px solid #e5e7eb' }}
                  >
                    <div style={{ fontSize: '24px', fontWeight: 700, color: '#0070C4' }}>{m.value}</div>
                    <div style={{ fontSize: '12px', color: '#6B7280', marginTop: '4px' }}>{m.label}</div>
                  </div>
                ))}
              </div>
              <div style={{ background: '#fff', borderRadius: '8px', border: '1px solid #e5e7eb', padding: '20px' }}>
                <h3 style={{ margin: '0 0 12px', fontSize: '14px', fontWeight: 600, color: '#374151' }}>
                  Services Used by {tenant.name}
                </h3>
                {tenant.services.map((s) => (
                  <div
                    key={s.serviceId}
                    style={{ display: 'flex', alignItems: 'center', gap: '12px', marginBottom: '10px' }}
                  >
                    <span style={{ width: '140px', fontSize: '13px', color: '#374151', flexShrink: 0 }}>{s.name}</span>
                    <div
                      style={{ flex: 1, height: '8px', background: '#f3f4f6', borderRadius: '4px', overflow: 'hidden' }}
                    >
                      <div
                        style={{
                          height: '100%',
                          width: `${Math.floor(Math.random() * 60 + 30)}%`,
                          background: '#0070C4',
                          borderRadius: '4px',
                        }}
                      />
                    </div>
                    <span style={{ fontSize: '12px', color: '#6B7280', width: '50px', textAlign: 'right' }}>
                      {Math.floor(Math.random() * 500 + 100)}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {activeTab === 'pdf' && isOperator && (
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
              <label
                style={{ display: 'block', fontSize: '12px', fontWeight: 600, color: '#374151', marginBottom: '5px' }}
              >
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
              <label
                style={{ display: 'block', fontSize: '12px', fontWeight: 600, color: '#374151', marginBottom: '5px' }}
              >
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
                    <tr
                      key={row.tenantId}
                      style={{ borderBottom: i < pdfRows.length - 1 ? '1px solid #f3f4f6' : 'none' }}
                    >
                      <td style={{ padding: '10px 14px', fontWeight: 500, color: '#111827' }}>{row.tenantName}</td>
                      <td style={{ padding: '10px 14px', color: '#374151' }}>
                        {row.data.pdfRequested.toLocaleString()}
                      </td>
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
                      <td style={{ padding: '10px 14px', color: '#374151' }}>
                        {row.data.generationDuration.toFixed(1)}
                      </td>
                      <td style={{ padding: '10px 14px', color: '#374151' }}>
                        {row.data.generationDurationMax.toFixed(1)}
                      </td>
                      <td style={{ padding: '10px 14px', color: '#374151' }}>
                        {row.data.templatesUsed.toLocaleString()}
                      </td>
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
      )}

      {activeTab === 'platform' && isOperator && (
        <div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: '12px', marginBottom: '20px' }}>
            {[
              { label: 'Active Tenants', value: 28, sub: `of ${MOCK_TENANTS.length} total` },
              { label: 'Total Requests (30d)', value: '1.28M', sub: '+12% vs prior' },
              { label: 'Success Rate', value: '99.1%', sub: '0.9% error rate' },
              { label: 'Avg Latency', value: '142ms', sub: 'p50 across services' },
            ].map((m) => (
              <div
                key={m.label}
                style={{
                  background: '#fff',
                  padding: '16px 20px',
                  borderRadius: '8px',
                  border: '1px solid #e5e7eb',
                  boxShadow: '0 1px 3px rgba(0,0,0,0.06)',
                }}
              >
                <div style={{ fontSize: '22px', fontWeight: 700, color: '#111827' }}>{m.value}</div>
                <div style={{ fontSize: '12px', color: '#6B7280', marginTop: '2px' }}>{m.label}</div>
                <div style={{ fontSize: '11px', color: '#9CA3AF', marginTop: '2px' }}>{m.sub}</div>
              </div>
            ))}
          </div>

          <div
            style={{
              background: '#fff',
              borderRadius: '8px',
              border: '1px solid #e5e7eb',
              overflow: 'auto',
              boxShadow: '0 1px 3px rgba(0,0,0,0.06)',
            }}
          >
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '13px' }}>
              <thead>
                <tr style={{ background: '#f9fafb', borderBottom: '1px solid #e5e7eb' }}>
                  {[
                    'Service',
                    'Active Tenants',
                    'Adoption %',
                    'Requests (30d)',
                    'Success Rate',
                    `${timeRange} Trend`,
                  ].map((h) => (
                    <th
                      key={h}
                      style={{
                        padding: '12px 16px',
                        textAlign: 'left',
                        fontSize: '12px',
                        fontWeight: 600,
                        color: '#6B7280',
                        letterSpacing: '0.04em',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {MOCK_PLATFORM_SERVICES.map((svc, i) => {
                  const sparkData = SPARKLINE_DATA[svc.name] ?? [50, 60, 55, 65, 70, 65, 72];
                  const successRate = 95 + Math.random() * 5;
                  const requests = Math.floor(
                    sparkData.reduce((a, b) => a + b, 0) *
                      (timeRange === '7d' ? 1 : timeRange === '30d' ? 4 : timeRange === '90d' ? 12 : 52),
                  );
                  return (
                    <tr
                      key={svc.id}
                      style={{ borderBottom: i < MOCK_PLATFORM_SERVICES.length - 1 ? '1px solid #f3f4f6' : 'none' }}
                    >
                      <td style={{ padding: '12px 16px', fontWeight: 500, color: '#111827' }}>{svc.name}</td>
                      <td style={{ padding: '12px 16px', color: '#374151' }}>{svc.adoptedByTenants}</td>
                      <td style={{ padding: '12px 16px' }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                          <div
                            style={{
                              width: '60px',
                              height: '6px',
                              background: '#f3f4f6',
                              borderRadius: '3px',
                              overflow: 'hidden',
                            }}
                          >
                            <div
                              style={{
                                height: '100%',
                                width: `${svc.adoptionPercent}%`,
                                background: '#0070C4',
                                borderRadius: '3px',
                              }}
                            />
                          </div>
                          <span style={{ color: '#374151' }}>{svc.adoptionPercent}%</span>
                        </div>
                      </td>
                      <td style={{ padding: '12px 16px', color: '#374151' }}>{requests.toLocaleString()}</td>
                      <td style={{ padding: '12px 16px' }}>
                        <span
                          style={{
                            color: successRate > 99 ? '#21A450' : successRate > 97 ? '#D97706' : '#E0291D',
                            fontWeight: 600,
                          }}
                        >
                          {successRate.toFixed(1)}%
                        </span>
                      </td>
                      <td style={{ padding: '12px 16px' }}>
                        <Sparkline data={sparkData} color="#0070C4" />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
