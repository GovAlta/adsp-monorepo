import { useState, useEffect, useCallback } from 'react';
import {
  GoabBadge,
  GoabButton,
  GoabCallout,
  GoabContainer,
  GoabDropdown,
  GoabDropdownItem,
  GoabFormItem,
  GoabInput,
  GoabSkeleton,
  GoabText,
  GoabTextArea,
} from '@abgov/react-components';
import type { GoabBadgeType, GoabContainerType } from '@abgov/ui-components-common';
import { EmptyState } from '../components/EmptyState';
import { PageHeader } from '../components/PageHeader';
import type { SessionResponse } from '../types';

type Priority = 'info' | 'warning' | 'critical';

interface Announcement {
  id: string;
  title: string;
  body: string;
  priority: Priority;
  createdAt: string;
  author: string;
}

interface AnnouncementsProps {
  session: SessionResponse;
}

const WELCOME_ANNOUNCEMENT_ID = 'ann-welcome';

const PRIORITY_BADGE: Record<Priority, GoabBadgeType> = {
  info: 'information',
  warning: 'important',
  critical: 'emergency',
};

const PRIORITY_CONTAINER: Record<Priority, GoabContainerType> = {
  info: 'info',
  warning: 'important',
  critical: 'error',
};

const EMPTY_FORM = { title: '', body: '', priority: 'info' as Priority };

function formatDate(iso: string) {
  return new Date(iso).toLocaleString('en-CA', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}

export function Announcements({ session }: AnnouncementsProps) {
  const [items, setItems] = useState<Announcement[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [form, setForm] = useState(EMPTY_FORM);

  const isOperator = session.platformRole === 'admin' || session.platformRole === 'operator';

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

  const handleCreate = async () => {
    setSubmitting(true);
    try {
      const r = await fetch('/api/announcements', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: form.title, body: form.body, priority: form.priority }),
      });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      setForm(EMPTY_FORM);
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

  const canPost = form.title.trim() !== '' && form.body.trim() !== '' && !submitting;

  return (
    <div className="page">
      <PageHeader
        title="Announcements"
        description={loading ? 'Loading…' : `${items.length} platform announcement${items.length !== 1 ? 's' : ''}`}
        actions={
          isOperator && (
            <GoabButton
              type={creating ? 'secondary' : 'primary'}
              leadingIcon={creating ? 'close' : 'add'}
              onClick={() => setCreating((open) => !open)}
            >
              {creating ? 'Cancel' : 'New Announcement'}
            </GoabButton>
          )
        }
      />

      {error && (
        <GoabCallout type="emergency" heading="Something went wrong">
          {error}
        </GoabCallout>
      )}

      {creating && (
        <GoabContainer type="non-interactive" title="New Announcement">
          <div className="form-stack">
            <GoabFormItem label="Title" requirement="required">
              <GoabInput
                name="announcement-title"
                value={form.title}
                onChange={(detail) => setForm((f) => ({ ...f, title: detail.value }))}
                placeholder="Announcement title"
                width="100%"
              />
            </GoabFormItem>
            <GoabFormItem label="Priority">
              <GoabDropdown
                name="announcement-priority"
                value={form.priority}
                onChange={(detail) => setForm((f) => ({ ...f, priority: detail.value as Priority }))}
              >
                <GoabDropdownItem value="info" label="Info" />
                <GoabDropdownItem value="warning" label="Warning" />
                <GoabDropdownItem value="critical" label="Critical" />
              </GoabDropdown>
            </GoabFormItem>
            <GoabFormItem label="Message" requirement="required">
              <GoabTextArea
                name="announcement-body"
                value={form.body}
                onChange={(detail) => setForm((f) => ({ ...f, body: detail.value }))}
                placeholder="Write your announcement…"
                rows={5}
                width="100%"
                maxWidth="100%"
              />
            </GoabFormItem>
            <div>
              <GoabButton type="primary" disabled={!canPost} onClick={handleCreate}>
                {submitting ? 'Posting…' : 'Post Announcement'}
              </GoabButton>
            </div>
          </div>
        </GoabContainer>
      )}

      {loading && <GoabSkeleton type="card" />}

      {!loading && items.length === 0 && (
        <GoabContainer type="non-interactive">
          <EmptyState
            icon="megaphone"
            heading="No announcements"
            description={isOperator ? 'Post an announcement to notify all platform users.' : 'Check back later.'}
          />
        </GoabContainer>
      )}

      {!loading &&
        items.map((item) => (
          <GoabContainer
            key={item.id}
            type={PRIORITY_CONTAINER[item.priority] ?? 'info'}
            accent="thick"
            padding="compact"
          >
            <div className="announcement__header">
              <span className="announcement__title">
                <GoabBadge
                  type={PRIORITY_BADGE[item.priority] ?? 'information'}
                  emphasis="subtle"
                  content={item.priority.toUpperCase()}
                />
                <GoabText tag="h2" size="heading-xs" mt="none" mb="none">
                  {item.title}
                </GoabText>
              </span>
              {isOperator && item.id !== WELCOME_ANNOUNCEMENT_ID && (
                <GoabButton
                  type="tertiary"
                  variant="destructive"
                  size="compact"
                  leadingIcon="trash"
                  onClick={() => handleDelete(item.id)}
                >
                  Delete
                </GoabButton>
              )}
            </div>
            <div className="announcement__body">
              <GoabText tag="div" size="body-m" mt="none" mb="none">
                {item.body}
              </GoabText>
            </div>
            <GoabText tag="div" size="body-xs" color="secondary" mt="s" mb="none">
              {formatDate(item.createdAt)} · {item.author}
            </GoabText>
          </GoabContainer>
        ))}
    </div>
  );
}
