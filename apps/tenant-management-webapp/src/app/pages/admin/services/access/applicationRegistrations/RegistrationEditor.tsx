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
} from '@abgov/react-components';
import type { GoabCheckboxOnChangeDetail, GoabDropdownOnChangeDetail } from '@abgov/ui-components-common';
import {
  findRegistrationIssues,
  normalizeRoles,
  Permission,
  PermissionEndpoint,
  RegistrationRoles,
  RegistrationView,
  TenantCatalogue,
  validateRegistration,
} from '@core-services/permission-catalogue';
import styled from 'styled-components';
import {
  RegistrationApi,
  RegistrationConflictError,
  RegistrationNotFoundError,
  RegistrationValidationError,
} from './registrationApi';
import { removeUnknown, setGroup } from './registrationEdits';
import { EditTarget, REGISTRATION_GONE_MESSAGE, targetClientId } from './types';

interface RegistrationEditorProps {
  api: RegistrationApi;
  target: EditTarget;
  catalogue: TenantCatalogue;
  onDone: (saved: boolean, notice?: string) => void;
}

const CONFLICT_MESSAGE = 'Someone else saved this registration. Reload it to see their changes.';
const serviceLabel = (service: string) => service.split(':').pop();
const endpointText = ({ method, path }: PermissionEndpoint) => `${method} ${path}`;
const permissionsText = (count: number) => (count ? `${count} permission${count === 1 ? '' : 's'}` : 'not mapped');

export const RegistrationEditor: FunctionComponent<RegistrationEditorProps> = ({ api, target, catalogue, onDone }) => {
  const clientId = targetClientId(target);
  const [saved, setSaved] = useState<RegistrationView | undefined>('view' in target ? target.view : undefined);
  const clientRoles = saved ? saved.clientRoles : 'client' in target ? target.client.roles : [];
  const clientMissing = !!saved?.issues.clientMissing;
  const [roles, setRoles] = useState<RegistrationRoles>(saved?.roles ?? {});
  const [enabled, setEnabled] = useState(saved?.enabled ?? false);
  const [selectedRole, setSelectedRole] = useState<string>(clientRoles[0]);
  const services = useMemo<string[]>(
    () => Array.from(new Set<string>(catalogue.groups.map(({ service }) => service))),
    [catalogue],
  );
  const [service, setService] = useState<string>(services[0]);
  const [conflict, setConflict] = useState(false);
  const [serverErrors, setServerErrors] = useState<string[]>([]);
  const [error, setError] = useState<string>();
  const [saving, setSaving] = useState(false);

  const permissionIds = useMemo(() => catalogue.permissions.map(({ id }) => id), [catalogue]);
  const permissionById = useMemo(
    () => new Map<string, Permission>(catalogue.permissions.map((permission) => [permission.id, permission])),
    [catalogue],
  );
  const current = { clientId, enabled, roles };
  const issues = findRegistrationIssues(current, { clientRoles: clientMissing ? null : clientRoles, permissionIds });
  const errors = validateRegistration(current, { clientRoles, permissionIds });
  const hasUnknown = issues.unknownRoles.length > 0 || issues.unknownPermissions.length > 0;

  const rolePermissions = roles[selectedRole] ?? [];
  const servicePermissions = catalogue.permissions.filter((permission) => permission.service === service);
  const serviceGroups = catalogue.groups.filter((group) => group.service === service);
  const selectedInService = servicePermissions.filter(({ id }) => rolePermissions.includes(id)).length;

  const reload = async () => {
    setConflict(false);
    try {
      const reloaded = (await api.list()).find((view) => view.clientId === clientId);
      if (!reloaded) {
        onDone(false, REGISTRATION_GONE_MESSAGE);
        return;
      }
      setSaved(reloaded);
      setRoles(reloaded.roles);
      setEnabled(reloaded.enabled);
    } catch (err) {
      setError((err as Error).message);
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
        });
      } else {
        await api.create({ clientId, roles: normalizeRoles(roles) });
      }
      onDone(true);
    } catch (err) {
      if (err instanceof RegistrationNotFoundError) {
        onDone(false, REGISTRATION_GONE_MESSAGE);
      } else if (err instanceof RegistrationConflictError) {
        setConflict(true);
      } else if (err instanceof RegistrationValidationError) {
        setServerErrors(err.errors.map(({ message }) => message));
      } else {
        setError((err as Error).message);
      }
    } finally {
      setSaving(false);
    }
  };

  const clientName = saved?.clientName ?? ('client' in target ? target.client.name : undefined);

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
      </GoabContainer>

      <ContainerGap>
        <GoabContainer type="non-interactive" accent="filled" padding="relaxed">
          <CardHeader>
            <h3>Role permissions</h3>
            <Secondary>
              Roles of the {clientId} client in Keycloak. To add a role, create it on the client in Keycloak.
            </Secondary>
          </CardHeader>

          {clientMissing ? (
            <GoabCallout type="information" size="medium" testId="registration-client-missing">
              This client is no longer in the realm. Its registration grants nothing. Delete it from the list.
            </GoabCallout>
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
                  <SummaryList>
                    {rolePermissions.map((id) => (
                      <li key={id} data-testid={`registration-summary-${id}`}>
                        <strong>{id}</strong>
                        {issues.unknownPermissions.includes(id) ? (
                          <GoabBadge type="important" content="Not in catalogue" icon={false} />
                        ) : (
                          <SummaryEndpoints>
                            {(permissionById.get(id)?.endpoints ?? []).map((endpoint, index) => (
                              <React.Fragment key={endpointText(endpoint)}>
                                {index > 0 && ', '}
                                <code>{endpointText(endpoint)}</code>
                              </React.Fragment>
                            ))}
                          </SummaryEndpoints>
                        )}
                      </li>
                    ))}
                  </SummaryList>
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
            heading="This registration changed"
            testId="registration-conflict"
          >
            {CONFLICT_MESSAGE}
            <GoabButtonGroup alignment="start" mt="s">
              <GoabButton type="secondary" size="compact" onClick={reload} testId="registration-reload">
                Reload
              </GoabButton>
            </GoabButtonGroup>
          </GoabCallout>
        </CalloutSpacing>
      )}
      {error && (
        <CalloutSpacing>
          <GoabCallout type="emergency" size="medium" heading="Application registration" testId="registration-error">
            {error}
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

const SummaryList = styled.ul`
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

const SummaryEndpoints = styled.span`
  overflow-wrap: anywhere;
`;
