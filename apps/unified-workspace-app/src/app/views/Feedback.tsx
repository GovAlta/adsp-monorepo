import { useState, useEffect, useCallback } from 'react';
import { isPlatformAdmin } from '../access';
import { isForbidden, responseFailure } from '../apiError';
import { MissingRoleState } from '../components/MissingRoleState';
import { FEEDBACK_READER_ROLE, fetchTenantFeedback, useReaderTenants } from '../tenantRecords';
import type { SessionResponse } from '../types';

interface TenantOption {
  id: string;
  name: string;
  realm: string;
}

interface FeedbackItem {
  id: string;
  site: string;
  view: string;
  rating: number;
  ratingLabel?: string;
  comment: string;
  status: string;
  submittedBy: string;
  submittedAt: string;
  includesComment?: boolean;
  includesTechnicalIssue?: boolean;
}

interface FeedbackApiResponse {
  feedback: FeedbackItem[];
  total: number;
  averageRating: number;
  availableSites?: string[];
}

function StarRating({ rating }: { rating: number }) {
  return (
    <div style={{ display: 'flex', gap: '2px' }}>
      {[1, 2, 3, 4, 5].map((s) => (
        <span key={s} style={{ color: s <= rating ? '#F4A82E' : 'var(--border)', fontSize: '14px' }}>
          ★
        </span>
      ))}
    </div>
  );
}

const SELECT_STYLE: React.CSSProperties = {
  width: '100%',
  padding: '9px 12px',
  border: '1px solid var(--border)',
  borderRadius: 'var(--radius)',
  fontSize: '14px',
  background: 'var(--bg-card)',
  color: 'var(--text-primary)',
  fontFamily: 'inherit',
  cursor: 'pointer',
};

const LABEL_STYLE: React.CSSProperties = {
  display: 'block',
  fontSize: '12px',
  fontWeight: 600,
  color: 'var(--text-primary)',
  marginBottom: '6px',
};

export function Feedback({ session }: { session: SessionResponse }) {
  const admin = isPlatformAdmin(session);
  const reader = useReaderTenants(FEEDBACK_READER_ROLE, !admin);
  const [tenants, setTenants] = useState<TenantOption[]>([]);
  const [selectedTenantRealm, setSelectedTenantRealm] = useState('');
  const [availableSites, setAvailableSites] = useState<string[]>([]);
  const [selectedSite, setSelectedSite] = useState('all');
  const [minRating, setMinRating] = useState(0);
  const [onlyComments, setOnlyComments] = useState(false);
  const [onlyTechnical, setOnlyTechnical] = useState(false);
  const [items, setItems] = useState<FeedbackItem[]>([]);
  const [avgRating, setAvgRating] = useState(0);
  const [fetching, setFetching] = useState(false);
  const loading = fetching || reader.loading;
  const [error, setError] = useState<string | null>(null);
  const [forbidden, setForbidden] = useState(false);

  // Load tenant list once on mount
  useEffect(() => {
    if (!admin) return;
    fetch('/api/feedback/tenants')
      .then(async (r) => {
        if (!r.ok) throw await responseFailure(r);
        return r.json();
      })
      .then((d: { tenants?: TenantOption[] }) => {
        const list = d.tenants ?? [];
        setTenants(list);
        if (list.length > 0) setSelectedTenantRealm(list[0].realm);
      })
      .catch((e: Error) => {
        setForbidden(isForbidden(e));
        setError(e.message);
      });
  }, [admin]);

  useEffect(() => {
    if (admin || reader.loading) return;
    setTenants(reader.tenants);
    setSelectedTenantRealm((current) => current || (reader.tenants[0]?.realm ?? ''));
  }, [admin, reader.loading, reader.tenants]);

  // Reset site selection when tenant changes
  useEffect(() => {
    setSelectedSite('all');
    setAvailableSites([]);
  }, [selectedTenantRealm]);

  const fetchFeedback = useCallback(() => {
    if (!selectedTenantRealm) return;
    const operatorTenant = reader.connected.find((tenant) => tenant.realm === selectedTenantRealm);
    if (!admin && !operatorTenant) return;
    setFetching(true);
    setError(null);
    setForbidden(false);
    if (!admin && operatorTenant) {
      fetchTenantFeedback(operatorTenant, 200)
        .then((all) => {
          const filtered = all.filter(
            (item) => (selectedSite === 'all' || item.site === selectedSite) && (minRating === 0 || item.rating >= minRating),
          );
          setItems(filtered);
          setAvgRating(
            filtered.length ? Number((filtered.reduce((sum, item) => sum + item.rating, 0) / filtered.length).toFixed(1)) : 0,
          );
          setAvailableSites([...new Set(all.map((item) => item.site).filter(Boolean))].sort());
        })
        .catch((e: Error) => {
          setForbidden(isForbidden(e));
          setError(e.message);
        })
        .finally(() => setFetching(false));
      return;
    }
    const params = new URLSearchParams({ source: 'real', top: '200', tenantRealm: selectedTenantRealm });
    if (selectedSite !== 'all') params.set('site', selectedSite);
    if (minRating > 0) params.set('minRating', String(minRating));
    fetch(`/api/feedback?${params}`)
      .then(async (r) => {
        if (!r.ok) throw await responseFailure(r);
        return r.json();
      })
      .then((data: FeedbackApiResponse) => {
        setItems(data.feedback ?? []);
        setAvgRating(data.averageRating ?? 0);
        if (data.availableSites) setAvailableSites(data.availableSites);
      })
      .catch((e: Error) => {
        setForbidden(isForbidden(e));
        setError(e.message);
      })
      .finally(() => setFetching(false));
  }, [admin, reader.connected, selectedTenantRealm, selectedSite, minRating]);

  useEffect(() => {
    fetchFeedback();
  }, [fetchFeedback]);

  // Client-side additional filters
  const displayed = items.filter((f) => {
    if (onlyComments && !f.includesComment) return false;
    if (onlyTechnical && !f.includesTechnicalIssue) return false;
    return true;
  });

  const selectedTenantName = tenants.find((t) => t.realm === selectedTenantRealm)?.name ?? selectedTenantRealm;

  if (forbidden || reader.missingRole) {
    return <MissingRoleState page="Feedback" roleName="feedback-reader" />;
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
      <div>
        <h2 style={{ margin: 0, fontSize: '20px', fontWeight: 700, color: 'var(--text-primary)' }}>Feedback</h2>
        <p style={{ margin: '4px 0 0', color: 'var(--text-secondary)', fontSize: '14px' }}>
          {loading
            ? 'Loading…'
            : error
              ? 'Error loading'
              : selectedTenantRealm
                ? `${displayed.length} submissions · ${selectedTenantName}`
                : 'Select a tenant to view its feedback'}
        </p>
      </div>

      {error && (
        <div
          style={{
            padding: '12px 16px',
            background: '#FEF2F2',
            border: '1px solid var(--error)',
            borderRadius: 'var(--radius)',
            color: 'var(--error)',
            fontSize: '13px',
          }}
        >
          Failed to load feedback: {error}
        </div>
      )}

      {/* Summary tiles */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(160px, 1fr))', gap: '12px' }}>
        {[
          { label: 'Total Submissions', value: displayed.length, color: 'var(--alberta-blue)' },
          { label: 'Avg Rating', value: `${avgRating.toFixed(1)} ★`, color: '#F4A82E' },
          { label: 'With Comments', value: displayed.filter((f) => f.includesComment).length, color: '#1D4ED8' },
          {
            label: 'Technical Issues',
            value: displayed.filter((f) => f.includesTechnicalIssue).length,
            color: 'var(--error)',
          },
        ].map((s) => (
          <div
            key={s.label}
            style={{
              background: 'var(--bg-card)',
              padding: '16px',
              borderRadius: 'var(--radius)',
              border: '1px solid var(--border)',
            }}
          >
            <div style={{ fontSize: '24px', fontWeight: 700, color: s.color }}>{loading ? '…' : s.value}</div>
            <div style={{ fontSize: '12px', color: 'var(--text-secondary)', marginTop: '4px' }}>{s.label}</div>
          </div>
        ))}
      </div>

      {/* Filters */}
      <div
        style={{
          background: 'var(--bg-card)',
          border: '1px solid var(--border)',
          borderRadius: 'var(--radius)',
          padding: '20px',
          display: 'flex',
          gap: '20px',
          alignItems: 'flex-end',
          flexWrap: 'wrap',
        }}
      >
        {/* Tenant filter */}
        <div style={{ flex: 1, minWidth: '200px' }}>
          <label style={LABEL_STYLE}>Tenant</label>
          <select
            value={selectedTenantRealm}
            onChange={(e) => setSelectedTenantRealm(e.target.value)}
            style={SELECT_STYLE}
          >
            {tenants.map((t) => (
              <option key={t.realm} value={t.realm}>
                {t.name}
              </option>
            ))}
          </select>
        </div>

        {/* Registered Site filter — only shown when a tenant is selected and sites are available */}
        {selectedTenantRealm && (
          <div style={{ flex: 1, minWidth: '200px' }}>
            <label style={LABEL_STYLE}>Registered Site</label>
            <select
              value={selectedSite}
              onChange={(e) => setSelectedSite(e.target.value)}
              style={SELECT_STYLE}
              disabled={availableSites.length === 0}
            >
              <option value="all">All Sites ({availableSites.length})</option>
              {availableSites.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          </div>
        )}

        {/* Min rating filter */}
        <div>
          <label style={LABEL_STYLE}>Min Rating</label>
          <div style={{ display: 'flex', gap: '4px' }}>
            {[0, 3, 4, 5].map((r) => (
              <button
                key={r}
                onClick={() => setMinRating(r)}
                style={{
                  padding: '6px 10px',
                  background: minRating === r ? 'var(--alberta-blue)' : 'var(--bg-card)',
                  color: minRating === r ? '#fff' : 'var(--text-primary)',
                  border: `1px solid ${minRating === r ? 'var(--alberta-blue)' : 'var(--border)'}`,
                  borderRadius: 'var(--radius)',
                  fontSize: '12px',
                  cursor: 'pointer',
                  fontFamily: 'inherit',
                }}
              >
                {r === 0 ? 'All' : `${r}★+`}
              </button>
            ))}
          </div>
        </div>

        {/* Type toggles */}
        <div>
          <label style={LABEL_STYLE}>Type</label>
          <div style={{ display: 'flex', gap: '4px' }}>
            <button
              onClick={() => setOnlyComments((v) => !v)}
              style={{
                padding: '6px 10px',
                background: onlyComments ? 'var(--alberta-blue)' : 'var(--bg-card)',
                color: onlyComments ? '#fff' : 'var(--text-primary)',
                border: `1px solid ${onlyComments ? 'var(--alberta-blue)' : 'var(--border)'}`,
                borderRadius: 'var(--radius)',
                fontSize: '12px',
                cursor: 'pointer',
                fontFamily: 'inherit',
              }}
            >
              With Comments
            </button>
            <button
              onClick={() => setOnlyTechnical((v) => !v)}
              style={{
                padding: '6px 10px',
                background: onlyTechnical ? 'var(--error)' : 'var(--bg-card)',
                color: onlyTechnical ? '#fff' : 'var(--text-primary)',
                border: `1px solid ${onlyTechnical ? 'var(--error)' : 'var(--border)'}`,
                borderRadius: 'var(--radius)',
                fontSize: '12px',
                cursor: 'pointer',
                fontFamily: 'inherit',
              }}
            >
              🐛 Technical
            </button>
          </div>
        </div>

        <button
          onClick={fetchFeedback}
          disabled={loading}
          style={{
            padding: '6px 14px',
            background: 'var(--bg-card)',
            color: 'var(--text-primary)',
            border: '1px solid var(--border)',
            borderRadius: 'var(--radius)',
            fontSize: '13px',
            cursor: loading ? 'default' : 'pointer',
            fontFamily: 'inherit',
          }}
        >
          {loading ? 'Loading…' : '↺ Refresh'}
        </button>
      </div>

      {/* Cards */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
        {loading ? (
          <div
            style={{
              textAlign: 'center',
              padding: '40px',
              color: 'var(--text-secondary)',
              background: 'var(--bg-card)',
              borderRadius: 'var(--radius)',
              border: '1px solid var(--border)',
            }}
          >
            Loading live feedback…
          </div>
        ) : (
          displayed.map((item) => (
            <div
              key={item.id}
              style={{
                background: 'var(--bg-card)',
                borderRadius: 'var(--radius)',
                border: '1px solid var(--border)',
                padding: '20px',
                boxShadow: '0 1px 3px rgba(0,0,0,0.06)',
              }}
            >
              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'flex-start',
                  marginBottom: '12px',
                }}
              >
                <div style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' }}>
                  {item.site && (
                    <span
                      style={{
                        padding: '2px 10px',
                        background: '#E8F2FA',
                        color: '#00305A',
                        borderRadius: '12px',
                        fontSize: '12px',
                        fontWeight: 500,
                      }}
                    >
                      {item.site}
                    </span>
                  )}
                  {item.view && item.view !== item.site && (
                    <span
                      style={{
                        padding: '2px 10px',
                        background: 'var(--bg-page)',
                        color: 'var(--text-secondary)',
                        borderRadius: '12px',
                        fontSize: '12px',
                      }}
                    >
                      {item.view}
                    </span>
                  )}
                  <StarRating rating={item.rating} />
                  {item.ratingLabel && (
                    <span style={{ fontSize: '12px', color: 'var(--text-secondary)' }}>{item.ratingLabel}</span>
                  )}
                </div>
                <div style={{ display: 'flex', gap: '6px' }}>
                  {item.includesTechnicalIssue && (
                    <span
                      style={{
                        padding: '2px 8px',
                        background: '#FEE2E2',
                        color: '#991B1B',
                        borderRadius: '12px',
                        fontSize: '11px',
                        fontWeight: 600,
                      }}
                    >
                      🐛 Technical
                    </span>
                  )}
                </div>
              </div>
              {item.comment && (
                <p style={{ margin: '0 0 12px', fontSize: '14px', color: 'var(--text-primary)', lineHeight: 1.6 }}>
                  "{item.comment}"
                </p>
              )}
              <div style={{ fontSize: '12px', color: 'var(--text-secondary)' }}>
                {new Date(item.submittedAt).toLocaleDateString('en-CA', {
                  year: 'numeric',
                  month: 'short',
                  day: 'numeric',
                })}
              </div>
            </div>
          ))
        )}
        {!loading && displayed.length === 0 && (
          <div
            style={{
              textAlign: 'center',
              padding: '40px',
              color: 'var(--text-secondary)',
              background: 'var(--bg-card)',
              borderRadius: 'var(--radius)',
              border: '1px solid var(--border)',
            }}
          >
            No feedback found for the selected filters
          </div>
        )}
      </div>

      {!loading && displayed.length > 0 && (
        <div
          style={{
            fontSize: '11px',
            color: 'var(--text-secondary)',
            display: 'flex',
            alignItems: 'center',
            gap: '6px',
          }}
        >
          <span
            style={{
              width: '6px',
              height: '6px',
              borderRadius: '50%',
              background: 'var(--success)',
              display: 'inline-block',
            }}
          />
          Live data
        </div>
      )}
    </div>
  );
}
