import {
  AdspId,
  AuditAction,
  AuditCategories,
  AuditChangeSet,
  AuditRecordDetails,
  AuditSeverities,
  BuiltInRetentionClasses,
  toAuditActor,
  User,
} from '@abgov/adsp-service-sdk';

const REALM_RESOURCE_TYPE = 'client-secret-rotation-realm';
const CLIENT_RESOURCE_TYPE = 'client-secret-rotation-client';

const action = (
  name: string,
  description: string,
  resourceType: string,
  severity: AuditAction['severity'] = AuditSeverities.Info,
  captureChangeSet = false,
): AuditAction => ({
  name,
  version: 1,
  category: AuditCategories.Administrative,
  severity,
  retentionClass: BuiltInRetentionClasses.Compliance,
  resourceType,
  description,
  ...(captureChangeSet ? { captureChangeSet } : {}),
});

export const RotationRealmEnabledAuditAction = action(
  'client-secret-rotation.realm-enabled',
  'Client secret expiry was turned on for the realm.',
  REALM_RESOURCE_TYPE,
);
export const RotationRealmDisabledAuditAction = action(
  'client-secret-rotation.realm-disabled',
  'Client secret expiry was turned off for the realm.',
  REALM_RESOURCE_TYPE,
  AuditSeverities.Warning,
);
export const RotationScheduleUpdatedAuditAction = action(
  'client-secret-rotation.schedule-updated',
  'The secret expiration, previous-secret expiration or notice period of the realm was changed. Periods are in seconds.',
  REALM_RESOURCE_TYPE,
  AuditSeverities.Info,
  true,
);
export const RotationClientEnabledAuditAction = action(
  'client-secret-rotation.client-enabled',
  'Secret expiry was turned on for a client.',
  CLIENT_RESOURCE_TYPE,
);
export const RotationClientDisabledAuditAction = action(
  'client-secret-rotation.client-disabled',
  'Secret expiry was turned off for a client.',
  CLIENT_RESOURCE_TYPE,
  AuditSeverities.Warning,
);
export const RotationContactsUpdatedAuditAction = action(
  'client-secret-rotation.contacts-updated',
  'The contacts of a client were changed. Only the number of contacts is recorded, never the addresses.',
  CLIENT_RESOURCE_TYPE,
);
export const RotationSecretRotatedAuditAction = action(
  'client-secret-rotation.secret-rotated',
  'A client secret was rotated. The secret itself is never recorded.',
  CLIENT_RESOURCE_TYPE,
  AuditSeverities.Warning,
);
export const RotationPreviousSecretInvalidatedAuditAction = action(
  'client-secret-rotation.previous-secret-invalidated',
  'The previous secret of a client was invalidated before the end of its grace period.',
  CLIENT_RESOURCE_TYPE,
  AuditSeverities.Warning,
);
export const RotationNotificationSentAuditAction = action(
  'client-secret-rotation.notification-sent',
  'An expiry notification was sent to the contacts of a client.',
  CLIENT_RESOURCE_TYPE,
);

export const RotationAuditActions: AuditAction[] = [
  RotationRealmEnabledAuditAction,
  RotationRealmDisabledAuditAction,
  RotationScheduleUpdatedAuditAction,
  RotationClientEnabledAuditAction,
  RotationClientDisabledAuditAction,
  RotationContactsUpdatedAuditAction,
  RotationSecretRotatedAuditAction,
  RotationPreviousSecretInvalidatedAuditAction,
  RotationNotificationSentAuditAction,
];

export interface RotationAuditRecorder {
  record(action: AuditAction, details: AuditRecordDetails): Promise<unknown> | unknown;
}

interface RotationAuditTarget {
  tenantId: AdspId;
  realm: string;
  /** The affected client; the realm is the resource when absent. */
  clientId?: string;
}

/** Builds the details of an audit event about a realm or one of its clients. Never includes a secret. */
export function toRotationAuditDetails(
  user: User,
  { tenantId, realm, clientId }: RotationAuditTarget,
  { metadata, changeSet }: { metadata?: Record<string, unknown>; changeSet?: AuditChangeSet } = {},
): AuditRecordDetails {
  return {
    tenantId,
    actor: toAuditActor(user),
    resource: clientId
      ? { type: CLIENT_RESOURCE_TYPE, id: `${realm}/${clientId}`, name: clientId }
      : { type: REALM_RESOURCE_TYPE, id: realm, name: realm },
    correlationId: realm,
    metadata: { ...metadata, realm, ...(clientId ? { clientId } : {}) },
    changeSet,
  };
}
