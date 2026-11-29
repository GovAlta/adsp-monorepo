import { useState, useEffect } from 'react';
import { MOCK_FEEDBACK } from '../mockData';
import type { DataSource } from '../DataSourceContext';

interface FeedbackProps {
  source?: DataSource;
}

type StatusFilter = 'all' | 'new' | 'reviewed' | 'resolved';

interface FeedbackItem {
  id: string;
  tenant: string;
  tenantName?: string;
  service: string;
  rating: number;
  ratingLabel?: string;
  comment: string;
  status: string;
  submittedBy: string;
  submittedAt: string;
  view?: string;
  includesComment?: boolean;
  includesTechnicalIssue?: boolean;
}

interface FeedbackApiResponse {
  feedback: FeedbackItem[];
  total: number;
  averageRating: number;
  source?: string;
}

const STATUS_STYLES: Record<string, { bg: string; color: string }> = {
  new: { bg: '#DBEAFE', color: '#1D4ED8' },
  reviewed: { bg: '#FEF3C7', color: '#92400E' },
  resolved: { bg: '#D1FAE5', color: '#065F46' },
  actioned: { bg: '#D1FAE5', color: '#065F46' },
};

function StarRating({ rating }: { rating: number }) {
  return (
    <div style={{ display: 'flex', gap: '2px' }}>
      {[1, 2, 3, 4, 5].map((s) => (
        <span key={s} style={{ color: s <= rating ? '#F4A82E' : '#D1D5DB', fontSize: '14px' }}>
          ★
        </span>
      ))}
    </div>
  );
}

export function Feedback({ source = 'fake' }: FeedbackProps) {
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [minRating, setMinRating] = useState(0);

  const [items, setItems] = useState<FeedbackItem[]>([]);
  const [avgRating, setAvgRating] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (source === 'real') {
      setLoading(true);
      setError(null);
      const params = new URLSearchParams({ source: 'real', top: '50' });
      if (minRating > 0) params.set('minRating', String(minRating));
      fetch(`/api/feedback?${params}`)
        .then((r) => {
          if (!r.ok)
            return r.json().then((e) => {
              throw new Error(e.error || `HTTP ${r.status}`);
            });
          return r.json();
        })
        .then((data: FeedbackApiResponse) => {
          setItems(data.feedback ?? []);
          setAvgRating(data.averageRating ?? 0);
        })
        .catch((e: Error) => setError(e.message))
        .finally(() => setLoading(false));
    } else {
      setItems(MOCK_FEEDBACK as unknown as FeedbackItem[]);
      setAvgRating(MOCK_FEEDBACK.reduce((s, f) => s + f.rating, 0) / MOCK_FEEDBACK.length);
      setError(null);
    }
  }, [source, minRating]);

  const displayItems = source === 'real' ? items : (MOCK_FEEDBACK as unknown as FeedbackItem[]);

  const filtered = displayItems.filter((f) => {
    const matchStatus = statusFilter === 'all' || f.status === statusFilter;
    const matchRating = f.rating >= minRating;
    return matchStatus && matchRating;
  });

  const computedAvg =
    source === 'real' ? avgRating : MOCK_FEEDBACK.reduce((s, f) => s + f.rating, 0) / MOCK_FEEDBACK.length;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
      <div>
        <h2 style={{ margin: 0, fontSize: '20px', fontWeight: 700, color: '#111827' }}>
          Feedback{' '}
          {source === 'real' ? (
            <span style={{ fontSize: '13px', fontWeight: 500, color: '#10B981', marginLeft: '8px' }}>● Live</span>
          ) : (
            <span style={{ fontSize: '13px', fontWeight: 500, color: '#D97706', marginLeft: '8px' }}>● Demo</span>
          )}
        </h2>
        <p style={{ margin: '4px 0 0', color: '#6B7280', fontSize: '14px' }}>
          {loading ? 'Loading…' : error ? 'Error loading' : 'Submissions from tenants across the platform'}
        </p>
      </div>

      {error && (
        <div
          style={{
            padding: '12px 16px',
            background: '#FEF2F2',
            border: '1px solid #FECACA',
            borderRadius: '8px',
            color: '#991B1B',
            fontSize: '13px',
          }}
        >
          Failed to load feedback: {error}
        </div>
      )}

      {/* Summary */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(160px, 1fr))', gap: '12px' }}>
        {[
          { label: 'Total Submissions', value: displayItems.length, color: '#0070C4' },
          { label: 'Avg Rating', value: `${computedAvg.toFixed(1)} ★`, color: '#F4A82E' },
          {
            label: 'With Comments',
            value:
              source === 'real'
                ? items.filter((f) => f.includesComment).length
                : displayItems.filter((f) => f.comment).length,
            color: '#1D4ED8',
          },
          {
            label: 'Technical Issues',
            value: source === 'real' ? items.filter((f) => f.includesTechnicalIssue).length : 0,
            color: '#DC2626',
          },
        ].map((s) => (
          <div
            key={s.label}
            style={{ background: '#fff', padding: '16px', borderRadius: '8px', border: '1px solid #e5e7eb' }}
          >
            <div style={{ fontSize: '24px', fontWeight: 700, color: s.color }}>{s.value}</div>
            <div style={{ fontSize: '12px', color: '#6B7280', marginTop: '4px' }}>{s.label}</div>
          </div>
        ))}
      </div>

      {/* Filters */}
      <div style={{ display: 'flex', gap: '12px', alignItems: 'center', flexWrap: 'wrap' }}>
        {source !== 'real' && (
          <div style={{ display: 'flex', border: '1px solid #d1d5db', borderRadius: '8px', overflow: 'hidden' }}>
            {(['all', 'new', 'reviewed', 'resolved'] as StatusFilter[]).map((s, i, arr) => (
              <button
                key={s}
                onClick={() => setStatusFilter(s)}
                style={{
                  padding: '7px 14px',
                  background: statusFilter === s ? '#0070C4' : '#fff',
                  color: statusFilter === s ? '#fff' : '#374151',
                  border: 'none',
                  borderRight: i < arr.length - 1 ? '1px solid #d1d5db' : 'none',
                  fontSize: '13px',
                  fontWeight: 500,
                  cursor: 'pointer',
                }}
              >
                {s.charAt(0).toUpperCase() + s.slice(1)}
              </button>
            ))}
          </div>
        )}
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
          <span style={{ fontSize: '13px', color: '#374151' }}>Min rating:</span>
          {[0, 3, 4, 5].map((r) => (
            <button
              key={r}
              onClick={() => setMinRating(r)}
              style={{
                padding: '5px 10px',
                background: minRating === r ? '#0070C4' : '#fff',
                color: minRating === r ? '#fff' : '#374151',
                border: '1px solid #d1d5db',
                borderRadius: '6px',
                fontSize: '12px',
                cursor: 'pointer',
              }}
            >
              {r === 0 ? 'All' : `${r}★+`}
            </button>
          ))}
        </div>
      </div>

      {/* Feedback cards */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
        {loading ? (
          <div
            style={{
              textAlign: 'center',
              padding: '40px',
              color: '#6B7280',
              background: '#fff',
              borderRadius: '8px',
              border: '1px solid #e5e7eb',
            }}
          >
            Loading live feedback…
          </div>
        ) : (
          filtered.map((item) => {
            const st = STATUS_STYLES[item.status] ?? STATUS_STYLES['new'];
            const displayTenant = item.tenantName ?? item.tenant ?? '—';
            const displayService = item.view ?? item.service ?? '—';
            return (
              <div
                key={item.id}
                style={{
                  background: '#fff',
                  borderRadius: '8px',
                  border: '1px solid #e5e7eb',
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
                      {displayTenant}
                    </span>
                    {displayService && (
                      <span
                        style={{
                          padding: '2px 10px',
                          background: '#f3f4f6',
                          color: '#6B7280',
                          borderRadius: '12px',
                          fontSize: '12px',
                        }}
                      >
                        {displayService}
                      </span>
                    )}
                    <StarRating rating={item.rating} />
                    {item.ratingLabel && <span style={{ fontSize: '12px', color: '#6B7280' }}>{item.ratingLabel}</span>}
                  </div>
                  <span
                    style={{
                      padding: '3px 10px',
                      borderRadius: '12px',
                      fontSize: '12px',
                      fontWeight: 600,
                      background: st.bg,
                      color: st.color,
                      flexShrink: 0,
                    }}
                  >
                    {item.status}
                  </span>
                </div>
                {item.comment && (
                  <p style={{ margin: '0 0 12px', fontSize: '14px', color: '#374151', lineHeight: 1.6 }}>
                    "{item.comment}"
                  </p>
                )}
                <div style={{ fontSize: '12px', color: '#9CA3AF' }}>
                  {item.submittedBy && (
                    <>
                      <strong style={{ color: '#6B7280' }}>{item.submittedBy}</strong> ·{' '}
                    </>
                  )}
                  {new Date(item.submittedAt).toLocaleDateString('en-CA', {
                    year: 'numeric',
                    month: 'short',
                    day: 'numeric',
                  })}
                </div>
              </div>
            );
          })
        )}
        {!loading && filtered.length === 0 && (
          <div
            style={{
              textAlign: 'center',
              padding: '40px',
              color: '#6B7280',
              background: '#fff',
              borderRadius: '8px',
              border: '1px solid #e5e7eb',
            }}
          >
            No feedback matches your filters
          </div>
        )}
      </div>

      {source === 'real' && !loading && items.length > 0 && (
        <div style={{ fontSize: '11px', color: '#9CA3AF', display: 'flex', alignItems: 'center', gap: '6px' }}>
          <span
            style={{ width: '6px', height: '6px', borderRadius: '50%', background: '#10B981', display: 'inline-block' }}
          />
          Live · feedback-service.adsp-dev.gov.ab.ca
        </div>
      )}
    </div>
  );
}
