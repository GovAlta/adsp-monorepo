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

const RESOURCE_TYPE = 'application-registration';

const action = (
  name: string,
  description: string,
  severity: AuditAction['severity'] = AuditSeverities.Info,
  captureChangeSet = false,
): AuditAction => ({
  name,
  version: 1,
  category: AuditCategories.Administrative,
  severity,
  retentionClass: BuiltInRetentionClasses.Compliance,
  resourceType: RESOURCE_TYPE,
  description,
  ...(captureChangeSet ? { captureChangeSet } : {}),
});

export const RegistrationCreatedAuditAction = action(
  'application-registration.created',
  'An application registration was created. It maps client roles of the application to permissions.',
  AuditSeverities.Info,
  true,
);
export const RegistrationUpdatedAuditAction = action(
  'application-registration.updated',
  'The role-to-permission mappings or the on/off state of an application registration were changed.',
  AuditSeverities.Info,
  true,
);
export const RegistrationEnabledAuditAction = action(
  'application-registration.enabled',
  'An application registration was turned on. The ADSP Proxy now authorizes the application by its mappings.',
);
export const RegistrationDisabledAuditAction = action(
  'application-registration.disabled',
  'An application registration was turned off. The ADSP Proxy now treats the application as unregistered.',
  AuditSeverities.Warning,
);
export const RegistrationDeletedAuditAction = action(
  'application-registration.deleted',
  'An application registration was deleted.',
  AuditSeverities.Warning,
  true,
);

export const ClientCreatedAuditAction = action(
  'application-registration.client-created',
  'A public client was created in the tenant realm from the Application registrations tab.',
);
export const ClientRoleCreatedAuditAction = action(
  'application-registration.client-role-created',
  'A client role was created on an application client from the Application registrations tab.',
);

export const RegistrationAuditActions: AuditAction[] = [
  RegistrationCreatedAuditAction,
  RegistrationUpdatedAuditAction,
  RegistrationEnabledAuditAction,
  RegistrationDisabledAuditAction,
  RegistrationDeletedAuditAction,
  ClientCreatedAuditAction,
  ClientRoleCreatedAuditAction,
];

export function toRegistrationAuditDetails(
  user: User,
  { tenantId, clientId, role }: { tenantId?: AdspId; clientId: string; role?: string },
  { changeSet }: { changeSet?: AuditChangeSet } = {},
): AuditRecordDetails {
  return {
    tenantId,
    actor: toAuditActor(user),
    resource: { type: RESOURCE_TYPE, id: clientId, name: clientId },
    correlationId: clientId,
    metadata: role ? { clientId, role } : { clientId },
    changeSet,
  };
}
