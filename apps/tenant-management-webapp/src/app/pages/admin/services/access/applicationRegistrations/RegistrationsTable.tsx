import React, { FunctionComponent, useState } from 'react';
import type {
  RegistrationIssues,
  RegistrationView,
  TenantCatalogue,
  TenantScope,
} from '@core-services/permission-catalogue';
import DataTable from '@components/DataTable';
import { GoAContextMenu, GoAContextMenuIcon } from '@components/ContextMenu';
import styled from 'styled-components';
import { PermissionList } from './PermissionList';
import type { RegistrationTenant } from './registrationApi';

interface RegistrationsTableProps {
  registrations: RegistrationView[];
  catalogue: TenantCatalogue;
  // Set for core registrations: the table then shows each registration's tenant scope.
  tenants?: RegistrationTenant[];
  onEdit: (view: RegistrationView) => void;
  onDelete: (view: RegistrationView) => void;
}

const COLUMN_WIDTHS = ['28%', '12%', '12%', '10%', '26%', '12%'];
const CORE_COLUMN_WIDTHS = ['26%', '11%', '11%', '9%', '8%', '23%', '12%'];

const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? '' : 's'}`;

export function statusText({ clientMissing, unknownRoles, unknownPermissions }: RegistrationIssues): string {
  if (clientMissing) {
    return 'Client not found in this realm';
  }
  const parts = [
    unknownPermissions.length ? `${plural(unknownPermissions.length, 'permission')} not in catalogue` : '',
    unknownRoles.length ? `${plural(unknownRoles.length, 'role')} not on the client` : '',
  ].filter(Boolean);
  return parts.length ? parts.join(', ') : 'No issues';
}

export function scopeText(scope: TenantScope): string {
  if (scope.type === 'all') {
    return 'All tenants';
  }
  return scope.tenantIds.length ? plural(scope.tenantIds.length, 'tenant') : 'No tenants';
}

const appliesInText = (scope: TenantScope, tenants: RegistrationTenant[]) =>
  scope.type === 'all'
    ? 'Applies in: all tenants'
    : `Applies in: ${
        scope.tenantIds.map((id) => tenants.find((tenant) => tenant.id === id)?.name ?? id).join(', ') || 'no tenants'
      }`;

export function rolesMappedText({ roles, clientRoles }: RegistrationView): string {
  if (!clientRoles.length) {
    return String(Object.keys(roles).length);
  }
  const mapped = clientRoles.filter((role) => roles[role]?.length).length;
  return `${mapped} of ${clientRoles.length}`;
}

export const permissionCount = ({ roles }: RegistrationView): number => new Set(Object.values(roles).flat()).size;

const RegistrationRow: FunctionComponent<{
  view: RegistrationView;
  catalogue: TenantCatalogue;
  tenants?: RegistrationTenant[];
  onEdit: () => void;
  onDelete: () => void;
}> = ({ view, catalogue, tenants, onEdit, onDelete }) => {
  const [showDetails, setShowDetails] = useState(false);
  const { clientId, clientName, enabled, roles, clientRoles, issues } = view;
  const detailRoles = Array.from(new Set([...clientRoles, ...Object.keys(roles)]));

  return (
    <>
      <tr data-testid={`registration-row-${clientId}`}>
        <td>
          <ClientId>{clientId}</ClientId>
          <Secondary>{clientName ?? 'No name in Keycloak'}</Secondary>
        </td>
        {tenants && <td data-testid={`registration-scope-${clientId}`}>{scopeText(view.tenantScope)}</td>}
        <td data-testid={`registration-roles-${clientId}`}>{rolesMappedText(view)}</td>
        <td data-testid={`registration-permissions-${clientId}`}>{permissionCount(view)}</td>
        <td data-testid={`registration-proxy-${clientId}`}>{enabled ? 'On' : 'Off'}</td>
        <td data-testid={`registration-status-${clientId}`}>{statusText(issues)}</td>
        <td className="actionCol">
          <GoAContextMenu>
            <GoAContextMenuIcon
              type={showDetails ? 'eye-off' : 'eye'}
              title={showDetails ? 'Hide details' : 'Show details'}
              testId={`registration-details-${clientId}`}
              onClick={() => setShowDetails(!showDetails)}
            />
            <GoAContextMenuIcon type="create" title="Edit" testId={`registration-edit-${clientId}`} onClick={onEdit} />
            <GoAContextMenuIcon
              type="trash"
              title="Delete"
              testId={`registration-delete-${clientId}`}
              onClick={onDelete}
            />
          </GoAContextMenu>
        </td>
      </tr>
      {showDetails && (
        <tr data-testid={`registration-details-row-${clientId}`}>
          <td colSpan={tenants ? 7 : 6}>
            <Details>
              {tenants && (
                <div data-testid={`registration-details-scope-${clientId}`}>
                  {appliesInText(view.tenantScope, tenants)}
                </div>
              )}
              {detailRoles.map((role) => (
                <div key={role} data-testid={`registration-details-${clientId}-${role}`}>
                  <strong>{role}</strong>
                  {roles[role]?.length ? (
                    <PermissionList
                      permissionIds={roles[role]}
                      catalogue={catalogue}
                      unknownPermissions={issues.unknownPermissions}
                      testIdPrefix={`registration-details-${clientId}-${role}`}
                    />
                  ) : (
                    <Secondary>Not mapped</Secondary>
                  )}
                </div>
              ))}
            </Details>
          </td>
        </tr>
      )}
    </>
  );
};

export const RegistrationsTable: FunctionComponent<RegistrationsTableProps> = ({
  registrations,
  catalogue,
  tenants,
  onEdit,
  onDelete,
}) => (
  <DataTable data-testid="registrations-table" style={{ tableLayout: 'fixed' }}>
    <colgroup>
      {(tenants ? CORE_COLUMN_WIDTHS : COLUMN_WIDTHS).map((width, index) => (
        <col key={index} style={{ width }} />
      ))}
    </colgroup>
    <thead>
      <tr>
        <th>Application</th>
        {tenants && <th>Scope</th>}
        <th>Roles mapped</th>
        <th>Permissions</th>
        <th>Proxy</th>
        <th>Status</th>
        <th className="actionCol">Actions</th>
      </tr>
    </thead>
    <tbody>
      {registrations.map((view) => (
        <RegistrationRow
          key={view.clientId}
          view={view}
          catalogue={catalogue}
          tenants={tenants}
          onEdit={() => onEdit(view)}
          onDelete={() => onDelete(view)}
        />
      ))}
    </tbody>
  </DataTable>
);

const ClientId = styled.div`
  font-weight: var(--goa-font-weight-bold);
  overflow-wrap: anywhere;
`;

const Secondary = styled.div`
  color: var(--goa-color-text-secondary);
`;

const Details = styled.div`
  display: flex;
  flex-direction: column;
  gap: var(--goa-space-xs);
  padding: var(--goa-space-s) var(--goa-space-m);
  background: var(--goa-color-greyscale-50);
`;
