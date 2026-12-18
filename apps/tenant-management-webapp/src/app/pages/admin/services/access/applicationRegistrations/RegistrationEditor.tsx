import React, { FunctionComponent, useMemo, useState } from 'react';
import {
  GoabAccordion,
  GoabBadge,
  GoabButton,
  GoabButtonGroup,
  GoabCallout,
  GoabCheckbox,
  GoabContainer,
  GoabDropdown,
  GoabDropdownItem,
  GoabFormItem,
  GoabLink,
  GoabText,
} from '@abgov/react-components';
import type { GoabCheckboxOnChangeDetail, GoabDropdownOnChangeDetail } from '@abgov/ui-components-common';
import {
  findRegistrationIssues,
  normalizeRoles,
  RegistrationRoles,
  RegistrationView,
  TenantCatalogue,
  TenantScope,
  validateRegistration,
} from '@core-services/permission-catalogue';
import styled from 'styled-components';
import {
  RegistrationApi,
  RegistrationConflictError,
  RegistrationNotFoundError,
  RegistrationTenant,
  RegistrationValidationError,
} from './registrationApi';
import { AddRoleControl } from './AddRoleControl';
import { endpointText, PermissionList } from './PermissionList';
import { TenantScopeControl } from './TenantScopeControl';
import { removeUnknown, setGroup } from './registrationEdits';
import { CoreSessionExpiredError } from '@lib/coreSession';
import { CORE_SESSION_EXPIRED_SAVE_MESSAGE, EditTarget, REGISTRATION_GONE_MESSAGE, targetClientId } from './types';

interface RegistrationEditorProps {
  api: RegistrationApi;
  target: EditTarget;
  catalogue: TenantCatalogue;
  // Set for a core registration: the editor then shows the tenant scope and saves it.
  tenants?: RegistrationTenant[];
  /** Set when the admin can create client roles on the client. */
  canCreateRoles?: boolean;
  onSignIn?: () => void;
  onDone: (saved: boolean, notice?: string) => void;
}

const serviceLabel = (service: string) => service.split(':').pop();
const permissionsText = (count: number) => (count ? `${count} permission${count === 1 ? '' : 's'}` : 'not mapped');

export const RegistrationEditor: FunctionComponent<RegistrationEditorProps> = ({
  api,
  target,
  catalogue,
  tenants,
  canCreateRoles = false,
  onSignIn,
  onDone,
}) => {
  const clientId = targetClientId(target);
  const [saved, setSaved] = useState<RegistrationView | undefined>('view' in target ? target.view : undefined);
  const [addedRoles, setAddedRoles] = useState<string[]>([]);
  const loadedRoles = saved ? saved.clientRoles : 'client' in target ? target.client.roles : [];
  const clientRoles = Array.from(new Set([...loadedRoles, ...addedRoles]));
  const clientMissing = !!saved?.issues.clientMissing;
  const [roles, setRoles] = useState<RegistrationRoles>(saved?.roles ?? {});
  const [enabled, setEnabled] = useState(saved?.enabled ?? false);
  const [tenantScope, setTenantScope] = useState<TenantScope>(
    saved?.tenantScope ?? { type: 'selected', tenantIds: [] },
  );
  const [selectedRole, setSelectedRole] = useState<string>(clientRoles[0]);
  const services = useMemo<string[]>(
    () => Array.from(new Set<string>(catalogue.groups.map(({ service }) => service))),
    [catalogue],
  );
  const [service, setService] = useState<string>(services[0]);
  const [conflict, setConflict] = useState<string>();
  const [serverErrors, setServerErrors] = useState<string[]>([]);
  const [error, setError] = useState<string>();
  const [signIn, setSignIn] = useState(false);
  const showError = (err: unknown) => {
    const expired = err instanceof CoreSessionExpiredError;
    setError(expired ? CORE_SESSION_EXPIRED_SAVE_MESSAGE : (err as Error).message);
    setSignIn(expired);
  };
  const [saving, setSaving] = useState(false);

  const permissionIds = useMemo(() => catalogue.permissions.map(({ id }) => id), [catalogue]);
  const current = { clientId, enabled, roles };
  const issues = findRegistrationIssues(current, { clientRoles: clientMissing ? null : clientRoles, permissionIds });
  const errors = validateRegistration(current, { clientRoles, permissionIds });
  const hasUnknown = issues.unknownRoles.length > 0 || issues.unknownPermissions.length > 0;

  const rolePermissions = roles[selectedRole] ?? [];
  const servicePermissions = catalogue.permissions.filter((permission) => permission.service === service);
  const serviceGroups = catalogue.groups.filter((group) => group.service === service);
  const selectedInService = servicePermissions.filter(({ id }) => rolePermissions.includes(id)).length;

  const reload = async () => {
    setConflict(undefined);
    try {
      const reloaded = (await api.list()).find((view) => view.clientId === clientId);
      if (!reloaded) {
        onDone(false, REGISTRATION_GONE_MESSAGE);
        return;
      }
      setSaved(reloaded);
      setRoles(reloaded.roles);
      setEnabled(reloaded.enabled);
      setTenantScope(reloaded.tenantScope);
    } catch (err) {
      showError(err);
    }
  };

  const save = async () => {
    setSaving(true);
    setServerErrors([]);
    setError(undefined);
    try {
      if (saved) {
        await api.update(clientId, {
          enabled,
          roles: normalizeRoles(roles),
          expectedLastChangeAt: saved.lastChange?.at ?? null,
          ...(tenants ? { tenantScope } : {}),
        });
      } else {
        await api.create({ clientId, roles: normalizeRoles(roles), ...(tenants ? { tenantScope } : {}) });
      }
      onDone(true);
    } catch (err) {
      if (err instanceof RegistrationNotFoundError) {
        onDone(false, REGISTRATION_GONE_MESSAGE);
      } else if (err instanceof RegistrationConflictError) {
        setConflict((err as Error).message);
      } else if (err instanceof RegistrationValidationError) {
        setServerErrors(err.errors.map(({ message }) => message));
      } else {
        showError(err);
      }
    } finally {
      setSaving(false);
    }
  };

  const clientName = saved?.clientName ?? ('client' in target ? target.client.name : undefined);

  const addRole = async (name: string) => {
    const created = await api.createClientRole(clientId, name);
    setAddedRoles((current) => [...current, created]);
    setSelectedRole(created);
  };
  const addRoleControl = canCreateRoles && <AddRoleControl clientId={clientId} roles={clientRoles} onAdd={addRole} />;

  return (
    <section data-testid="registration-editor">
      <GoabLink leadingIcon="arrow-back" testId="registration-editor-back">
        <a
          href="#application-registrations"
          onClick={(event) => {
            event.preventDefault();
            onDone(false);
          }}
        >
          Back to application registrations
        </a>
      </GoabLink>

      <PageHeader>
        <div>
          <h2>{clientId}</h2>
          {clientName && <Secondary>{clientName}</Secondary>}
        </div>
        <GoabBadge
          type={enabled ? 'success' : 'archived'}
          content={enabled ? 'Proxy on' : 'Proxy off'}
          icon={false}
          testId="registration-state"
        />
      </PageHeader>

      {hasUnknown && (
        <CalloutSpacing>
          <GoabCallout
            type="important"
            size="medium"
            heading="Not in the catalogue or on the client"
            testId="registration-unknown"
          >
            {[...issues.unknownPermissions, ...issues.unknownRoles].join(', ')} cannot grant anything. The ADSP Proxy
            grants nothing for them. Remove them before you save.
            <GoabButtonGroup alignment="start" mt="s">
              <GoabButton
                type="secondary"
                size="compact"
                onClick={() => setRoles(removeUnknown(roles, issues))}
                testId="registration-remove-unknown"
              >
                Remove
              </GoabButton>
            </GoabButtonGroup>
          </GoabCallout>
        </CalloutSpacing>
      )}

      <GoabContainer type="non-interactive" accent="filled" padding="relaxed">
        <GoabFormItem label="Proxy">
          <GoabCheckbox
            name="enabled"
            text="Use these permissions for this app's requests"
            description={
              saved
                ? 'When off, the ADSP Proxy treats this app as unregistered, and its users keep their current authorization. You can turn it on only when at least one role has a permission.'
                : 'A new registration starts off. You can turn it on after the first save.'
            }
            checked={enabled}
            disabled={!saved}
            onChange={(detail: GoabCheckboxOnChangeDetail) => setEnabled(detail.checked)}
            testId="registration-enabled"
          />
        </GoabFormItem>
        {tenants && <TenantScopeControl value={tenantScope} tenants={tenants} onChange={setTenantScope} />}
      </GoabContainer>

      <ContainerGap>
        <GoabContainer type="non-interactive" accent="filled" padding="relaxed">
          <CardHeader>
            <h3>Role permissions</h3>
            <Secondary>
              {canCreateRoles
                ? `Roles of the ${clientId} client in Keycloak.`
                : `Roles of the ${clientId} client in Keycloak. To add a role, create it on the client in Keycloak.`}
            </Secondary>
          </CardHeader>

          {clientMissing ? (
            <GoabCallout type="information" size="medium" testId="registration-client-missing">
              This client is no longer in the realm. Its registration grants nothing. Delete it from the list.
            </GoabCallout>
          ) : clientRoles.length === 0 && canCreateRoles ? (
            <>
              <GoabText as="p" mt="none" mb="l" testId="registration-no-roles">
                This client has no roles yet. Add its first role.
              </GoabText>
              {addRoleControl}
            </>
          ) : clientRoles.length === 0 ? (
            <GoabCallout type="information" size="medium" testId="registration-no-roles">
              This client has no roles yet. Create its roles in Keycloak, then open this page again.
            </GoabCallout>
          ) : (
            <>
              <Selectors>
                <GoabFormItem label="Application role">
                  <GoabDropdown
                    name="role"
                    value={selectedRole}
                    width="40ch"
                    onChange={(detail: GoabDropdownOnChangeDetail) => setSelectedRole(detail.value as string)}
                    testId="registration-role"
                  >
                    {clientRoles.map((role) => (
                      <GoabDropdownItem
                        key={role}
                        value={role}
                        label={`${role} (${permissionsText((roles[role] ?? []).length)})`}
                      />
                    ))}
                  </GoabDropdown>
                </GoabFormItem>
                <GoabFormItem label="Service">
                  <GoabDropdown
                    name="service"
                    value={service}
                    onChange={(detail: GoabDropdownOnChangeDetail) => setService(detail.value as string)}
                    testId="registration-service"
                  >
                    {services.map((id) => (
                      <GoabDropdownItem key={id} value={id} label={serviceLabel(id)} />
                    ))}
                  </GoabDropdown>
                </GoabFormItem>
              </Selectors>
              {addRoleControl}

              <Summary data-testid="registration-summary">
                <SummaryHeader>
                  <strong>
                    Permissions of {selectedRole} in all services ({rolePermissions.length})
                  </strong>
                  <Secondary data-testid="registration-selected-count">
                    {selectedInService} of {servicePermissions.length} selected
                  </Secondary>
                </SummaryHeader>
                {rolePermissions.length > 0 && (
                  <PermissionList
                    permissionIds={rolePermissions}
                    catalogue={catalogue}
                    unknownPermissions={issues.unknownPermissions}
                    testIdPrefix="registration-summary"
                  />
                )}
              </Summary>

              {serviceGroups.map((group) => {
                const groupPermissions = servicePermissions.filter((permission) => permission.group === group.id);
                const groupIds = groupPermissions.map(({ id }) => id);
                const selectedInGroup = groupIds.filter((id) => rolePermissions.includes(id));
                return (
                  <GoabAccordion
                    key={group.id}
                    heading={group.name}
                    mb="s"
                    headingContent={
                      <GoabBadge
                        type="information"
                        content={`${selectedInGroup.length} / ${groupIds.length}`}
                        icon={false}
                      />
                    }
                    testId={`registration-group-${group.id}`}
                  >
                    <GoabButtonGroup alignment="end" mb="s">
                      <GoabButton
                        type="tertiary"
                        size="compact"
                        onClick={() => setRoles(setGroup(roles, selectedRole, groupIds, true))}
                        testId={`registration-group-select-${group.id}`}
                      >
                        Select all
                      </GoabButton>
                      <GoabButton
                        type="tertiary"
                        size="compact"
                        onClick={() => setRoles(setGroup(roles, selectedRole, groupIds, false))}
                        testId={`registration-group-clear-${group.id}`}
                      >
                        Clear
                      </GoabButton>
                    </GoabButtonGroup>
                    {/* Not GoabCheckboxList: under React 18 its value array arrives as a string, which unchecks every box. */}
                    <GoabFormItem label={`${group.name} permissions`}>
                      <PermissionChecks role="group" aria-label={`${group.name} permissions`}>
                        {groupPermissions.map((permission) => (
                          <GoabCheckbox
                            key={permission.id}
                            name={permission.id}
                            value={permission.id}
                            checked={selectedInGroup.includes(permission.id)}
                            text={permission.id}
                            description={
                              <>
                                {`${permission.name}. ${permission.description}`}
                                {permission.endpoints?.length > 0 && (
                                  <EndpointLines>
                                    {permission.endpoints.map((endpoint) => (
                                      <li key={endpointText(endpoint)}>
                                        <code>{endpointText(endpoint)}</code>
                                      </li>
                                    ))}
                                  </EndpointLines>
                                )}
                              </>
                            }
                            onChange={(detail: GoabCheckboxOnChangeDetail) =>
                              setRoles(setGroup(roles, selectedRole, [permission.id], detail.checked))
                            }
                            testId={`registration-permission-${permission.id}`}
                          />
                        ))}
                      </PermissionChecks>
                    </GoabFormItem>
                  </GoabAccordion>
                );
              })}
            </>
          )}
        </GoabContainer>
      </ContainerGap>

      {(errors.length > 0 || serverErrors.length > 0) && (
        <CalloutSpacing>
          <GoabCallout
            type="emergency"
            size="medium"
            heading="The registration is not valid"
            testId="registration-errors"
          >
            <ul>
              {[...errors.map(({ message }) => message), ...serverErrors].map((message) => (
                <li key={message}>{message}</li>
              ))}
            </ul>
          </GoabCallout>
        </CalloutSpacing>
      )}
      {conflict && (
        <CalloutSpacing>
          <GoabCallout
            type="important"
            size="medium"
            heading="The registration was not saved"
            testId="registration-conflict"
          >
            {conflict}
            {saved && (
              <GoabButtonGroup alignment="start" mt="s">
                <GoabButton type="secondary" size="compact" onClick={reload} testId="registration-reload">
                  Reload
                </GoabButton>
              </GoabButtonGroup>
            )}
          </GoabCallout>
        </CalloutSpacing>
      )}
      {error && (
        <CalloutSpacing>
          <GoabCallout type="emergency" size="medium" heading="Application registration" testId="registration-error">
            {error}
            {signIn && onSignIn && (
              <GoabButtonGroup alignment="start" mt="s">
                <GoabButton type="secondary" size="compact" onClick={onSignIn} testId="registration-sign-in">
                  Sign in
                </GoabButton>
              </GoabButtonGroup>
            )}
          </GoabCallout>
        </CalloutSpacing>
      )}

      <GoabButtonGroup alignment="end" mt="l">
        <GoabButton type="secondary" onClick={() => onDone(false)} testId="registration-cancel">
          Cancel
        </GoabButton>
        <GoabButton type="primary" disabled={errors.length > 0 || saving} onClick={save} testId="registration-save">
          Save
        </GoabButton>
      </GoabButtonGroup>
    </section>
  );
};

const PageHeader = styled.div`
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--goa-space-m);
  margin: var(--goa-space-m) 0 var(--goa-space-l);

  h2 {
    margin: 0;
  }
`;

const CardHeader = styled.div`
  margin-bottom: var(--goa-space-l);

  h3 {
    margin: 0 0 var(--goa-space-xs);
  }
`;

const ContainerGap = styled.div`
  margin-top: var(--goa-space-l);
`;

const CalloutSpacing = styled.div`
  margin: var(--goa-space-m) 0;
`;

const Secondary = styled.div`
  color: var(--goa-color-text-secondary);
`;

const Selectors = styled.div`
  display: flex;
  flex-wrap: wrap;
  gap: var(--goa-space-l);
  margin-bottom: var(--goa-space-l);
`;

const Summary = styled.div`
  padding: var(--goa-space-m);
  border: 1px solid var(--goa-color-greyscale-200);
  border-radius: var(--goa-border-radius-m);
  background: var(--goa-color-greyscale-white);
  margin-bottom: var(--goa-space-l);
`;

const SummaryHeader = styled.div`
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  justify-content: space-between;
  gap: var(--goa-space-m);
`;

const PermissionChecks = styled.div`
  display: flex;
  flex-direction: column;
  gap: var(--goa-space-m);
`;

const EndpointLines = styled.ul`
  display: flex;
  flex-direction: column;
  gap: var(--goa-space-2xs);
  margin: var(--goa-space-xs) 0 0;
  padding: 0;
  list-style: none;
  overflow-wrap: anywhere;
`;
