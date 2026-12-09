import { useState, useEffect, useMemo } from 'react';
import { apiFetch } from '../tokenHandler';
import { fetchPerTenant, type TenantFailure } from '../tenantFetchAll';
import { useTenantConnections } from '../TenantConnectionsContext';
import { useApi } from '../useApi';
import type { SessionResponse } from '../types';

interface NotificationsViewProps {
  session: SessionResponse;
}

interface MemberTenant {
  id: string;
  name: string;
  realm: string;
  roles: string[] | null;
}

interface SubscriptionType {
  id: string;
  name: string;
  description?: string;
  tenantName?: string;
  tenantRealm?: string;
  typeCategory?: 'core' | 'custom';
}

interface SentNotification {
  id: string;
  typeId: string;
  typeName: string;
  subject: string;
  body: string;
  sentAt: string;
  recipientCount: number;
  status: 'sent' | 'failed' | 'pending';
}

const STATUS_STYLES: Record<string, { bg: string; color: string }> = {
  sent: { bg: '#D1FAE5', color: '#065F46' },
  failed: { bg: '#FEE2E2', color: '#991B1B' },
  pending: { bg: '#FEF3C7', color: '#92400E' },
};

function formatRelative(iso: string) {
  const diff = Date.now() - new Date(iso).getTime();
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  return `${Math.floor(hrs / 24)}d ago`;
}

export function NotificationsView({ session: _session }: NotificationsViewProps) {
  const [types, setTypes] = useState<SubscriptionType[]>([]);
  const [typeFailures, setTypeFailures] = useState<TenantFailure[]>([]);
  const [history, setHistory] = useState<SentNotification[]>([]);
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const [showForm, setShowForm] = useState(false);
  const [selectedType, setSelectedType] = useState('');
  const [subject, setSubject] = useState('');
  const [body, setBody] = useState('');
  const [sendError, setSendError] = useState('');
  const [sendSuccess, setSendSuccess] = useState('');
  const [tenantFilter, setTenantFilter] = useState<string>('all');
  const tenantsApi = useApi<{ tenants?: MemberTenant[] }>('/api/tenants?pageSize=1000');
  const { states } = useTenantConnections();

  const memberTenants = useMemo(
    () => (tenantsApi.data?.tenants ?? []).filter((tenant) => tenant.roles),
    [tenantsApi.data],
  );

  const refreshHistory = () =>
    fetch('/api/notifications/history')
      .then((r) => r.json())
      .then((d) => setHistory(d.notifications ?? []))
      .catch(() => {});

  useEffect(() => {
    if (tenantsApi.loading) return;
    const connected = memberTenants.filter((tenant) => states[tenant.id] === 'connected');
    let active = true;
    setLoading(true);
    Promise.all([
      Promise.all(
        connected.map((tenant) =>
          fetchPerTenant([tenant], 'notification-service', '/subscription/v1/types', async (res) => {
            const { results } = (await res.json()) as {
              results?: Array<{ id: string; name: string; description?: string }>;
            };
            return (results ?? []).map((type) => ({
              ...type,
              tenantName: tenant.name,
              tenantRealm: tenant.realm,
            }));
          }),
        ),
      ).then((outcomes) => {
        if (!active) return;
        setTypes(outcomes.flatMap((o) => o.results));
        setTypeFailures(outcomes.flatMap((o) => o.failures));
      }),
      refreshHistory(),
    ]).finally(() => active && setLoading(false));
    return () => {
      active = false;
    };
  }, [memberTenants, states, tenantsApi.loading]);

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!subject.trim() || !body.trim()) {
      setSendError('Subject and message are required.');
      return;
    }
    setSendError('');
    setSendSuccess('');
    setSending(true);
    try {
      const res = await apiFetch('/api/notifications/send', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ typeId: selectedType || null, subject: subject.trim(), body: body.trim() }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
      setSendSuccess(`Notification sent to ${data.recipientCount ?? 'all'} subscribers.`);
      setSubject('');
      setBody('');
      setSelectedType('');
      setShowForm(false);
      await refreshHistory();
    } catch (err: unknown) {
      setSendError(err instanceof Error ? err.message : 'Failed to send notification');
    } finally {
      setSending(false);
    }
  };

  // Derive unique tenants from loaded types
  const uniqueTenants = Array.from(
    new Map(
      types.filter((t) => t.tenantRealm).map((t) => [t.tenantRealm, t.tenantName ?? t.tenantRealm] as [string, string]),
    ).entries(),
  ).sort((a, b) => (a[1] ?? '').localeCompare(b[1] ?? ''));

  const filteredTypes = tenantFilter === 'all' ? types : types.filter((t) => t.tenantRealm === tenantFilter);

  const coreCount = types.filter((t) => t.typeCategory === 'core').length;
  const customCount = types.filter((t) => t.typeCategory === 'custom').length;

  const card: React.CSSProperties = {
    background: '#fff',
    borderRadius: '8px',
    border: '1px solid #e5e7eb',
    padding: '20px',
    boxShadow: '0 1px 3px rgba(0,0,0,0.06)',
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <div>
          <h2 style={{ margin: 0, fontSize: '20px', fontWeight: 700, color: '#111827' }}>Notifications</h2>
          <p style={{ margin: '4px 0 0', color: '#6B7280', fontSize: '14px' }}>
            Broadcast messages to subscribed users and view send history
          </p>
        </div>
        <button
          onClick={() => {
            setShowForm((v) => !v);
            setSendError('');
            setSendSuccess('');
          }}
          style={{
            padding: '8px 16px',
            background: '#DC2626',
            color: '#fff',
            border: 'none',
            borderRadius: '6px',
            fontWeight: 600,
            fontSize: '14px',
            cursor: 'pointer',
            display: 'flex',
            alignItems: 'center',
            gap: '6px',
          }}
        >
          📨 Send Notification
        </button>
      </div>

      {/* Compose form */}
      {showForm && (
        <div style={{ ...card, border: '2px solid #DC2626' }}>
          <h3 style={{ margin: '0 0 16px', fontSize: '15px', fontWeight: 700, color: '#111827' }}>
            Compose Notification
          </h3>
          <form onSubmit={handleSend} style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
            {types.length > 0 && (
              <div>
                <label
                  style={{ display: 'block', fontSize: '13px', fontWeight: 600, color: '#374151', marginBottom: '4px' }}
                >
                  Subscription Type (optional)
                </label>
                <select
                  value={selectedType}
                  onChange={(e) => setSelectedType(e.target.value)}
                  style={{
                    width: '100%',
                    padding: '8px 10px',
                    border: '1px solid #d1d5db',
                    borderRadius: '6px',
                    fontSize: '14px',
                  }}
                >
                  <option value="">— Broadcast to All Subscribers —</option>
                  {uniqueTenants.map(([realm, tenantLabel]) => {
                    const tenantTypes = types.filter((t) => t.tenantRealm === realm);
                    if (tenantTypes.length === 0) return null;
                    return (
                      <optgroup key={realm} label={tenantLabel}>
                        {tenantTypes.map((t) => (
                          <option key={t.id} value={t.id}>
                            {t.typeCategory === 'core' ? `⬡ ${t.name}` : t.name}
                          </option>
                        ))}
                      </optgroup>
                    );
                  })}
                  {/* Types without tenant attribution (fallback) */}
                  {types
                    .filter((t) => !t.tenantRealm)
                    .map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.name}
                      </option>
                    ))}
                </select>
              </div>
            )}
            <div>
              <label
                style={{ display: 'block', fontSize: '13px', fontWeight: 600, color: '#374151', marginBottom: '4px' }}
              >
                Subject *
              </label>
              <input
                type="text"
                value={subject}
                onChange={(e) => setSubject(e.target.value)}
                placeholder="Notification subject..."
                style={{
                  width: '100%',
                  padding: '8px 10px',
                  border: '1px solid #d1d5db',
                  borderRadius: '6px',
                  fontSize: '14px',
                  boxSizing: 'border-box',
                }}
              />
            </div>
            <div>
              <label
                style={{ display: 'block', fontSize: '13px', fontWeight: 600, color: '#374151', marginBottom: '4px' }}
              >
                Message *
              </label>
              <textarea
                value={body}
                onChange={(e) => setBody(e.target.value)}
                placeholder="Message body..."
                rows={4}
                style={{
                  width: '100%',
                  padding: '8px 10px',
                  border: '1px solid #d1d5db',
                  borderRadius: '6px',
                  fontSize: '14px',
                  resize: 'vertical',
                  boxSizing: 'border-box',
                }}
              />
            </div>
            {sendError && (
              <div
                style={{
                  padding: '10px 12px',
                  background: '#FEE2E2',
                  border: '1px solid #FECACA',
                  borderRadius: '6px',
                  color: '#991B1B',
                  fontSize: '13px',
                }}
              >
                {sendError}
              </div>
            )}
            <div style={{ display: 'flex', gap: '8px', justifyContent: 'flex-end' }}>
              <button
                type="button"
                onClick={() => setShowForm(false)}
                style={{
                  padding: '8px 16px',
                  background: 'transparent',
                  border: '1px solid #d1d5db',
                  borderRadius: '6px',
                  fontSize: '14px',
                  cursor: 'pointer',
                  color: '#374151',
                }}
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={sending}
                style={{
                  padding: '8px 20px',
                  background: sending ? '#9CA3AF' : '#DC2626',
                  color: '#fff',
                  border: 'none',
                  borderRadius: '6px',
                  fontWeight: 600,
                  fontSize: '14px',
                  cursor: sending ? 'not-allowed' : 'pointer',
                }}
              >
                {sending ? 'Sending…' : 'Send to Subscribers'}
              </button>
            </div>
          </form>
        </div>
      )}

      {sendSuccess && (
        <div
          style={{
            padding: '12px 16px',
            background: '#D1FAE5',
            border: '1px solid #6EE7B7',
            borderRadius: '6px',
            color: '#065F46',
            fontSize: '14px',
            fontWeight: 500,
          }}
        >
          ✓ {sendSuccess}
        </div>
      )}

      {typeFailures.length > 0 && (
        <div
          style={{
            padding: '12px 16px',
            background: '#FEE2E2',
            border: '1px solid #FECACA',
            borderRadius: '6px',
            color: '#991B1B',
            fontSize: '14px',
            fontWeight: 500,
          }}
        >
          Couldn't load subscription types for {typeFailures.length} tenant{typeFailures.length === 1 ? '' : 's'}.
        </div>
      )}

      {/* Subscription types grid */}
      <div style={card}>
        {/* Header row with count + summary pills */}
        <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap', marginBottom: '12px' }}>
          <h3 style={{ margin: 0, fontSize: '15px', fontWeight: 600, color: '#111827' }}>
            Subscription Types
            {tenantFilter === 'all' ? ` (${types.length})` : ` (${filteredTypes.length} of ${types.length})`}
          </h3>
          {!loading && types.length > 0 && (
            <>
              {coreCount > 0 && (
                <span
                  style={{
                    padding: '2px 8px',
                    background: '#EFF6FF',
                    color: '#1D4ED8',
                    borderRadius: '10px',
                    fontSize: '11px',
                    fontWeight: 600,
                  }}
                >
                  {coreCount} Core
                </span>
              )}
              {customCount > 0 && (
                <span
                  style={{
                    padding: '2px 8px',
                    background: '#F3F4F6',
                    color: '#374151',
                    borderRadius: '10px',
                    fontSize: '11px',
                    fontWeight: 600,
                  }}
                >
                  {customCount} Custom
                </span>
              )}
            </>
          )}
        </div>

        {/* Tenant filter bar */}
        {!loading && uniqueTenants.length > 1 && (
          <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', marginBottom: '14px' }}>
            <button
              onClick={() => setTenantFilter('all')}
              style={{
                padding: '4px 12px',
                borderRadius: '14px',
                border: `1px solid ${tenantFilter === 'all' ? '#2563EB' : '#d1d5db'}`,
                background: tenantFilter === 'all' ? '#2563EB' : 'transparent',
                color: tenantFilter === 'all' ? '#fff' : '#374151',
                fontSize: '12px',
                fontWeight: 500,
                cursor: 'pointer',
              }}
            >
              All Tenants
            </button>
            {uniqueTenants.map(([realm, name]) => (
              <button
                key={realm}
                onClick={() => setTenantFilter(tenantFilter === realm ? 'all' : realm)}
                style={{
                  padding: '4px 12px',
                  borderRadius: '14px',
                  border: `1px solid ${tenantFilter === realm ? '#2563EB' : '#d1d5db'}`,
                  background: tenantFilter === realm ? '#2563EB' : 'transparent',
                  color: tenantFilter === realm ? '#fff' : '#374151',
                  fontSize: '12px',
                  fontWeight: 500,
                  cursor: 'pointer',
                }}
              >
                {name}
              </button>
            ))}
          </div>
        )}

        {loading ? (
          <div style={{ color: '#9CA3AF', fontSize: '14px' }}>Loading…</div>
        ) : types.length === 0 ? (
          <div style={{ color: '#9CA3AF', fontSize: '14px' }}>No subscription types configured.</div>
        ) : filteredTypes.length === 0 ? (
          <div style={{ color: '#9CA3AF', fontSize: '14px' }}>No types for selected tenant.</div>
        ) : (
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(240px, 1fr))', gap: '10px' }}>
            {filteredTypes.map((t) => (
              <div
                key={t.id}
                style={{ padding: '12px', background: '#F9FAFB', borderRadius: '6px', border: '1px solid #e5e7eb' }}
              >
                {/* Top row: type category + tenant badges */}
                <div style={{ display: 'flex', gap: '5px', flexWrap: 'wrap', marginBottom: '6px' }}>
                  {t.typeCategory === 'core' ? (
                    <span
                      style={{
                        padding: '1px 7px',
                        background: '#EFF6FF',
                        color: '#1D4ED8',
                        borderRadius: '8px',
                        fontSize: '10px',
                        fontWeight: 700,
                        letterSpacing: '.03em',
                        textTransform: 'uppercase',
                      }}
                    >
                      Core
                    </span>
                  ) : (
                    <span
                      style={{
                        padding: '1px 7px',
                        background: '#F3F4F6',
                        color: '#6B7280',
                        borderRadius: '8px',
                        fontSize: '10px',
                        fontWeight: 700,
                        letterSpacing: '.03em',
                        textTransform: 'uppercase',
                      }}
                    >
                      Custom
                    </span>
                  )}
                  {t.tenantName && (
                    <span
                      style={{
                        padding: '1px 7px',
                        background: '#F0FDF4',
                        color: '#166534',
                        borderRadius: '8px',
                        fontSize: '10px',
                        fontWeight: 600,
                        maxWidth: '120px',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap',
                      }}
                      title={t.tenantName}
                    >
                      {t.tenantName}
                    </span>
                  )}
                </div>
                <div style={{ fontWeight: 600, fontSize: '13px', color: '#111827' }}>{t.name}</div>
                {t.description && (
                  <div style={{ fontSize: '12px', color: '#6B7280', marginTop: '4px' }}>{t.description}</div>
                )}
                <code
                  style={{
                    display: 'block',
                    marginTop: '6px',
                    fontSize: '11px',
                    color: '#9CA3AF',
                    background: '#F3F4F6',
                    padding: '2px 4px',
                    borderRadius: '3px',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap',
                  }}
                  title={t.id}
                >
                  {t.id}
                </code>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Send history */}
      <div style={card}>
        <h3 style={{ margin: '0 0 14px', fontSize: '15px', fontWeight: 600, color: '#111827' }}>
          Notification History
        </h3>
        {loading ? (
          <div style={{ color: '#9CA3AF', fontSize: '14px' }}>Loading…</div>
        ) : history.length === 0 ? (
          <div style={{ padding: '32px', textAlign: 'center', color: '#9CA3AF', fontSize: '14px' }}>
            No notifications sent yet. Use "Send Notification" above to broadcast to your subscribers.
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
            {history.map((n) => (
              <div
                key={n.id}
                style={{
                  padding: '14px 16px',
                  background: '#F9FAFB',
                  borderRadius: '6px',
                  border: '1px solid #e5e7eb',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                  <span style={{ fontWeight: 600, fontSize: '14px', color: '#111827' }}>{n.subject}</span>
                  <span
                    style={{
                      padding: '2px 8px',
                      borderRadius: '12px',
                      fontSize: '11px',
                      fontWeight: 600,
                      ...(STATUS_STYLES[n.status] ?? STATUS_STYLES['sent']),
                    }}
                  >
                    {n.status}
                  </span>
                  {n.typeName && (
                    <span
                      style={{
                        padding: '2px 8px',
                        borderRadius: '12px',
                        fontSize: '11px',
                        background: '#EFF6FF',
                        color: '#1D4ED8',
                      }}
                    >
                      {n.typeName}
                    </span>
                  )}
                </div>
                <div style={{ fontSize: '13px', color: '#6B7280', marginTop: '4px' }}>{n.body}</div>
                <div style={{ fontSize: '11px', color: '#9CA3AF', marginTop: '6px' }}>
                  {n.recipientCount} recipients · {formatRelative(n.sentAt)}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
