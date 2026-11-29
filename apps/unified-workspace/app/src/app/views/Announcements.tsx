import { useState, useEffect, useCallback } from 'react';
import type { SessionResponse } from '../types';

interface Announcement {
  id: string;
  title: string;
  body: string;
  priority: 'info' | 'warning' | 'critical';
  createdAt: string;
  author: string;
}

interface AnnouncementsProps {
  session: SessionResponse;
}

const PRIORITY_STYLES: Record<string, { bg: string; color: string; border: string }> = {
  info: { bg: '#DBEAFE', color: '#1D4ED8', border: '#3B82F6' },
  warning: { bg: '#FEF3C7', color: '#92400E', border: '#F59E0B' },
  critical: { bg: '#FEE2E2', color: '#991B1B', border: '#EF4444' },
};

function formatDate(iso: string) {
  return new Date(iso).toLocaleString('en-CA', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}

export function Announcements({ session }: AnnouncementsProps) {
  const [items, setItems] = useState<Announcement[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [form, setForm] = useState({ title: '', body: '', priority: 'info' as 'info' | 'warning' | 'critical' });

  const isOperator = session.platformRoles?.includes('platform:operator') ?? false;

  const fetchAll = useCallback(() => {
    setLoading(true);
    setError(null);
    fetch('/api/announcements')
      .then((r) => {
        if (!r.ok)
          return r.json().then((e) => {
            throw new Error(e.error || `HTTP ${r.status}`);
          });
        return r.json();
      })
      .then((d) => setItems(d.announcements ?? []))
      .catch((e: Error) => setError(e.message))
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    fetchAll();
  }, [fetchAll]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      const r = await fetch('/api/announcements', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(form),
      });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      setForm({ title: '', body: '', priority: 'info' });
      setCreating(false);
      fetchAll();
    } catch (e: unknown) {
      setError((e as Error).message);
    } finally {
      setSubmitting(false);
    }
  };

  const handleDelete = async (id: string) => {
    await fetch(`/api/announcements/${id}`, { method: 'DELETE' });
    fetchAll();
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <div>
          <h2 style={{ margin: 0, fontSize: '20px', fontWeight: 700, color: '#111827' }}>Announcements</h2>
          <p style={{ margin: '4px 0 0', color: '#6B7280', fontSize: '14px' }}>
            {loading ? 'Loading…' : `${items.length} platform announcement${items.length !== 1 ? 's' : ''}`}
          </p>
        </div>
        {isOperator && (
          <button
            onClick={() => setCreating((v) => !v)}
            style={{
              padding: '8px 16px',
              background: creating ? '#f3f4f6' : '#0070C4',
              color: creating ? '#374151' : '#fff',
              border: creating ? '1px solid #d1d5db' : 'none',
              borderRadius: '8px',
              fontSize: '13px',
              fontWeight: 600,
              cursor: 'pointer',
            }}
          >
            {creating ? '✕ Cancel' : '+ New Announcement'}
          </button>
        )}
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
          {error}
        </div>
      )}

      {creating && (
        <form
          onSubmit={handleCreate}
          style={{
            background: '#fff',
            border: '1px solid #e5e7eb',
            borderRadius: '12px',
            padding: '24px',
            boxShadow: '0 1px 3px rgba(0,0,0,0.06)',
            display: 'flex',
            flexDirection: 'column',
            gap: '16px',
          }}
        >
          <h3 style={{ margin: 0, fontSize: '15px', fontWeight: 600, color: '#111827' }}>New Announcement</h3>
          <div style={{ display: 'flex', gap: '12px', flexWrap: 'wrap' }}>
            <div style={{ flex: 1, minWidth: '200px' }}>
              <label
                style={{ display: 'block', fontSize: '12px', fontWeight: 600, color: '#374151', marginBottom: '6px' }}
              >
                Title
              </label>
              <input
                required
                value={form.title}
                onChange={(e) => setForm((f) => ({ ...f, title: e.target.value }))}
                placeholder="Announcement title"
                style={{
                  width: '100%',
                  padding: '8px 12px',
                  border: '1px solid #d1d5db',
                  borderRadius: '8px',
                  fontSize: '14px',
                  outline: 'none',
                  boxSizing: 'border-box',
                }}
              />
            </div>
            <div>
              <label
                style={{ display: 'block', fontSize: '12px', fontWeight: 600, color: '#374151', marginBottom: '6px' }}
              >
                Priority
              </label>
              <select
                value={form.priority}
                onChange={(e) =>
                  setForm((f) => ({ ...f, priority: e.target.value as 'info' | 'warning' | 'critical' }))
                }
                style={{
                  padding: '8px 12px',
                  border: '1px solid #d1d5db',
                  borderRadius: '8px',
                  fontSize: '14px',
                  background: '#fff',
                  cursor: 'pointer',
                }}
              >
                <option value="info">Info</option>
                <option value="warning">Warning</option>
                <option value="critical">Critical</option>
              </select>
            </div>
          </div>
          <div>
            <label
              style={{ display: 'block', fontSize: '12px', fontWeight: 600, color: '#374151', marginBottom: '6px' }}
            >
              Message
            </label>
            <textarea
              required
              value={form.body}
              onChange={(e) => setForm((f) => ({ ...f, body: e.target.value }))}
              placeholder="Write your announcement…"
              rows={3}
              style={{
                width: '100%',
                padding: '8px 12px',
                border: '1px solid #d1d5db',
                borderRadius: '8px',
                fontSize: '14px',
                outline: 'none',
                resize: 'vertical',
                boxSizing: 'border-box',
              }}
            />
          </div>
          <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
            <button
              type="submit"
              disabled={submitting}
              style={{
                padding: '8px 20px',
                background: '#0070C4',
                color: '#fff',
                border: 'none',
                borderRadius: '8px',
                fontSize: '14px',
                fontWeight: 600,
                cursor: submitting ? 'not-allowed' : 'pointer',
                opacity: submitting ? 0.6 : 1,
              }}
            >
              {submitting ? 'Posting…' : 'Post Announcement'}
            </button>
          </div>
        </form>
      )}

      {loading ? (
        <div
          style={{
            padding: '40px',
            textAlign: 'center',
            color: '#6B7280',
            background: '#fff',
            borderRadius: '8px',
            border: '1px solid #e5e7eb',
          }}
        >
          Loading announcements…
        </div>
      ) : items.length === 0 ? (
        <div
          style={{
            padding: '48px',
            textAlign: 'center',
            color: '#6B7280',
            background: '#fff',
            borderRadius: '8px',
            border: '1px solid #e5e7eb',
          }}
        >
          <div style={{ fontSize: '32px', marginBottom: '12px' }}>📢</div>
          <div style={{ fontWeight: 600, color: '#374151' }}>No announcements</div>
          <div style={{ fontSize: '13px', marginTop: '4px' }}>
            {isOperator ? 'Post an announcement to notify all platform users.' : 'Check back later.'}
          </div>
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
          {items.map((item) => {
            const p = PRIORITY_STYLES[item.priority] ?? PRIORITY_STYLES['info'];
            return (
              <div
                key={item.id}
                style={{
                  background: '#fff',
                  border: '1px solid #e5e7eb',
                  borderLeft: `4px solid ${p.border}`,
                  borderRadius: '12px',
                  padding: '20px',
                  boxShadow: '0 1px 3px rgba(0,0,0,0.06)',
                }}
              >
                <div
                  style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '12px' }}
                >
                  <div style={{ flex: 1 }}>
                    <div
                      style={{
                        display: 'flex',
                        gap: '8px',
                        alignItems: 'center',
                        marginBottom: '8px',
                        flexWrap: 'wrap',
                      }}
                    >
                      <span
                        style={{
                          padding: '2px 8px',
                          background: p.bg,
                          color: p.color,
                          borderRadius: '4px',
                          fontSize: '11px',
                          fontWeight: 700,
                        }}
                      >
                        {item.priority.toUpperCase()}
                      </span>
                      <span style={{ fontWeight: 600, fontSize: '15px', color: '#111827' }}>{item.title}</span>
                    </div>
                    <p style={{ margin: 0, fontSize: '14px', color: '#374151', lineHeight: 1.6 }}>{item.body}</p>
                    <div style={{ marginTop: '12px', fontSize: '12px', color: '#9CA3AF' }}>
                      {formatDate(item.createdAt)} · {item.author}
                    </div>
                  </div>
                  {isOperator && item.id !== 'ann-welcome' && (
                    <button
                      onClick={() => handleDelete(item.id)}
                      style={{
                        padding: '4px 10px',
                        background: 'transparent',
                        border: '1px solid #FECACA',
                        borderRadius: '6px',
                        color: '#991B1B',
                        fontSize: '12px',
                        cursor: 'pointer',
                        flexShrink: 0,
                      }}
                    >
                      Delete
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
