import { useState, useEffect, useCallback } from 'react';
import {
  GoabButton,
  GoabButtonGroup,
  GoabCallout,
  GoabCheckbox,
  GoabContainer,
  GoabDropdown,
  GoabDropdownItem,
  GoabFormItem,
  GoabInput,
  GoabModal,
  GoabSkeleton,
  GoabText,
  GoabTextArea,
} from '@abgov/react-components';
import type { GoabContainerType } from '@abgov/ui-components-common';
import { isPlatformUser } from '../access';
import { BroadcastStatusPanel } from '../components/BroadcastStatusPanel';
import { ALL_TENANTS, BroadcastTenantPicker, emailRecipientCount } from '../components/BroadcastTenantPicker';
import type { BroadcastTenantOption } from '../components/BroadcastTenantPicker';
import { EmptyState } from '../components/EmptyState';
import { LevelBadge } from '../components/LevelBadge';
import { PageHeader } from '../components/PageHeader';
import { errorMessage, responseError } from '../apiError';
import { apiFetch } from '../tokenHandler';
import type { SessionResponse } from '../types';
import { useApi } from '../useApi';

type Priority = 'info' | 'warning' | 'critical';

interface Announcement {
  id: string;
  title: string;
  body: string;
  priority: Priority;
  createdAt: string;
  author: string;
  broadcast?: boolean;
}

interface BroadcastResult {
  skipped: BroadcastTenantOption[];
  failed: BroadcastTenantOption[];
}

interface AnnouncementsProps {
  session: SessionResponse;
}

const WELCOME_ANNOUNCEMENT_ID = 'ann-welcome';

const PRIORITY_CONTAINER: Record<Priority, GoabContainerType> = {
  info: 'info',
  warning: 'important',
  critical: 'error',
};

const EMPTY_FORM = {
  title: '',
  body: '',
  priority: 'info' as Priority,
  broadcast: false,
  tenantIds: [] as string[],
  confirmedAll: false,
};
const TITLE_MAX_LENGTH = 200;
const BODY_MAX_LENGTH = 5000;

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
  const [pendingDeleteId, setPendingDeleteId] = useState<string | null>(null);
  const [broadcastResult, setBroadcastResult] = useState<BroadcastResult | null>(null);

  const isOperator = isPlatformUser(session);
  const tenantsApi = useApi<{ tenants?: BroadcastTenantOption[] }>(
    isOperator && creating && form.broadcast ? '/api/announcements/broadcast-tenants' : null,
  );

  const fetchAll = useCallback(() => {
    setLoading(true);
    setError(null);
    fetch('/api/announcements')
      .then(async (r) => {
        if (!r.ok) throw new Error(await responseError(r));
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
    setError(null);
    setBroadcastResult(null);
    try {
      const r = await apiFetch('/api/announcements', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: form.title, body: form.body, priority: form.priority }),
      });
      if (!r.ok) {
        const body = await r.json().catch(() => null);
        if (body?.detail?.includes('HTTP 403')) {
          throw new Error(
            "The workspace service account doesn't have write access to Announcements configuration yet. Ask the platform team to grant it the configuration-admin role on configuration-service.",
          );
        }
        throw new Error(errorMessage(r.status, body));
      }
      const created: Announcement = await r.json();
      const broadcastFailure = form.broadcast ? await broadcast(created.id) : null;
      setForm(EMPTY_FORM);
      setCreating(false);
      fetchAll();
      if (broadcastFailure) setError(`The announcement was posted, but the broadcast failed. ${broadcastFailure}`);
    } catch (e: unknown) {
      setError((e as Error).message);
    } finally {
      setSubmitting(false);
    }
  };

  const broadcast = async (id: string): Promise<string | null> => {
    const r = await apiFetch(`/api/announcements/${encodeURIComponent(id)}/broadcast`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ tenantIds: form.tenantIds.includes(ALL_TENANTS) ? ALL_TENANTS : form.tenantIds }),
    });
    const body = await r.json().catch(() => null);
    if (!r.ok) {
      if (body?.detail?.includes('HTTP 403')) {
        return "The workspace service account doesn't have permission to send events yet. Ask the platform team to grant it the event-sender role on event-service.";
      }
      return errorMessage(r.status, body);
    }
    setBroadcastResult(body);
    return null;
  };

  const handleDelete = async () => {
    if (!pendingDeleteId) return;
    let failure: string | null = null;
    try {
      const r = await apiFetch(`/api/announcements/${pendingDeleteId}`, { method: 'DELETE' });
      if (!r.ok) throw new Error(await responseError(r));
    } catch (e: unknown) {
      failure = (e as Error).message;
    }
    setPendingDeleteId(null);
    fetchAll();
    if (failure) setError(failure);
  };

  const titleTooLong = form.title.length > TITLE_MAX_LENGTH;
  const bodyTooLong = form.body.length > BODY_MAX_LENGTH;
  const emailCount = emailRecipientCount(tenantsApi.data?.tenants ?? [], form.tenantIds);
  const emailsAll = form.tenantIds.includes(ALL_TENANTS);
  const canPost =
    form.title.trim() !== '' &&
    form.body.trim() !== '' &&
    !titleTooLong &&
    !bodyTooLong &&
    !submitting &&
    (!form.broadcast || (form.tenantIds.length > 0 && (!emailsAll || form.confirmedAll)));
  const postLabel = form.broadcast
    ? `Post and email ${emailCount} tenant admin${emailCount === 1 ? '' : 's'}`
    : 'Post Announcement';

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

      {broadcastResult && broadcastResult.skipped.length > 0 && (
        <GoabCallout type="important" heading="Some tenants were not emailed">
          No email on file for: {broadcastResult.skipped.map((tenant) => tenant.name).join(', ')}.
        </GoabCallout>
      )}

      {broadcastResult && broadcastResult.failed.length > 0 && (
        <GoabCallout type="emergency" heading="Some broadcasts could not be sent">
          Not sent to: {broadcastResult.failed.map((tenant) => tenant.name).join(', ')}.
        </GoabCallout>
      )}

      {creating && (
        <GoabContainer type="non-interactive" title="New Announcement">
          <div className="form-stack">
            <GoabFormItem
              label="Title"
              requirement="required"
              error={titleTooLong ? `Title must be ${TITLE_MAX_LENGTH} characters or fewer.` : undefined}
            >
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
            <GoabFormItem
              label="Message"
              requirement="required"
              error={bodyTooLong ? `Message must be ${BODY_MAX_LENGTH} characters or fewer.` : undefined}
            >
              <GoabTextArea
                name="announcement-body"
                value={form.body}
                onChange={(detail) => setForm((f) => ({ ...f, body: detail.value }))}
                placeholder="Write your announcement…"
                rows={5}
                width="100%"
                maxWidth="100%"
                countBy="character"
                maxCount={BODY_MAX_LENGTH}
              />
            </GoabFormItem>
            <GoabCheckbox
              name="announcement-broadcast"
              text="Send email to tenant admins"
              checked={form.broadcast}
              onChange={(detail) =>
                setForm((f) => ({ ...f, broadcast: detail.checked, tenantIds: [], confirmedAll: false }))
              }
            />
            {form.broadcast && (
              <GoabFormItem
                label="Recipients"
                requirement="required"
                error={tenantsApi.error ? `Couldn't load tenants: ${tenantsApi.error}` : undefined}
              >
                <BroadcastTenantPicker
                  tenants={tenantsApi.data?.tenants ?? []}
                  selected={form.tenantIds}
                  onChange={(tenantIds) => setForm((f) => ({ ...f, tenantIds }))}
                  confirmedAll={form.confirmedAll}
                  onConfirmAll={(confirmedAll) => setForm((f) => ({ ...f, confirmedAll }))}
                />
              </GoabFormItem>
            )}
            <div>
              <GoabButton type="primary" disabled={!canPost} onClick={handleCreate}>
                {submitting ? 'Posting…' : postLabel}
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
                <LevelBadge level={item.priority} />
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
                  onClick={() => setPendingDeleteId(item.id)}
                >
                  Delete
                </GoabButton>
              )}
            </div>
            <div className="announcement__body">
              <GoabText tag="div" size="body-m" maxWidth="none" mt="none" mb="none">
                {item.body}
              </GoabText>
            </div>
            <GoabText tag="div" size="body-xs" color="secondary" mt="s" mb="none">
              {formatDate(item.createdAt)} · {item.author}
            </GoabText>
            {isOperator && item.broadcast && <BroadcastStatusPanel announcementId={item.id} />}
          </GoabContainer>
        ))}

      {pendingDeleteId && (
        <GoabModal
          open
          heading="Are you sure you want to delete this announcement?"
          calloutVariant="emergency"
          onClose={() => setPendingDeleteId(null)}
        >
          <GoabText tag="p" mt="none" mb="none">
            This action cannot be undone. The announcement will be permanently removed.
          </GoabText>
          <GoabButtonGroup alignment="end" gap="compact" mt="s">
            <GoabButton type="secondary" size="compact" onClick={() => setPendingDeleteId(null)}>
              Cancel
            </GoabButton>
            <GoabButton type="primary" variant="destructive" size="compact" onClick={handleDelete}>
              Delete
            </GoabButton>
          </GoabButtonGroup>
        </GoabModal>
      )}
    </div>
  );
}
