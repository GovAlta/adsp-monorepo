import { useState, useEffect } from 'react';
import { responseError } from '../apiError';
import { apiFetch } from '../tokenHandler';
import type { SessionResponse } from '../types';

interface PlatformAdminProps {
  session: SessionResponse;
}

export function PlatformAdmin({ session }: PlatformAdminProps) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '24px' }}>
      <div>
        <h2 style={{ margin: 0, fontSize: '20px', fontWeight: 700, color: '#111827' }}>Platform Administration</h2>
        <p style={{ margin: '4px 0 0', color: '#6B7280', fontSize: '14px' }}>
          Announcements for everyone in the workspace
        </p>
      </div>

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
