import { AdspId, UnauthorizedUserError } from '@abgov/adsp-service-sdk';
import { UnauthorizedError } from '@core-services/core-common';
import type { Meter } from '@opentelemetry/api';
import type { ErrorRequestHandler } from 'express';
import type { EventDefinitionEntity } from './model';

export const AD_HOC_EVENT_TYPE = '_adhoc';

export type EventClass = 'application' | 'core';
export type SubmissionFailureReason = 'validation' | 'send_error' | 'unauthorized';

export interface EventMetrics {
  recordEventIssued(tenantId: AdspId, definition: EventDefinitionEntity | undefined): void;
  /** Failures without a resolved tenant are not recorded, since they cannot be attributed to a tenant. */
  recordSubmissionFailed(tenantId: AdspId | undefined, reason: SubmissionFailureReason): void;
}

// Bare tenant id (trailing segment of the tenant URN), consistent with the SDK adsp.tenant metric label.
function toTenantLabel(tenantId: AdspId): string {
  return tenantId.resource.split('/').pop();
}

// Class follows the resolved definition rather than the caller, since platform services send events for tenants.
// Ad hoc events have no definition and are application events; _adhoc keeps the event_type label bounded.
function classifyEvent(definition: EventDefinitionEntity | undefined): { eventClass: EventClass; eventType: string } {
  if (!definition) {
    return { eventClass: 'application', eventType: AD_HOC_EVENT_TYPE };
  }
  return {
    eventClass: definition.namespace.tenantId ? 'application' : 'core',
    eventType: `${definition.namespace.name}:${definition.name}`,
  };
}

export function classifyRejection(err: unknown): SubmissionFailureReason {
  return err instanceof UnauthorizedUserError || err instanceof UnauthorizedError ? 'unauthorized' : 'validation';
}

export function createEventMetrics(meter: Meter | undefined): EventMetrics {
  const issued = meter?.createCounter('adsp.event.events.issued', {
    description: 'Events successfully sent through the event service.',
    unit: '{event}',
  });
  const failed = meter?.createCounter('adsp.event.submissions.failed', {
    description: 'Event submissions that failed for a known tenant.',
    unit: '{submission}',
  });

  return {
    recordEventIssued: (tenantId, definition) => {
      const { eventClass, eventType } = classifyEvent(definition);
      issued?.add(1, { adsp_tenant_id: toTenantLabel(tenantId), event_class: eventClass, event_type: eventType });
    },
    recordSubmissionFailed: (tenantId, reason) => {
      if (tenantId) {
        failed?.add(1, { adsp_tenant_id: toTenantLabel(tenantId), reason });
      }
    },
  };
}

// Records rejections from handlers that run before sendEvent; sendEvent records its own failures.
export const createSubmissionFailureRecorder =
  (metrics: EventMetrics): ErrorRequestHandler =>
  (err, req, _res, next) => {
    metrics.recordSubmissionFailed(req.tenant?.id, classifyRejection(err));
    next(err);
  };
