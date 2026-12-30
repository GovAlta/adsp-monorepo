import { FileType, SecurityClassifications } from '@abgov/adsp-service-sdk';
import { TenantServiceRoles } from '../tenant/roles';

export const REALM_PERMISSIONS_REPORT = 'realm-permissions-report';

const role = (name: TenantServiceRoles) => `urn:ads:platform:tenant-service:${name}`;

// Reports hold users' emails, so only the reader role (assigned in core) and the service itself have access.
export const RealmPermissionsReportFileType: FileType = {
  id: REALM_PERMISSIONS_REPORT,
  name: 'Realm permissions report',
  anonymousRead: false,
  securityClassification: SecurityClassifications.ProtectedB,
  readRoles: [role(TenantServiceRoles.RealmPermissionsReportReader)],
  updateRoles: [role(TenantServiceRoles.PlatformService)],
  rules: { retention: { active: true, deleteInDays: 90 } },
};
