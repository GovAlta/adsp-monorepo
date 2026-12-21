import {
  AdspId,
  AuditCategories,
  AuditSeverities,
  hasServiceRole,
  isAllowedTenant,
  UnauthorizedUserError,
} from '@abgov/adsp-service-sdk';
import { createValidationHandler, InvalidOperationError, NotFoundError, Results } from '@core-services/core-common';
import { RequestHandler } from 'express';
import { body, query, param } from 'express-validator';
import isISO8601 from 'validator/lib/isISO8601';
import * as HttpStatusCodes from 'http-status-codes';
import { AuditServiceRoles } from '../roles';
import { ACTION_NAME_PATTERN, APPLICATION_MAX_LENGTH, APPLICATION_PATTERN, TENANT_URN_PATTERN } from '../configuration';
import { SelfAuditActions } from '../model';
import { AuditEvent, EventCriteria, EventFilters, EventReader, NamespacedAction, StoredEvent } from '../types';
import type { SelfAuditor } from '../utils/self-audit';
import { decodeEventCursor, encodeEventCursor } from '../utils/event-cursor';

const DEFAULT_TOP = 10;
const MAX_TOP = 5000;

// Typed against the domain union so an invalid status fails to compile.
const EVENT_STATUSES: AuditEvent['status'][] = ['success', 'failure', 'blocked', 'error'];
const EVENT_CATEGORIES = Object.values(AuditCategories);
const EVENT_SEVERITIES = Object.values(AuditSeverities);

export interface SerializeOptions {
  // Ordinary reads do not redact; redaction exists for responses that must hide identity from non-admins.
  redactActor?: boolean;
  // Only a read across tenants says whose each event is.
  includeTenant?: boolean;
}

// The single point where stored rows become API responses; tenant_id leaves only with includeTenant.
export function serializeEvent(
  event: StoredEvent,
  { redactActor = false, includeTenant = false }: SerializeOptions = {},
) {
  return {
    id: event.id,
    ...(includeTenant ? { tenantId: event.tenant_id } : {}),
    eventId: event.event_id,
    namespace: event.namespace,
    writtenBy: event.written_by,
    occurredAt: event.occurred_at,
    receivedAt: event.received_at,
    action: event.action,
    actionVersion: event.action_version,
    category: event.category,
    status: event.status,
    severity: event.severity,
    actor: {
      id: event.actor_id,
      type: event.actor_type,
      ...(redactActor ? {} : { name: event.actor_name ?? undefined, email: event.actor_email ?? undefined }),
      roles: event.actor_roles,
    },
    resource: event.resource_type
      ? { type: event.resource_type, id: event.resource_id, name: event.resource_name ?? undefined }
      : undefined,
    scopeIds: event.scope_ids,
    correlationId: event.correlation_id ?? undefined,
    sessionId: event.session_id ?? undefined,
    changeSet:
      event.change_set_before || event.change_set_after
        ? { before: event.change_set_before, after: event.change_set_after }
        : undefined,
    metadata: event.metadata,
    retentionClass: event.retention_class,
    retentionUntil: event.retention_until,
  };
}

export function assertCanReadEvents(req: Parameters<RequestHandler>[0]) {
  const tenantId = req.tenant?.id;
  // Matches the write, add-action and failed-event endpoints: a missing tenant selection is a bad request.
  if (!tenantId) {
    throw new InvalidOperationError('Tenant context is required to read audit events.');
  }
  if (!isAllowedTenant(req.user, tenantId, true) || !hasServiceRole(req.user, AuditServiceRoles.Reader)) {
    throw new UnauthorizedUserError('read audit events', req.user);
  }
  return tenantId.toString();
}

export function assertReader(reader?: EventReader): EventReader {
  if (!reader) {
    throw new InvalidOperationError('Audit event storage is not configured.', {
      statusCode: HttpStatusCodes.SERVICE_UNAVAILABLE,
    });
  }
  return reader;
}

function str(value: unknown): string | undefined {
  return typeof value === 'string' && value ? value : undefined;
}

function parseTop(value: unknown): number {
  const top = typeof value === 'string' ? parseInt(value, 10) : NaN;
  return Number.isInteger(top) && top >= 1 && top <= MAX_TOP ? top : DEFAULT_TOP;
}

function toDate(value: unknown): Date | undefined {
  const text = str(value);
  return text ? new Date(text) : undefined;
}

const MAX_EXCLUDED_ACTIONS = 20;
const NAMESPACE = new RegExp(APPLICATION_PATTERN);
const ACTION_NAME = new RegExp(ACTION_NAME_PATTERN);

// Comma-separated namespace:action pairs. A namespace can't contain ':' and an action can, so each splits at its first.
function parseExcludedActions(value: unknown): NamespacedAction[] | null {
  if (typeof value !== 'string') return null;
  const pairs: NamespacedAction[] = [];
  for (const pair of value.split(',')) {
    const colon = pair.indexOf(':');
    const namespace = pair.slice(0, colon);
    const action = pair.slice(colon + 1);
    if (colon < 0 || !NAMESPACE.test(namespace) || !ACTION_NAME.test(action)) return null;
    pairs.push({ namespace, action });
  }
  return pairs.length <= MAX_EXCLUDED_ACTIONS ? pairs : null;
}

export function toEventFilters(req: Parameters<RequestHandler>[0]): EventFilters {
  const q = req.query;
  return {
    namespace: req.params.namespace,
    actor: str(q.actor),
    resourceType: str(q.resourceType),
    resourceId: str(q.resourceId),
    action: str(q.action),
    status: str(q.status) as EventCriteria['status'],
    category: str(q.category) as EventCriteria['category'],
    severity: str(q.severity) as EventCriteria['severity'],
    correlationId: str(q.correlationId),
    sessionId: str(q.sessionId),
    scope: str(q.scope),
    occurredFrom: toDate(q.occurredFrom),
    occurredTo: toDate(q.occurredTo),
    excludeActions: parseExcludedActions(q.excludeActions) ?? undefined,
    excludeActionsBy: str(q.excludeActionsBy),
  };
}

export function toCriteria(req: Parameters<RequestHandler>[0], tenantId: string): EventCriteria {
  return { tenantId, ...toEventFilters(req) };
}

export function toFilters({ tenantId: _tenantId, ...criteria }: EventCriteria): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(criteria)
      .filter(([, value]) => value !== undefined)
      .map(([key, value]) => [key, value instanceof Date ? value.toISOString() : value]),
  );
}

export function getEndpoint(req: Parameters<RequestHandler>[0]): string {
  return `${req.method} ${req.baseUrl}${req.route.path}`;
}

export function readEvents(reader?: EventReader, auditor?: SelfAuditor): RequestHandler {
  return async (req, res, next) => {
    try {
      const tenantId = assertCanReadEvents(req);
      const top = parseTop(req.query.top);
      const after = str(req.query.after);
      const cursor = after ? (decodeEventCursor(after) ?? undefined) : undefined;

      const criteria = toCriteria(req, tenantId);
      const events = await assertReader(reader).find(criteria, top, cursor);
      const results: Results<ReturnType<typeof serializeEvent>> = {
        results: events.map((event) => serializeEvent(event)),
        page: {
          after,
          size: events.length,
          next: events.length === top ? encodeEventCursor(events[events.length - 1]) : undefined,
        },
      };
      res.send(results);
      await auditor?.record(req, {
        action: criteria.namespace ? SelfAuditActions.ListNamespaceEvents : SelfAuditActions.ListAllEvents,
        endpoint: getEndpoint(req),
        filters: toFilters(criteria),
        resultCount: events.length,
      });
    } catch (err) {
      next(err);
    }
  };
}

// One tenant must never read another's events, so only core callers read across tenants.
function assertCanReadAcrossTenants(req: Parameters<RequestHandler>[0]) {
  if (!req.user?.isCore || !hasServiceRole(req.user, AuditServiceRoles.Reader)) {
    throw new UnauthorizedUserError('read audit events across tenants', req.user);
  }
}

export function readEventsAcrossTenants(reader?: EventReader, auditor?: SelfAuditor): RequestHandler {
  return async (req, res, next) => {
    try {
      assertCanReadAcrossTenants(req);
      const tenantIds = [...new Set(req.body.tenantIds as string[])];
      const top = parseTop(req.query.top);
      const after = str(req.query.after);
      const cursor = after ? (decodeEventCursor(after) ?? undefined) : undefined;
      const filters = { ...toEventFilters(req), namespace: str(req.query.namespace) };

      const events = await assertReader(reader).findAcross(tenantIds, filters, top, cursor);
      res.send({
        results: events.map((event) => serializeEvent(event, { includeTenant: true })),
        page: {
          after,
          size: events.length,
          next: events.length === top ? encodeEventCursor(events[events.length - 1]) : undefined,
        },
      });

      const returned = new Map<string, number>();
      events.forEach(({ tenant_id }) => returned.set(tenant_id, (returned.get(tenant_id) ?? 0) + 1));
      await Promise.all(
        [...returned].map(([tenantId, resultCount]) =>
          auditor?.record(
            req,
            {
              action: filters.namespace ? SelfAuditActions.ListNamespaceEvents : SelfAuditActions.ListAllEvents,
              endpoint: getEndpoint(req),
              filters: { ...toFilters({ tenantId, ...filters }), tenantCount: tenantIds.length },
              resultCount,
            },
            AdspId.parse(tenantId),
          ),
        ),
      );
    } catch (err) {
      next(err);
    }
  };
}

export function readEvent(reader?: EventReader, auditor?: SelfAuditor): RequestHandler {
  return async (req, res, next) => {
    try {
      const tenantId = assertCanReadEvents(req);
      const { namespace, id } = req.params;
      const event = await assertReader(reader).get(tenantId, namespace, id);
      if (!event || event.tenant_id !== tenantId) {
        throw new NotFoundError('audit event', id);
      }
      res.send(serializeEvent(event));
      await auditor?.record(req, {
        action: SelfAuditActions.ReadEvent,
        endpoint: getEndpoint(req),
        filters: { namespace, id },
        resultCount: 1,
      });
    } catch (err) {
      next(err);
    }
  };
}

export const validateEventId = createValidationHandler(param('id').isUUID());

export function readNamespaces(reader?: EventReader): RequestHandler {
  return async (req, res, next) => {
    try {
      const tenantId = assertCanReadEvents(req);
      res.send({ results: await assertReader(reader).findNamespaces(tenantId) });
    } catch (err) {
      next(err);
    }
  };
}

const ISO_DATE_PREFIX = /^\d{4}-\d{2}-\d{2}/;

// Rejects week/ordinal dates and impossible dates (e.g. 2026-02-30) that Date would silently roll over or reject.
function parseIsoDate(value: unknown): Date | undefined {
  if (typeof value !== 'string' || !ISO_DATE_PREFIX.test(value)) {
    return undefined;
  }
  if (!isISO8601(value, { strict: true, strictSeparator: true })) {
    return undefined;
  }
  const date = new Date(value);
  return isNaN(date.getTime()) ? undefined : date;
}

function isValidCursor(value: unknown): boolean {
  return typeof value === 'string' && decodeEventCursor(value) !== null;
}

const SCALAR_PARAMS = [
  'top',
  'after',
  'actor',
  'resourceType',
  'resourceId',
  'action',
  'scope',
  'status',
  'category',
  'severity',
  'correlationId',
  'sessionId',
  'occurredFrom',
  'occurredTo',
  'excludeActions',
  'excludeActionsBy',
];

export const validateEventQuery = createValidationHandler(
  // Repeated or bracketed params (e.g. status[]=a) parse to arrays, which validators check per element and parsing drops.
  query(SCALAR_PARAMS)
    .optional()
    .custom((value) => typeof value === 'string')
    .withMessage('must be a single value'),
  query('top').optional().isInt({ min: 1, max: MAX_TOP }),
  query('after').optional().custom(isValidCursor).withMessage('after is not a valid cursor'),
  query(['actor', 'resourceType', 'resourceId', 'action', 'scope'])
    .optional()
    .isString()
    .isLength({ min: 1, max: 256 }),
  query('status').optional().isIn(EVENT_STATUSES),
  query('category').optional().isIn(EVENT_CATEGORIES),
  query('severity').optional().isIn(EVENT_SEVERITIES),
  // sessionId matches the 128 character limit applied when events are written; correlationId has no write-side limit.
  query('correlationId').optional().isString().isLength({ min: 1 }),
  query('sessionId').optional().isString().isLength({ min: 1, max: 128 }),
  query('excludeActions')
    .optional()
    .custom((value) => parseExcludedActions(value) !== null)
    .withMessage(`must be up to ${MAX_EXCLUDED_ACTIONS} comma-separated namespace:action pairs`),
  query('excludeActionsBy')
    .optional()
    .isString()
    .isLength({ min: 1, max: 256 })
    .bail()
    .custom((_value, { req }) => req.query?.excludeActions !== undefined)
    .withMessage('needs excludeActions'),
  query(['occurredFrom', 'occurredTo'])
    .optional()
    .custom((value) => parseIsoDate(value) !== undefined)
    .withMessage('must be a valid ISO 8601 date'),
  query('occurredTo')
    .optional()
    .custom((value: string, { req }) => {
      const from = parseIsoDate(req.query?.occurredFrom);
      const to = parseIsoDate(value);
      return !from || !to || from <= to;
    })
    .withMessage('occurredTo must not be before occurredFrom'),
);

const MAX_TENANTS_ACROSS = 1000;
const MAX_ACROSS_RANGE_MS = 31 * 24 * 60 * 60 * 1000;

// A read across tenants is bounded to 31 days, so one query never spans the whole table.
export const validateAcrossTenants = createValidationHandler(
  body('tenantIds').isArray({ min: 1, max: MAX_TENANTS_ACROSS }),
  body('tenantIds.*').isString().matches(new RegExp(TENANT_URN_PATTERN)),
  query('namespace')
    .optional()
    .isString()
    .isLength({ min: 1, max: APPLICATION_MAX_LENGTH })
    .matches(new RegExp(APPLICATION_PATTERN)),
  query(['occurredFrom', 'occurredTo']).exists().withMessage('is required'),
  query('occurredTo')
    .custom((value, { req }) => {
      const from = parseIsoDate(req.query?.occurredFrom);
      const to = parseIsoDate(value);
      return !from || !to || to.getTime() - from.getTime() <= MAX_ACROSS_RANGE_MS;
    })
    .withMessage('must be at most 31 days after occurredFrom'),
);
