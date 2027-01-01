import type { ScopeDefinition } from './realm-scope/types';

export type ScopeTemplate = Omit<ScopeDefinition, 'attachTo'>;

// Optional scope in master the tenant realm admin requests to create and delete its realm scopes. Set up by hand,
// since creating it needs these roles already.
export const setupScope: ScopeTemplate = {
  name: 'tenant-realm-admin-setup',
  clientRoles: [{ client: 'master-realm', roles: ['manage-clients', 'view-clients'] }],
};

// Read only: the realm permissions monitor reads users, groups, clients and roles, and needs view-realm for the realm
// roles, their holders and the realm's default role.
export const REALM_VIEW_SCOPE = 'realm-{realm}-view';

// Predefined scopes; `{realm}` in a scope name or client ID is replaced with the tenant realm.
export const scopes: ScopeTemplate[] = [
  {
    name: 'realm-{realm}-all',
    clientRoles: [{ client: '{realm}-realm', roles: '*' }],
  },
  {
    name: REALM_VIEW_SCOPE,
    clientRoles: [{ client: '{realm}-realm', roles: ['view-users', 'view-clients', 'view-realm'] }],
  },
];
