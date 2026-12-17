export * from './access';
export * from './auth';
export * from './csrf';
export * from './grafana';
export * from './grants';
export * from './lifecycle';
export * from './memberships';
export * from './oidc';
export * from './proxy';
export * from './provision';
export * from './session';
export * from './types';

// Client role in each tenant realm that lets a user view the tenant's metrics, on the gateway's client
// urn:ads:platform:tenant-metrics-gateway. Tenant admins hold it through the tenant-admin composite role.
export const TENANT_METRICS_VIEWER_ROLE = 'tenant-metrics-viewer';
