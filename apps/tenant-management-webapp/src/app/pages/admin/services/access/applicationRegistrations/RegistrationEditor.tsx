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
} from '@abgov/react-components';
import type { GoabCheckboxOnChangeDetail, GoabDropdownOnChangeDetail } from '@abgov/ui-components-common';
import {
  findRegistrationIssues,
  normalizeRoles,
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
import { removeUnknown, setGroup, togglePermission } from './registrationEdits';
import { EditTarget, REGISTRATION_GONE_MESSAGE, targetClientId } from './types';

interface RegistrationEditorProps {
  api: RegistrationApi;
  target: EditTarget;
  catalogue: TenantCatalogue;
  onDone: (saved: boolean, notice?: string) => void;
}

const CONFLICT_MESSAGE = 'Someone else saved this registration. Reload it to see their changes.';
const serviceLabel = (service: string) => service.split(':').pop();
const permissionsText = (count: number) => (count ? `${count} permission${count === 1 ? '' : 's'}` : 'Not mapped');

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
      <GoabButton
        type="tertiary"
        size="compact"
        leadingIcon="arrow-back"
        onClick={() => onDone(false)}
        testId="registration-editor-back"
      >
        Back to application registrations
      </GoabButton>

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
        <section aria-labelledby="registration-proxy-title">
          <CardHeader>
            <h3 id="registration-proxy-title">Proxy</h3>
          </CardHeader>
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
        </section>
      </GoabContainer>

      <ContainerGap>
        <GoabContainer type="non-interactive" accent="filled" padding="relaxed">
          <CardHeader>
            <h3>Role permissions</h3>
          </CardHeader>
          <Columns>
            <section aria-labelledby="registration-roles-title">
              <h4 id="registration-roles-title">Application roles</h4>
              <Secondary>
                Roles of the {clientId} client in Keycloak. To add a role, create it on the client in Keycloak.
              </Secondary>
              <RoleList>
                {clientRoles.map((role) => (
                  <RoleButton
                    key={role}
                    type="button"
                    aria-pressed={role === selectedRole}
                    onClick={() => setSelectedRole(role)}
                    data-testid={`registration-role-${role}`}
                  >
                    <strong>{role}</strong>
                    <span>{permissionsText((roles[role] ?? []).length)}</span>
                  </RoleButton>
                ))}
              </RoleList>
            </section>

            {selectedRole && (
              <section aria-labelledby="registration-permissions-title">
                <h4 id="registration-permissions-title">Permissions for {selectedRole}</h4>
                <Summary data-testid="registration-summary">
                  <strong>Selected in all services ({rolePermissions.length})</strong>
                  {rolePermissions.length > 0 && (
                    <Chips>
                      {rolePermissions.map((id) => (
                        <Chip key={id}>{issues.unknownPermissions.includes(id) ? `${id} · not in catalogue` : id}</Chip>
                      ))}
                    </Chips>
                  )}
                </Summary>

                <ServiceRow>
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
                  <Secondary data-testid="registration-selected-count">
                    {selectedInService} of {servicePermissions.length} selected
                  </Secondary>
                </ServiceRow>

                {serviceGroups.map((group) => {
                  const groupIds = servicePermissions.filter((p) => p.group === group.id).map(({ id }) => id);
                  const selectedInGroup = groupIds.filter((id) => rolePermissions.includes(id)).length;
                  return (
                    <GoabAccordion
                      key={group.id}
                      heading={group.name}
                      mb="s"
                      headingContent={
                        <GoabBadge
                          type="information"
                          content={`${selectedInGroup} / ${groupIds.length}`}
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
                      <Permissions>
                        {servicePermissions
                          .filter((permission) => permission.group === group.id)
                          .map((permission) => (
                            <GoabCheckbox
                              key={permission.id}
                              name={permission.id}
                              text={permission.id}
                              description={`${permission.name}. ${permission.description}`}
                              checked={rolePermissions.includes(permission.id)}
                              onChange={() => setRoles(togglePermission(roles, selectedRole, permission.id))}
                              testId={`registration-permission-${permission.id}`}
                            />
                          ))}
                      </Permissions>
                    </GoabAccordion>
                  );
                })}
              </section>
            )}
          </Columns>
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
    margin: 0;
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

const Columns = styled.div`
  display: flex;
  flex-wrap: wrap;
  gap: var(--goa-space-2xl);

  h4 {
    margin: 0 0 var(--goa-space-xs);
  }

  & > section:first-child {
    flex: 1 1 240px;
    max-width: 320px;
  }

  & > section:last-child {
    flex: 999 1 480px;
    min-width: 0;
  }
`;

const RoleList = styled.div`
  display: flex;
  flex-direction: column;
  gap: var(--goa-space-s);
  margin-top: var(--goa-space-m);
`;

const RoleButton = styled.button`
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: var(--goa-space-3xs);
  padding: var(--goa-space-s) var(--goa-space-m);
  border: 1px solid var(--goa-color-greyscale-400);
  border-radius: var(--goa-border-radius-m);
  background: var(--goa-color-greyscale-white);
  font: inherit;
  text-align: left;
  cursor: pointer;

  span {
    color: var(--goa-color-text-secondary);
  }

  &[aria-pressed='true'] {
    border: 2px solid var(--goa-color-interactive-default);
    background: var(--goa-color-info-background);
  }
`;

const Summary = styled.div`
  padding: var(--goa-space-m);
  border: 1px solid var(--goa-color-greyscale-200);
  border-radius: var(--goa-border-radius-m);
  background: var(--goa-color-greyscale-white);
  margin: var(--goa-space-m) 0 var(--goa-space-l);
`;

const Chips = styled.div`
  display: flex;
  flex-wrap: wrap;
  gap: var(--goa-space-xs);
  margin-top: var(--goa-space-s);
`;

const Chip = styled.span`
  padding: 0 var(--goa-space-xs);
  border-radius: var(--goa-border-radius-m);
  background: var(--goa-color-greyscale-100);
`;

const ServiceRow = styled.div`
  display: flex;
  flex-wrap: wrap;
  align-items: flex-end;
  justify-content: space-between;
  gap: var(--goa-space-m);
  margin-bottom: var(--goa-space-m);
`;

const Permissions = styled.div`
  display: flex;
  flex-direction: column;
  gap: var(--goa-space-m);
`;
