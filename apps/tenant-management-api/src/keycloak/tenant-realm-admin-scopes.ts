import type { ScopeDefinition } from './realm-scope/types';

export type ScopeTemplate = Omit<ScopeDefinition, 'attachTo'>;

// Optional scope in master the tenant realm admin requests to create and delete its realm scopes. Set up by hand,
// since creating it needs these roles already.
export const setupScope: ScopeTemplate = {
  name: 'tenant-realm-admin-setup',
  clientRoles: [{ client: 'master-realm', roles: ['manage-clients', 'view-clients'] }],
};

// Predefined scopes; `{realm}` in a scope name or client ID is replaced with the tenant realm.
export const scopes: ScopeTemplate[] = [
  {
    name: 'realm-{realm}-all',
    clientRoles: [{ client: '{realm}-realm', roles: '*' }],
  },
];
