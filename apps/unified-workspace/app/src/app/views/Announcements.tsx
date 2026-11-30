import { useState, useEffect, useCallback } from 'react';
import { GoabBadge, GoabButton, GoabFormItem, GoabInput, GoabTextArea } from '@abgov/react-components';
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

const PRIORITY_BADGE: Record<string, 'information' | 'important' | 'emergency'> = {
  info: 'information',
  warning: 'important',
  critical: 'emergency',
};

const PRIORITY_BORDER: Record<string, string> = {
  info: 'var(--alberta-blue)',
  warning: 'var(--warning)',
  critical: 'var(--error)',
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
  const [passphraseError, setPassphraseError] = useState<string | null>(null);
  const [form, setForm] = useState({
    title: '',
    body: '',
    priority: 'info' as 'info' | 'warning' | 'critical',
    passphrase: '',
  });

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
    setPassphraseError(null);
    setSubmitting(true);
    try {
      const r = await fetch('/api/announcements', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: form.title,
          body: form.body,
          priority: form.priority,
          passphrase: form.passphrase,
        }),
      });
      if (r.status === 403) {
        const data = (await r.json().catch(() => ({}))) as { error?: string };
        setPassphraseError(data.error ?? 'Invalid passphrase.');
        return;
      }
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      setForm({ title: '', body: '', priority: 'info', passphrase: '' });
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
          <h2 style={{ margin: 0, fontSize: '20px', fontWeight: 700, color: 'var(--text-primary)' }}>Announcements</h2>
          <p style={{ margin: '4px 0 0', color: 'var(--text-secondary)', fontSize: '14px' }}>
            {loading ? 'Loading…' : `${items.length} platform announcement${items.length !== 1 ? 's' : ''}`}
          </p>
        </div>
        {isOperator && (
          <GoabButton type={creating ? 'secondary' : 'primary'} onClick={() => setCreating((v) => !v)}>
            {creating ? '✕ Cancel' : '+ New Announcement'}
          </GoabButton>
        )}
      </div>

      {error && (
        <div
          style={{
            padding: '12px 16px',
            background: '#FEF2F2',
            border: `1px solid var(--error)`,
            borderRadius: 'var(--radius)',
            color: 'var(--error)',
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
            background: 'var(--bg-card)',
            border: '1px solid var(--border)',
            borderRadius: 'var(--radius)',
            padding: '24px',
            display: 'flex',
            flexDirection: 'column',
            gap: '16px',
          }}
        >
          <h3 style={{ margin: 0, fontSize: '15px', fontWeight: 600, color: 'var(--text-primary)' }}>
            New Announcement
          </h3>
          <div style={{ display: 'flex', gap: '12px', flexWrap: 'wrap' }}>
            <div style={{ flex: 1, minWidth: '200px' }}>
              <GoabFormItem label="Title" requirement="required">
                <GoabInput
                  name="announcement-title"
                  value={form.title}
                  onChange={(detail) => setForm((f) => ({ ...f, title: detail.value }))}
                  placeholder="Announcement title"
                  width="100%"
                />
              </GoabFormItem>
            </div>
            <div>
              <GoabFormItem label="Priority">
                <select
                  value={form.priority}
                  onChange={(e) =>
                    setForm((f) => ({ ...f, priority: e.target.value as 'info' | 'warning' | 'critical' }))
                  }
                  style={{
                    padding: '8px 12px',
                    border: '1px solid var(--border)',
                    borderRadius: 'var(--radius)',
                    fontSize: '14px',
                    background: 'var(--bg-card)',
                    cursor: 'pointer',
                    fontFamily: 'inherit',
                  }}
                >
                  <option value="info">Info</option>
                  <option value="warning">Warning</option>
                  <option value="critical">Critical</option>
                </select>
              </GoabFormItem>
            </div>
          </div>
          <GoabFormItem label="Message" requirement="required">
            <GoabTextArea
              name="announcement-body"
              value={form.body}
              onChange={(detail) => setForm((f) => ({ ...f, body: detail.value }))}
              placeholder="Write your announcement…"
              rows={5}
              width="100%"
            />
          </GoabFormItem>
          <div style={{ display: 'flex', gap: '12px', alignItems: 'flex-end', flexWrap: 'wrap' }}>
            <div style={{ flex: 1, minWidth: '200px' }}>
              <GoabFormItem label="Passphrase" requirement="required">
                <GoabInput
                  name="announcement-passphrase"
                  type="password"
                  value={form.passphrase}
                  onChange={(detail) => {
                    setPassphraseError(null);
                    setForm((f) => ({ ...f, passphrase: detail.value }));
                  }}
                  placeholder="Enter passphrase to post"
                  width="100%"
                  error={!!passphraseError}
                />
              </GoabFormItem>
              {passphraseError && (
                <div style={{ color: 'var(--error)', fontSize: '12px', marginTop: '4px' }}>{passphraseError}</div>
              )}
            </div>
            <GoabButton type="primary" disabled={submitting || !form.passphrase}>
              {submitting ? 'Posting…' : 'Post Announcement'}
            </GoabButton>
          </div>
        </form>
      )}

      {loading ? (
        <div
          style={{
            padding: '40px',
            textAlign: 'center',
            color: 'var(--text-secondary)',
            background: 'var(--bg-card)',
            borderRadius: 'var(--radius)',
            border: '1px solid var(--border)',
          }}
        >
          Loading announcements…
        </div>
      ) : items.length === 0 ? (
        <div
          style={{
            padding: '48px',
            textAlign: 'center',
            color: 'var(--text-secondary)',
            background: 'var(--bg-card)',
            borderRadius: 'var(--radius)',
            border: '1px solid var(--border)',
          }}
        >
          <div style={{ fontSize: '32px', marginBottom: '12px' }}>📢</div>
          <div style={{ fontWeight: 600, color: 'var(--text-primary)' }}>No announcements</div>
          <div style={{ fontSize: '13px', marginTop: '4px' }}>
            {isOperator ? 'Post an announcement to notify all platform users.' : 'Check back later.'}
          </div>
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
          {items.map((item) => (
            <div
              key={item.id}
              style={{
                background: 'var(--bg-card)',
                border: '1px solid var(--border)',
                borderLeft: `4px solid ${PRIORITY_BORDER[item.priority] ?? 'var(--alberta-blue)'}`,
                borderRadius: 'var(--radius)',
                padding: '20px',
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '12px' }}>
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
                    <GoabBadge
                      type={PRIORITY_BADGE[item.priority] ?? 'information'}
                      content={item.priority.toUpperCase()}
                    />
                    <span style={{ fontWeight: 600, fontSize: '15px', color: 'var(--text-primary)' }}>
                      {item.title}
                    </span>
                  </div>
                  <div
                    style={{ fontSize: '14px', color: 'var(--text-primary)', lineHeight: 1.6, whiteSpace: 'pre-wrap' }}
                  >
                    {item.body}
                  </div>
                  <div style={{ marginTop: '12px', fontSize: '12px', color: 'var(--text-secondary)' }}>
                    {formatDate(item.createdAt)} · {item.author}
                  </div>
                </div>
                {isOperator && item.id !== 'ann-welcome' && (
                  <GoabButton
                    type="tertiary"
                    size="compact"
                    variant="destructive"
                    onClick={() => handleDelete(item.id)}
                  >
                    Delete
                  </GoabButton>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
