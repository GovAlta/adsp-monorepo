import { useMemo } from 'react';
import { useTenantConnections } from './TenantConnectionsContext';
import { responseFailure } from './apiError';
import { fetchPerTenant, type TenantFailure } from './tenantFetchAll';
import { tenantFetch } from './tokenHandler';
import { useApi } from './useApi';

export const VALUE_READER_ROLE = 'urn:ads:platform:value-service:value-reader';
export const FEEDBACK_READER_ROLE = 'urn:ads:platform:feedback-service:feedback-reader';
export const FORM_ADMIN_ROLE = 'urn:ads:platform:form-service:form-admin';

export interface ReaderTenant {
  id: string;
  name: string;
  realm: string;
  roles: string[] | null;
}

export function useReaderTenants(role: string, enabled: boolean) {
  const tenantsApi = useApi<{ tenants?: ReaderTenant[] }>(enabled ? '/api/tenants?pageSize=1000' : null);
  const { states } = useTenantConnections();
  const tenants = useMemo(
    () => (tenantsApi.data?.tenants ?? []).filter((tenant) => tenant.roles?.includes(role)),
    [tenantsApi.data, role],
  );
  const connected = useMemo(() => tenants.filter((tenant) => states[tenant.id] === 'connected'), [tenants, states]);
  const connecting = tenants.some((tenant) => !states[tenant.id] || states[tenant.id] === 'connecting');
  const loading = enabled && (tenantsApi.loading || connecting);
  return {
    tenants,
    connected,
    loading,
    error: tenantsApi.error,
    missingRole: enabled && !tenantsApi.loading && !tenantsApi.error && tenants.length === 0,
  };
}

export interface EventRecord {
  id: string;
  timestamp: string;
  namespace: string;
  name: string;
  correlationId: string | null;
  trace: string | null;
  definitionId: string | null;
  payload: Record<string, unknown> | null;
}

interface RawValueEvent {
  timestamp: string;
  correlationId?: string;
  context?: { name?: string; namespace?: string; trace?: string; definitionId?: string };
  value?: { payload?: Record<string, unknown> };
}

interface ValueEventsResponse {
  'event-service'?: { event?: RawValueEvent[] };
  page?: { after?: string | null; next?: string | null; size?: number };
}

const DEFAULT_EVENT_RANGE_MS = 7 * 24 * 60 * 60 * 1000;

export async function fetchTenantEvents(
  tenant: ReaderTenant,
  { from, to, top, after }: { from?: string; to?: string; top: number; after?: string },
): Promise<{ events: EventRecord[]; page: { after?: string | null; next?: string | null; size?: number } }> {
  const now = new Date();
  const params = new URLSearchParams({
    timestampMin: from ?? new Date(now.getTime() - DEFAULT_EVENT_RANGE_MS).toISOString(),
    timestampMax: to ?? now.toISOString(),
    top: String(Math.min(top, 1000)),
    order: 'desc',
  });
  if (after) params.set('after', after);
  const res = await tenantFetch(tenant.id, 'value-service', `/value/v1/event-service/values/event?${params}`);
  if (!res.ok) throw await responseFailure(res);
  const data = (await res.json()) as ValueEventsResponse;
  const events = (data['event-service']?.event ?? []).map(
    (event, index): EventRecord => ({
      id: event.correlationId ? `${event.correlationId}-${index}` : `evt-${index}`,
      timestamp: event.timestamp,
      namespace: event.context?.namespace ?? '',
      name: event.context?.name ?? '',
      correlationId: event.correlationId ?? null,
      trace: event.context?.trace ?? null,
      definitionId: event.context?.definitionId ?? null,
      payload: event.value?.payload ?? null,
    }),
  );
  return { events, page: data.page ?? { after: null, next: null, size: events.length } };
}

export interface FeedbackRecord {
  id: string;
  site: string;
  view: string;
  rating: number;
  ratingLabel: string;
  comment: string;
  technicalIssue: string;
  status: string;
  submittedBy: string;
  submittedAt: string;
  includesComment: boolean;
  includesTechnicalIssue: boolean;
}

interface RawFeedback {
  timestamp: string;
  context: { site?: string; view?: string; includesComment: boolean; includesTechnicalIssue: boolean };
  value: { rating?: string; ratingValue?: number; comment?: string; technicalIssue?: string };
}

export async function fetchTenantFeedback(tenant: ReaderTenant, top: number): Promise<FeedbackRecord[]> {
  const res = await tenantFetch(tenant.id, 'feedback-service', `/feedback/v1/feedback?top=${Math.min(top, 500)}`);
  if (!res.ok) throw await responseFailure(res);
  const { feedback } = (await res.json()) as { feedback?: RawFeedback[] };
  return (feedback ?? []).map(
    (item, index): FeedbackRecord => ({
      id: `real-${index}`,
      site: item.context.site ?? '',
      view: item.context.view ?? '',
      rating: item.value.ratingValue ?? 0,
      ratingLabel: item.value.rating ?? '',
      comment: item.value.comment ?? '',
      technicalIssue: item.value.technicalIssue ?? '',
      status: 'new',
      submittedBy: '',
      submittedAt: item.timestamp,
      includesComment: item.context.includesComment,
      includesTechnicalIssue: item.context.includesTechnicalIssue,
    }),
  );
}

export interface FormRecord {
  id: string;
  name: string;
  tenantName: string;
  tenantId: string;
  submissionCount: number;
  dispositionCount?: number;
  createdAt: string;
  status: 'published' | 'draft' | 'archived';
}

interface RawForm {
  id: string;
  name?: string;
  status?: string;
  submissionCount?: number;
  dispositionCount?: number;
  created?: string;
  createdAt?: string;
}

export async function fetchTenantForms(
  tenants: ReaderTenant[],
): Promise<{ forms: FormRecord[]; failures: TenantFailure[] }> {
  const outcomes = await Promise.all(
    tenants.map((tenant) =>
      fetchPerTenant([tenant], 'form-service', '/form/v1/forms?top=100', async (res) => {
        const { results } = (await res.json()) as { results?: RawForm[] };
        return (results ?? []).map(
          (form): FormRecord => ({
            id: form.id,
            name: form.name ?? form.id,
            tenantName: tenant.name,
            tenantId: tenant.realm,
            submissionCount: form.submissionCount ?? 0,
            dispositionCount: form.dispositionCount,
            createdAt: form.created ?? form.createdAt ?? new Date().toISOString(),
            status: (form.status as FormRecord['status']) ?? 'published',
          }),
        );
      }),
    ),
  );
  return {
    forms: outcomes.flatMap((outcome) => outcome.results),
    failures: outcomes.flatMap((outcome) => outcome.failures),
  };
}
