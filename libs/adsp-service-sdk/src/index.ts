// Must stay first: enables auto-instrumentation before the service loads the modules it patches.
import './trace/register';

export {
  addTraceFormat,
  safeErrorFormat,
  adspId,
  AdspId,
  AdspIdFormatError,
  assertAdspId,
  GoAError,
  LimitToOne,
  retry,
  toKebabName,
  toKebabCase,
  createErrorHandler,
  createValidationHandler,
  ValidationFailedError,
} from './utils';
export {
  AssertCoreRole,
  AssertRole,
  isAllowedUser,
  UnauthorizedUserError,
  hasRequiredRole,
  authorize,
  formatUserForLog,
} from './access';
export type { TokenProvider, User } from './access';
export {
  auditDefinitions,
  auditDetailsFromRequest,
  AuditCategories,
  AuditSeverities,
  BuiltInRetentionClasses,
  DefaultCategoryRetentionClasses,
  createAuditService,
  resolveRetentionClass,
  toAuditActor,
} from './audit';
export type {
  AuditAction,
  AuditActionDefinition,
  AuditActor,
  AuditActorType,
  AuditCategory,
  AuditChangeSet,
  AuditClientOptions,
  AuditDropReason,
  AuditEventCriteria,
  AuditEventRecord,
  AuditEventStatus,
  AuditQueryOptions,
  AuditRecordDetails,
  AuditRecordOutcome,
  AuditRequestContext,
  AuditRequestRecordDetails,
  AuditResource,
  AuditService,
  AuditSeverity,
} from './audit';
export type { GoAErrorExtra } from './utils';
export type { ServiceDirectory } from './directory';
export type { Tenant, TenantService } from './tenant';
export { getRequestedTenant } from './tenant'; // clean-code-ignore: RULE-19 re-export only; covered by tenant/index.spec.ts and requestedTenant.spec.ts
export type { ConfigurationService } from './configuration';
export type {
  ConfirmedEventService,
  DomainEvent,
  DomainEventDefinition,
  EventLogConfiguration,
  EventService,
  IntervalDefinition,
} from './event';
export type { FileType, FileTypeRules } from './file';
export { SecurityClassifications } from './common';
export type { Results } from './common';
export type { EventCriteria, StreamEvent, Stream } from './push';
export { Channel } from './notification';
export type { Template, NotificationType, NotificationTypeEvent } from './notification';
export type { ValueDefinition } from './value';
export type { ServiceRegistration, ServiceRole } from './registration';
export {
  benchmark,
  startBenchmark,
  ServiceMetricsValueDefinition,
  CacheName,
  recordCacheResult,
  TENANT_METRIC_LABEL,
  requireTenantMetricLabel,
  toTenantMetricLabel,
} from './metrics';
export { instrumentJob } from './jobs';
export {
  createDiagnosticsLoggerProvider,
  DiagnosticAttributes,
  DIAGNOSTICS_TENANT_HEADER,
  TenantRoutingLogRecordProcessor,
} from './diagnostics';
export type { DiagnosticsLoggerProviderOptions } from './diagnostics';
export type { InstrumentJobOptions } from './jobs';
export { getContextTrace, instrumentAxios } from './trace';
export { initializePlatform, initializeService } from './initialize';
