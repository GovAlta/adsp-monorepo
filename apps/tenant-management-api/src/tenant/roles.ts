export enum TenantServiceRoles {
  // These are tenant realm roles:
  TenantAdmin = 'tenant-admin',
  // These are core realm roles:
  TenantServiceAdmin = 'tenant-service-admin',
  TenantPurge = 'tenant-purge',
  PlatformService = 'platform-service',
  ApplicationRegistryReader = 'application-registry-reader',
  RealmPermissionsReportReader = 'realm-permissions-report-reader',
}
