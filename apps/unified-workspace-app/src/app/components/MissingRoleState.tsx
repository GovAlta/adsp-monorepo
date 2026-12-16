import { EmptyState } from './EmptyState';

interface MissingRoleStateProps {
  page: string;
  roleName?: string;
}

export function MissingRoleState({ page, roleName }: MissingRoleStateProps) {
  return (
    <EmptyState
      icon="lock-closed"
      heading={`You don't have access to ${page}`}
      description={`${page} needs ${roleName ? `the ${roleName} role` : 'a role'} in a tenant. Ask the tenant administrator to grant it.`}
    />
  );
}
