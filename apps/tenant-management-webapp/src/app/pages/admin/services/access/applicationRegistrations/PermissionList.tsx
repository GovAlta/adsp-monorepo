import React, { FunctionComponent, useMemo } from 'react';
import { GoabBadge } from '@abgov/react-components';
import type { Permission, PermissionEndpoint, TenantCatalogue } from '@core-services/permission-catalogue';
import styled from 'styled-components';

export const endpointText = ({ method, path }: PermissionEndpoint) => `${method} ${path}`;

interface PermissionListProps {
  permissionIds: string[];
  catalogue: TenantCatalogue;
  unknownPermissions: string[];
  testIdPrefix: string;
}

export const PermissionList: FunctionComponent<PermissionListProps> = ({
  permissionIds,
  catalogue,
  unknownPermissions,
  testIdPrefix,
}) => {
  const permissionById = useMemo(
    () => new Map<string, Permission>(catalogue.permissions.map((permission) => [permission.id, permission])),
    [catalogue],
  );

  return (
    <List>
      {permissionIds.map((id) => (
        <li key={id} data-testid={`${testIdPrefix}-${id}`}>
          <strong>{id}</strong>
          {unknownPermissions.includes(id) ? (
            <GoabBadge type="important" content="Not in catalogue" icon={false} />
          ) : (
            <Endpoints>
              {(permissionById.get(id)?.endpoints ?? []).map((endpoint, index) => (
                <React.Fragment key={endpointText(endpoint)}>
                  {index > 0 && ', '}
                  <code>{endpointText(endpoint)}</code>
                </React.Fragment>
              ))}
            </Endpoints>
          )}
        </li>
      ))}
    </List>
  );
};

const List = styled.ul`
  display: flex;
  flex-direction: column;
  gap: var(--goa-space-xs);
  margin: var(--goa-space-s) 0 0;
  padding: 0;
  list-style: none;

  li {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    column-gap: var(--goa-space-s);
  }
`;

const Endpoints = styled.span`
  overflow-wrap: anywhere;
`;
