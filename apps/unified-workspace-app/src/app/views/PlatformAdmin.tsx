import { useState, useEffect } from 'react';
import { responseError } from '../apiError';
import { MOCK_PLATFORM_SERVICES, MOCK_TENANTS } from '../mockData';
import { apiFetch } from '../tokenHandler';
import type { SessionResponse } from '../types';

function MiniSparkline({ data, color = '#0070C4' }: { data: number[]; color?: string }) {
  const max = Math.max(...data, 1);
  const w = 100;
  const h = 36;
  const pts = data.map((v, i) => `${(i / (data.length - 1)) * w},${h - (v / max) * h}`).join(' ');
  return (
    <svg width={w} height={h} style={{ display: 'block' }}>
      <defs>
        <linearGradient id="sg" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={color} stopOpacity="0.2" />
          <stop offset="100%" stopColor={color} stopOpacity="0" />
        </linearGradient>
      </defs>
      <polygon points={`0,${h} ${pts} ${w},${h}`} fill="url(#sg)" />
      <polyline points={pts} fill="none" stroke={color} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

const API_VOLUME = [12400, 13200, 12800, 14100, 13900, 14800, 15200, 14600, 15800, 16200, 15900, 17100, 16800, 17500];
const TOP_TENANTS = [
  { name: 'Health Link Alberta', events: 4820, services: 6 },
  { name: 'Land Titles', events: 4150, services: 7 },
  { name: 'Municipal Connect', events: 3200, services: 4 },
  { name: 'Revenue Services', events: 2100, services: 3 },
  { name: 'Seniors and Care Facilities', events: 980, services: 2 },
];

interface PlatformAdminProps {
  session: SessionResponse;
}

interface PlatformUsers {
  admins: string[];
  operators: string[];
}

export function PlatformAdmin({ session }: PlatformAdminProps) {
  const [platformUsers, setPlatformUsers] = useState<PlatformUsers | null>(null);
  const [usersLoading, setUsersLoading] = useState(false);

  useEffect(() => {
    if (session.platformRole === 'admin') {
      setUsersLoading(true);
      fetch('/api/admin/platform-users')
        .then((r) => r.json())
        .then((d) => setPlatformUsers(d as PlatformUsers))
        .catch(() => setPlatformUsers({ admins: [], operators: [] }))
        .finally(() => setUsersLoading(false));
    }
  }, [session.platformRole]);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '24px' }}>
      <div>
        <h2 style={{ margin: 0, fontSize: '20px', fontWeight: 700, color: '#111827' }}>Platform Administration</h2>
        <p style={{ margin: '4px 0 0', color: '#6B7280', fontSize: '14px' }}>
          Operator view — cross-tenant platform metrics and health
        </p>
      </div>

      {/* Key metrics */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(200px, 1fr))', gap: '16px' }}>
        {[
          { label: 'Total Tenants', value: 31, sub: '28 active (30d)', color: '#0070C4', icon: '🏢' },
          { label: 'Platform Services', value: 9, sub: 'All operational', color: '#21A450', icon: '⚙️' },
          { label: 'Avg Services / Tenant', value: '6.7', sub: 'Up from 6.1 (90d)', color: '#7C3AED', icon: '📊' },
          { label: 'Platform Uptime', value: '99.9%', sub: 'Last 30 days', color: '#D97706', icon: '✅' },
        ].map((m) => (
          <div
            key={m.label}
            style={{
              background: '#fff',
              borderRadius: '8px',
              padding: '20px',
              border: '1px solid #e5e7eb',
              boxShadow: '0 1px 3px rgba(0,0,0,0.06)',
            }}
          >
            <div
              style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}
            >
              <span style={{ fontSize: '13px', color: '#6B7280', fontWeight: 500 }}>{m.label}</span>
              <span
                style={{
                  width: '32px',
                  height: '32px',
                  borderRadius: '8px',
                  background: `${m.color}18`,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  fontSize: '16px',
                }}
              >
                {m.icon}
              </span>
            </div>
            <div style={{ fontSize: '28px', fontWeight: 700, color: '#111827', lineHeight: 1 }}>{m.value}</div>
            <div style={{ fontSize: '12px', color: '#9CA3AF', marginTop: '4px' }}>{m.sub}</div>
          </div>
        ))}
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '16px' }}>
        {/* Service adoption bars */}
        <div
          style={{
            background: '#fff',
            borderRadius: '8px',
            border: '1px solid #e5e7eb',
            padding: '20px',
            boxShadow: '0 1px 3px rgba(0,0,0,0.06)',
          }}
        >
          <h3 style={{ margin: '0 0 16px', fontSize: '15px', fontWeight: 600, color: '#111827' }}>Service Adoption</h3>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
            {MOCK_PLATFORM_SERVICES.map((svc) => {
              const errorRate = Math.random() * 2;
              const barColor =
                svc.adoptionPercent >= 80 ? '#21A450' : svc.adoptionPercent >= 50 ? '#0070C4' : '#F4A82E';
              return (
                <div key={svc.id}>
                  <div
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      fontSize: '12px',
                      color: '#374151',
                      marginBottom: '3px',
                    }}
                  >
                    <span style={{ fontWeight: 500 }}>{svc.name}</span>
                    <span style={{ display: 'flex', gap: '8px' }}>
                      <span style={{ color: barColor, fontWeight: 600 }}>{svc.adoptionPercent}%</span>
                      {errorRate > 1 && (
                        <span style={{ color: '#E0291D', fontSize: '11px' }}>{errorRate.toFixed(1)}% err</span>
                      )}
                    </span>
                  </div>
                  <div style={{ height: '6px', background: '#f3f4f6', borderRadius: '3px', overflow: 'hidden' }}>
                    <div
                      style={{
                        height: '100%',
                        width: `${svc.adoptionPercent}%`,
                        background: barColor,
                        borderRadius: '3px',
                        transition: 'width 0.5s ease',
                      }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Top tenants by activity */}
        <div
          style={{
            background: '#fff',
            borderRadius: '8px',
            border: '1px solid #e5e7eb',
            padding: '20px',
            boxShadow: '0 1px 3px rgba(0,0,0,0.06)',
          }}
        >
          <h3 style={{ margin: '0 0 16px', fontSize: '15px', fontWeight: 600, color: '#111827' }}>
            Top Tenants by Activity (30d)
          </h3>
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '13px' }}>
            <thead>
              <tr style={{ borderBottom: '1px solid #f3f4f6' }}>
                <th
                  style={{ padding: '6px 0', textAlign: 'left', fontSize: '11px', fontWeight: 600, color: '#9CA3AF' }}
                >
                  TENANT
                </th>
                <th
                  style={{ padding: '6px 0', textAlign: 'right', fontSize: '11px', fontWeight: 600, color: '#9CA3AF' }}
                >
                  EVENTS
                </th>
                <th
                  style={{ padding: '6px 0', textAlign: 'right', fontSize: '11px', fontWeight: 600, color: '#9CA3AF' }}
                >
                  SERVICES
                </th>
              </tr>
            </thead>
            <tbody>
              {TOP_TENANTS.map((t, i) => (
                <tr key={t.name} style={{ borderBottom: i < TOP_TENANTS.length - 1 ? '1px solid #f9fafb' : 'none' }}>
                  <td style={{ padding: '10px 0', color: '#374151', fontWeight: 500 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                      <span
                        style={{
                          width: '20px',
                          height: '20px',
                          borderRadius: '50%',
                          background: '#E8F2FA',
                          color: '#0070C4',
                          display: 'inline-flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          fontSize: '10px',
                          fontWeight: 700,
                          flexShrink: 0,
                        }}
                      >
                        {i + 1}
                      </span>
                      {t.name}
                    </div>
                  </td>
                  <td style={{ padding: '10px 0', textAlign: 'right', color: '#111827', fontWeight: 600 }}>
                    {t.events.toLocaleString()}
                  </td>
                  <td style={{ padding: '10px 0', textAlign: 'right', color: '#6B7280' }}>{t.services}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* API request volume sparkline */}
      <div
        style={{
          background: '#fff',
          borderRadius: '8px',
          border: '1px solid #e5e7eb',
          padding: '20px',
          boxShadow: '0 1px 3px rgba(0,0,0,0.06)',
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px' }}>
          <h3 style={{ margin: 0, fontSize: '15px', fontWeight: 600, color: '#111827' }}>API Request Volume (14d)</h3>
          <span style={{ fontSize: '13px', color: '#21A450', fontWeight: 600 }}>↑ 12% vs prior period</span>
        </div>
        <div style={{ display: 'flex', alignItems: 'flex-end', gap: '1px', height: '80px' }}>
          {API_VOLUME.map((v, i) => {
            const max = Math.max(...API_VOLUME);
            const h = Math.round((v / max) * 80);
            return (
              <div
                key={i}
                style={{
                  flex: 1,
                  background: '#0070C4',
                  height: `${h}px`,
                  borderRadius: '2px 2px 0 0',
                  opacity: 0.7 + (i / API_VOLUME.length) * 0.3,
                }}
                title={`${v.toLocaleString()} requests`}
              />
            );
          })}
        </div>
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            fontSize: '11px',
            color: '#9CA3AF',
            marginTop: '4px',
          }}
        >
          <span>14 days ago</span>
          <span>Today</span>
        </div>
      </div>

      {/* Quick actions */}
      <div
        style={{
          background: '#fff',
          borderRadius: '8px',
          border: '1px solid #e5e7eb',
          padding: '20px',
          boxShadow: '0 1px 3px rgba(0,0,0,0.06)',
        }}
      >
        <h3 style={{ margin: '0 0 16px', fontSize: '15px', fontWeight: 600, color: '#111827' }}>
          Operator Quick Actions
        </h3>
        <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
          {[
            'View all tenants',
            'Create tenant',
            'Configure service',
            'View platform logs',
            'Export metrics report',
            'Manage platform roles',
          ].map((action) => (
            <button
              key={action}
              style={{
                padding: '8px 16px',
                border: '1px solid #d1d5db',
                borderRadius: '6px',
                background: '#fff',
                color: '#374151',
                fontSize: '13px',
                cursor: 'pointer',
                fontWeight: 500,
              }}
            >
              {action}
            </button>
          ))}
        </div>
      </div>

      {/* Platform Team — admins and operators from OpenShift RBAC */}
      <div
        style={{
          background: '#fff',
          borderRadius: '8px',
          border: '1px solid #e5e7eb',
          padding: '20px',
          boxShadow: '0 1px 3px rgba(0,0,0,0.06)',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '16px' }}>
          <h3 style={{ margin: 0, fontSize: '15px', fontWeight: 600, color: '#111827' }}>Platform Team</h3>
          <span style={{ fontSize: '12px', color: '#9CA3AF' }}>OpenShift RBAC</span>
        </div>

        {usersLoading ? (
          <div style={{ color: '#9CA3AF', fontSize: '13px' }}>Loading platform users…</div>
        ) : !platformUsers ? (
          <div style={{ color: '#9CA3AF', fontSize: '13px' }}>
            Unavailable — requires Platform Admin or Operator access
          </div>
        ) : (
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '16px' }}>
            {/* Platform Admins */}
            <div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '10px' }}>
                <span
                  style={{
                    padding: '2px 8px',
                    borderRadius: '10px',
                    fontSize: '11px',
                    fontWeight: 700,
                    background: '#DBEAFE',
                    color: '#1D4ED8',
                  }}
                >
                  Platform Admin
                </span>
                <span style={{ fontSize: '12px', color: '#9CA3AF' }}>ClusterRole: admin</span>
              </div>
              {platformUsers.admins.length === 0 ? (
                <div style={{ fontSize: '13px', color: '#9CA3AF' }}>None found</div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                  {platformUsers.admins.map((email) => (
                    <div
                      key={email}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: '10px',
                        padding: '8px 12px',
                        background: '#F8FAFC',
                        borderRadius: '6px',
                        border: '1px solid #e5e7eb',
                      }}
                    >
                      <span
                        style={{
                          width: '28px',
                          height: '28px',
                          borderRadius: '50%',
                          background: '#DBEAFE',
                          color: '#1D4ED8',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          fontSize: '11px',
                          fontWeight: 700,
                          flexShrink: 0,
                        }}
                      >
                        {email[0].toUpperCase()}
                      </span>
                      <span style={{ fontSize: '13px', color: '#374151' }}>{email}</span>
                      {email.toLowerCase() === session.user?.email?.toLowerCase() && (
                        <span style={{ fontSize: '11px', color: '#6B7280', marginLeft: 'auto' }}>you</span>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Platform Operators */}
            <div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '10px' }}>
                <span
                  style={{
                    padding: '2px 8px',
                    borderRadius: '10px',
                    fontSize: '11px',
                    fontWeight: 700,
                    background: '#FEF3C7',
                    color: '#92400E',
                  }}
                >
                  Platform Operator
                </span>
                <span style={{ fontSize: '12px', color: '#9CA3AF' }}>ClusterRole: edit / view</span>
              </div>
              {platformUsers.operators.length === 0 ? (
                <div style={{ fontSize: '13px', color: '#9CA3AF' }}>None found</div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                  {platformUsers.operators.map((email) => (
                    <div
                      key={email}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: '10px',
                        padding: '8px 12px',
                        background: '#F8FAFC',
                        borderRadius: '6px',
                        border: '1px solid #e5e7eb',
                      }}
                    >
                      <span
                        style={{
                          width: '28px',
                          height: '28px',
                          borderRadius: '50%',
                          background: '#FEF3C7',
                          color: '#92400E',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          fontSize: '11px',
                          fontWeight: 700,
                          flexShrink: 0,
                        }}
                      >
                        {email[0].toUpperCase()}
                      </span>
                      <span style={{ fontSize: '13px', color: '#374151' }}>{email}</span>
                      {email.toLowerCase() === session.user?.email?.toLowerCase() && (
                        <span style={{ fontSize: '11px', color: '#6B7280', marginLeft: 'auto' }}>you</span>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Announcements Management — CRUD visible to Platform Admin / Operator */}
      {(session.platformRole === 'admin' || session.platformRole === 'operator') && <AnnouncementsManager />}
    </div>
  );
}

interface Announcement {
  id: string;
  title: string;
  body: string;
  priority: 'info' | 'warning' | 'critical';
  createdAt: string;
  author: string;
}

const PRIORITY_STYLES: Record<string, { bg: string; border: string; badge: string; badgeText: string; label: string }> =
  {
    info: { bg: '#EFF6FF', border: '#3B82F6', badge: '#DBEAFE', badgeText: '#1D4ED8', label: 'Info' },
    warning: { bg: '#FFFBEB', border: '#F59E0B', badge: '#FEF3C7', badgeText: '#92400E', label: 'Warning' },
    critical: { bg: '#FFF5F5', border: '#EF4444', badge: '#FEE2E2', badgeText: '#991B1B', label: 'Critical' },
  };

function AnnouncementsManager() {
  const [items, setItems] = useState<Announcement[]>([]);
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState<Announcement | null>(null);
  const [creating, setCreating] = useState(false);
  const [form, setForm] = useState({ title: '', body: '', priority: 'info' as Announcement['priority'] });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = () => {
    setLoading(true);
    fetch('/api/announcements')
      .then(async (r) => {
        if (!r.ok) throw new Error(await responseError(r));
        return r.json();
      })
      .then((d) => setItems(d.announcements ?? []))
      .catch((e: Error) => setError(e.message))
      .finally(() => setLoading(false));
  };

  useEffect(load, []);

  const openCreate = () => {
    setForm({ title: '', body: '', priority: 'info' });
    setEditing(null);
    setCreating(true);
    setError(null);
  };

  const openEdit = (a: Announcement) => {
    setForm({ title: a.title, body: a.body, priority: a.priority });
    setEditing(a);
    setCreating(true);
    setError(null);
  };

  const cancel = () => {
    setCreating(false);
    setEditing(null);
    setError(null);
  };

  const save = async () => {
    if (!form.title.trim() || !form.body.trim()) {
      setError('Title and body are required.');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const url = editing ? `/api/announcements/${editing.id}` : '/api/announcements';
      const method = editing ? 'PUT' : 'POST';
      const payload = { title: form.title, body: form.body, priority: form.priority };
      const res = await apiFetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      if (!res.ok) {
        throw new Error(await responseError(res));
      }
      cancel();
      load();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const remove = async (id: string) => {
    if (!window.confirm('Delete this announcement?')) return;
    setError(null);
    try {
      const res = await apiFetch(`/api/announcements/${id}`, { method: 'DELETE' });
      if (!res.ok) throw new Error(await responseError(res));
    } catch (e) {
      setError((e as Error).message);
    }
    load();
  };

  const inputStyle: React.CSSProperties = {
    width: '100%',
    padding: '8px 10px',
    border: '1px solid #d1d5db',
    borderRadius: '6px',
    fontSize: '13px',
    fontFamily: 'inherit',
    background: '#fff',
    color: '#111827',
    boxSizing: 'border-box',
  };

  return (
    <div
      style={{
        background: '#fff',
        borderRadius: '8px',
        border: '1px solid #e5e7eb',
        padding: '20px',
        boxShadow: '0 1px 3px rgba(0,0,0,0.06)',
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '16px' }}>
        <div>
          <h3 style={{ margin: 0, fontSize: '15px', fontWeight: 600, color: '#111827' }}>Announcements</h3>
          <p style={{ margin: '2px 0 0', fontSize: '12px', color: '#9CA3AF' }}>
            Shown to all users on the Overview page
          </p>
        </div>
        {!creating && (
          <button
            onClick={openCreate}
            style={{
              padding: '7px 14px',
              background: '#0070C4',
              color: '#fff',
              border: 'none',
              borderRadius: '6px',
              fontSize: '13px',
              fontWeight: 600,
              cursor: 'pointer',
            }}
          >
            + New Announcement
          </button>
        )}
      </div>

      {!creating && error && <div style={{ color: '#991B1B', fontSize: '12px', marginBottom: '12px' }}>{error}</div>}

      {/* Create / Edit form */}
      {creating && (
        <div
          style={{
            marginBottom: '16px',
            padding: '16px',
            background: '#F9FAFB',
            border: '1px solid #e5e7eb',
            borderRadius: '8px',
          }}
        >
          <div style={{ fontWeight: 600, fontSize: '13px', color: '#374151', marginBottom: '12px' }}>
            {editing ? 'Edit Announcement' : 'New Announcement'}
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
            <div>
              <label
                style={{ display: 'block', fontSize: '12px', fontWeight: 600, color: '#374151', marginBottom: '4px' }}
              >
                Title
              </label>
              <input
                style={inputStyle}
                value={form.title}
                onChange={(e) => setForm((f) => ({ ...f, title: e.target.value }))}
                placeholder="Announcement title"
              />
            </div>
            <div>
              <label
                style={{ display: 'block', fontSize: '12px', fontWeight: 600, color: '#374151', marginBottom: '4px' }}
              >
                Body
              </label>
              <textarea
                style={{ ...inputStyle, minHeight: '90px', resize: 'vertical' }}
                value={form.body}
                onChange={(e) => setForm((f) => ({ ...f, body: e.target.value }))}
                placeholder="Announcement details…"
              />
            </div>
            <div>
              <label
                style={{ display: 'block', fontSize: '12px', fontWeight: 600, color: '#374151', marginBottom: '4px' }}
              >
                Priority
              </label>
              <select
                style={{ ...inputStyle, width: 'auto' }}
                value={form.priority}
                onChange={(e) => setForm((f) => ({ ...f, priority: e.target.value as Announcement['priority'] }))}
              >
                <option value="info">Info</option>
                <option value="warning">Warning</option>
                <option value="critical">Critical</option>
              </select>
            </div>
            {error && <div style={{ color: '#991B1B', fontSize: '12px' }}>{error}</div>}
            <div style={{ display: 'flex', gap: '8px' }}>
              <button
                onClick={save}
                disabled={saving}
                style={{
                  padding: '7px 16px',
                  background: '#0070C4',
                  color: '#fff',
                  border: 'none',
                  borderRadius: '6px',
                  fontSize: '13px',
                  fontWeight: 600,
                  cursor: saving ? 'default' : 'pointer',
                  opacity: saving ? 0.7 : 1,
                }}
              >
                {saving ? 'Saving…' : editing ? 'Save Changes' : 'Create'}
              </button>
              <button
                onClick={cancel}
                style={{
                  padding: '7px 14px',
                  background: 'transparent',
                  color: '#374151',
                  border: '1px solid #d1d5db',
                  borderRadius: '6px',
                  fontSize: '13px',
                  cursor: 'pointer',
                }}
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}

      {/* List */}
      {loading ? (
        <div style={{ color: '#9CA3AF', fontSize: '13px' }}>Loading…</div>
      ) : items.length === 0 ? (
        <div style={{ color: '#9CA3AF', fontSize: '13px', textAlign: 'center', padding: '24px' }}>
          No announcements. Create one above.
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
          {items.map((a) => {
            const s = PRIORITY_STYLES[a.priority] ?? PRIORITY_STYLES['info'];
            return (
              <div
                key={a.id}
                style={{
                  padding: '12px 14px',
                  background: s.bg,
                  borderLeft: `4px solid ${s.border}`,
                  borderRadius: '6px',
                  display: 'flex',
                  alignItems: 'flex-start',
                  gap: '12px',
                }}
              >
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div
                    style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '4px', flexWrap: 'wrap' }}
                  >
                    <span style={{ fontWeight: 600, fontSize: '13px', color: '#111827' }}>{a.title}</span>
                    <span
                      style={{
                        padding: '1px 7px',
                        borderRadius: '8px',
                        fontSize: '11px',
                        fontWeight: 700,
                        background: s.badge,
                        color: s.badgeText,
                      }}
                    >
                      {s.label}
                    </span>
                  </div>
                  <div style={{ fontSize: '12px', color: '#6B7280', whiteSpace: 'pre-wrap', marginBottom: '6px' }}>
                    {a.body.length > 120 ? `${a.body.slice(0, 120)}…` : a.body}
                  </div>
                  <div style={{ fontSize: '11px', color: '#9CA3AF' }}>
                    by {a.author} ·{' '}
                    {new Date(a.createdAt).toLocaleDateString('en-CA', {
                      month: 'short',
                      day: 'numeric',
                      year: 'numeric',
                    })}
                  </div>
                </div>
                <div style={{ display: 'flex', gap: '6px', flexShrink: 0 }}>
                  <button
                    onClick={() => openEdit(a)}
                    style={{
                      padding: '4px 10px',
                      border: '1px solid #d1d5db',
                      borderRadius: '5px',
                      background: '#fff',
                      fontSize: '12px',
                      cursor: 'pointer',
                      color: '#374151',
                    }}
                  >
                    Edit
                  </button>
                  <button
                    onClick={() => remove(a.id)}
                    style={{
                      padding: '4px 10px',
                      border: '1px solid #FECACA',
                      borderRadius: '5px',
                      background: '#FEF2F2',
                      fontSize: '12px',
                      cursor: 'pointer',
                      color: '#991B1B',
                    }}
                  >
                    Delete
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
