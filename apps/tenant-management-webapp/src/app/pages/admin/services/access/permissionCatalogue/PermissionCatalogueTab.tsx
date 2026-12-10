import React, { FunctionComponent, useCallback, useEffect, useMemo, useState } from 'react';
import {
  GoabButton,
  GoabButtonGroup,
  GoabCallout,
  GoabCircularProgress,
  GoabDropdown,
  GoabDropdownItem,
  GoabIconButton,
  GoabInput,
  GoabTemporaryNotificationCtrl,
  GoabTooltip,
} from '@abgov/react-components';
import { TemporaryNotification } from '@abgov/ui-components-common';
import type { GoabDropdownOnChangeDetail, GoabInputOnChangeDetail } from '@abgov/ui-components-common';
import {
  Permission,
  PermissionCatalogue,
  PermissionGroup,
  StoredCatalogue,
  validateCatalogue,
} from '@core-services/permission-catalogue';
import DataTable from '@components/DataTable';
import { DeleteModal } from '@components/DeleteModal';
import { CoreSessionExpiredError } from '@lib/coreSession';
import { RootState } from '@store/index';
import { useSelector } from 'react-redux';
import styled from 'styled-components';
import { catalogueServices, filterPermissions, groupByServiceAndGroup } from './catalogueView';
import {
  canRemoveGroup,
  GROUP_IN_USE_MESSAGE,
  removeGroup,
  removePermission,
  upsertGroup,
  upsertPermission,
} from './catalogueEdits';
import { GroupModal } from './GroupModal';
import { CatalogueConflictError, CatalogueValidationError, PermissionCatalogueApi } from './permissionCatalogueApi';
import { PermissionModal } from './PermissionModal';
import { SaveError, SaveErrorCallout } from './SaveErrorCallout';
import { createPermissionCatalogueApi } from './permissionCatalogueHttpApi';
import { useCoreSession } from './useCoreSession';

const ALL_SERVICES = '';
const COLUMN_WIDTHS = ['18%', '14%', '30%', '30%', '8%'];
const CONFLICT_MESSAGE =
  'Another admin changed the catalogue. Your change was not saved. Reload to see the latest version.';
const SESSION_EXPIRED_MESSAGE = 'Your ADSP admin session expired. Sign in again, then save.';

type Dialog =
  | { kind: 'permission'; permission?: Permission }
  | { kind: 'group'; group?: PermissionGroup }
  | { kind: 'delete-permission'; id: string }
  | { kind: 'delete-group'; group: PermissionGroup };

interface Props {
  api?: PermissionCatalogueApi;
  onSignIn?: () => void;
}

function toSaveError(err: unknown): SaveError {
  if (err instanceof CatalogueConflictError) {
    return { message: CONFLICT_MESSAGE };
  }
  if (err instanceof CatalogueValidationError) {
    return { message: err.message, errors: err.errors };
  }
  if (err instanceof CoreSessionExpiredError) {
    return { message: SESSION_EXPIRED_MESSAGE, signIn: true };
  }
  return { message: err instanceof Error ? err.message : 'The permission catalogue was not saved.' };
}

const ConnectedPermissionCatalogueTab: FunctionComponent = () => {
  const baseUrl = useSelector((state: RootState) => state.config.serviceUrls?.permissionCatalogueApiUrl);
  const { client } = useCoreSession();
  const api = useMemo(
    () =>
      createPermissionCatalogueApi(
        () => baseUrl,
        () => client.getToken(),
      ),
    [baseUrl, client],
  );
  return <PermissionCatalogueView api={api} onSignIn={() => client?.login()} />;
};

export const PermissionCatalogueTab: FunctionComponent<Props> = ({ api, onSignIn }) =>
  api ? <PermissionCatalogueView api={api} onSignIn={onSignIn} /> : <ConnectedPermissionCatalogueTab />;

const PermissionCatalogueView: FunctionComponent<{ api: PermissionCatalogueApi; onSignIn?: () => void }> = ({
  api,
  onSignIn,
}) => {
  const [stored, setStored] = useState<StoredCatalogue | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [service, setService] = useState(ALL_SERVICES);
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [saveError, setSaveError] = useState<SaveError | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setStored(await api.get());
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load the permission catalogue.');
    } finally {
      setLoading(false);
    }
  }, [api]);

  useEffect(() => {
    load();
  }, [load]);

  const catalogue = stored?.catalogue;
  const sections = useMemo(
    () =>
      catalogue
        ? groupByServiceAndGroup(catalogue, filterPermissions(catalogue, search, service || null), {
            includeEmpty: !search.trim() && !service,
          })
        : [],
    [catalogue, search, service],
  );

  const open = (next: Dialog) => {
    setSaveError(null);
    setDialog(next);
  };
  const close = () => {
    setSaveError(null);
    setDialog(null);
  };

  const save = async (next: PermissionCatalogue, closeOnFailure = false) => {
    const { lastChange, ...content } = next;
    const errors = validateCatalogue(content);
    if (errors.length) {
      setSaveError({ message: 'The permission catalogue is not valid.', errors });
      if (closeOnFailure) {
        setDialog(null);
      }
      return;
    }
    try {
      const result = await api.save({
        expectedRevision: stored.revision,
        expectedLastUpdated: stored.lastUpdated,
        catalogue: content,
      });
      setDialog(null);
      setSaveError(null);
      TemporaryNotification.show(result.changed ? 'Permission catalogue saved.' : 'No changes to save.', {
        type: 'success',
        duration: 'medium',
      });
      if (result.changed) {
        await load();
      }
    } catch (err) {
      setSaveError(toSaveError(err));
      if (closeOnFailure) {
        setDialog(null);
      }
    }
  };

  return (
    <section data-testid="permission-catalogue">
      <GoabTemporaryNotificationCtrl testId="permission-catalogue-notifications" />
      <p>
        Permissions that registered applications can grant to their roles. Each permission allows one or more service
        endpoints.
      </p>

      {error && (
        <GoabCallout type="emergency" heading="Permission catalogue" testId="permission-catalogue-error">
          {error}
        </GoabCallout>
      )}

      {loading && <GoabCircularProgress visible={true} size="small" />}

      {!dialog && <SaveErrorCallout error={saveError} onSignIn={onSignIn} />}

      {catalogue && (
        <>
          <Filters>
            <GoabInput
              name="permission-search"
              type="search"
              size="compact"
              leadingIcon="search"
              placeholder="Search permissions and endpoints"
              ariaLabel="Search permissions and endpoints"
              value={search}
              width="36ch"
              onChange={(detail: GoabInputOnChangeDetail) => setSearch(detail.value)}
              testId="permission-search"
            />
            <GoabDropdown
              name="permission-service-filter"
              size="compact"
              value={service}
              onChange={(detail: GoabDropdownOnChangeDetail) => setService(detail.value ?? ALL_SERVICES)}
              testId="permission-service-filter"
            >
              <GoabDropdownItem value={ALL_SERVICES} label="All services" />
              {catalogueServices(catalogue).map((value) => (
                <GoabDropdownItem key={value} value={value} label={value} />
              ))}
            </GoabDropdown>
          </Filters>

          <Toolbar>
            <GoabButtonGroup alignment="start">
              <GoabButton type="secondary" leadingIcon="add" onClick={() => open({ kind: 'group' })} testId="add-group">
                Add group
              </GoabButton>
              <GoabButton
                type="primary"
                leadingIcon="add"
                disabled={catalogue.groups.length === 0}
                onClick={() => open({ kind: 'permission' })}
                testId="add-permission"
              >
                Add permission
              </GoabButton>
            </GoabButtonGroup>
          </Toolbar>

          {catalogue.permissions.length === 0 && <p>No permissions yet.</p>}

          {sections.map(({ service: sectionService, groups }) => (
            <ServiceSection key={sectionService} data-testid={`permission-service-${sectionService}`}>
              <h3>{sectionService}</h3>
              {groups.map(({ group, permissions }) => (
                <GroupSection key={group.id}>
                  <GroupHeading>
                    <h4>{group.name}</h4>
                    <GoabIconButton
                      icon="create"
                      size="small"
                      title="Edit group"
                      ariaLabel={`Edit group ${group.name}`}
                      onClick={() => open({ kind: 'group', group })}
                      testId={`group-edit-${group.id}`}
                    />
                    {canRemoveGroup(catalogue, group.service, group.id) ? (
                      <GoabIconButton
                        icon="trash"
                        size="small"
                        title="Delete group"
                        ariaLabel={`Delete group ${group.name}`}
                        onClick={() => open({ kind: 'delete-group', group })}
                        testId={`group-delete-${group.id}`}
                      />
                    ) : (
                      <GoabTooltip content={GROUP_IN_USE_MESSAGE}>
                        <GoabIconButton
                          icon="trash"
                          size="small"
                          disabled={true}
                          ariaLabel={`Delete group ${group.name}`}
                          testId={`group-delete-${group.id}`}
                        />
                      </GoabTooltip>
                    )}
                  </GroupHeading>
                  {group.description && <GroupDescription>{group.description}</GroupDescription>}
                  <DataTable style={{ tableLayout: 'fixed' }}>
                    <colgroup>
                      {COLUMN_WIDTHS.map((width, index) => (
                        <col key={index} style={{ width }} />
                      ))}
                    </colgroup>
                    <thead>
                      <tr>
                        <th>ID</th>
                        <th>Name</th>
                        <th>Description</th>
                        <th>Endpoints</th>
                        <th>Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {permissions.map((permission) => (
                        <tr key={permission.id} data-testid={`permission-row-${permission.id}`}>
                          <td>{permission.id}</td>
                          <td>{permission.name}</td>
                          <td>{permission.description}</td>
                          <td>
                            {permission.endpoints.map(({ method, path }) => (
                              <Endpoint key={`${method} ${path}`}>{`${method} ${path}`}</Endpoint>
                            ))}
                          </td>
                          <td>
                            <Actions>
                              <GoabIconButton
                                icon="create"
                                size="small"
                                title="Edit"
                                ariaLabel={`Edit ${permission.id}`}
                                onClick={() => open({ kind: 'permission', permission })}
                                testId={`permission-edit-${permission.id}`}
                              />
                              <GoabIconButton
                                icon="trash"
                                size="small"
                                title="Delete"
                                ariaLabel={`Delete ${permission.id}`}
                                onClick={() => open({ kind: 'delete-permission', id: permission.id })}
                                testId={`permission-delete-${permission.id}`}
                              />
                            </Actions>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </DataTable>
                </GroupSection>
              ))}
            </ServiceSection>
          ))}

          {dialog?.kind === 'permission' && (
            <PermissionModal
              catalogue={catalogue}
              permission={dialog.permission}
              error={saveError}
              onSave={(permission, originalId) => save(upsertPermission(catalogue, permission, originalId))}
              onCancel={close}
              onSignIn={onSignIn}
            />
          )}
          {dialog?.kind === 'group' && (
            <GroupModal
              group={dialog.group}
              error={saveError}
              onSave={(group, original) => save(upsertGroup(catalogue, group, original))}
              onCancel={close}
              onSignIn={onSignIn}
            />
          )}
          {dialog?.kind === 'delete-permission' && (
            <DeleteModal
              isOpen={true}
              title="Delete permission"
              content={`Delete ${dialog.id}? Registered applications that grant it lose its access.`}
              onDelete={() => save(removePermission(catalogue, dialog.id), true)}
              onCancel={close}
            />
          )}
          {dialog?.kind === 'delete-group' && (
            <DeleteModal
              isOpen={true}
              title="Delete group"
              content={`Delete the group ${dialog.group.name}?`}
              onDelete={() => save(removeGroup(catalogue, dialog.group.service, dialog.group.id), true)}
              onCancel={close}
            />
          )}
        </>
      )}
    </section>
  );
};

const Filters = styled.div`
  display: flex;
  gap: var(--goa-space-m);
  margin-bottom: var(--goa-space-l);
`;

const Toolbar = styled.div`
  margin-bottom: var(--goa-space-xl);
`;

const ServiceSection = styled.section`
  margin-bottom: var(--goa-space-2xl);

  h3 {
    margin: 0 0 var(--goa-space-m);
  }
`;

const GroupSection = styled.div`
  margin-bottom: var(--goa-space-xl);
`;

const GroupHeading = styled.div`
  display: flex;
  gap: var(--goa-space-2xs);
  align-items: center;
  margin-bottom: var(--goa-space-xs);

  h4 {
    margin: 0 var(--goa-space-xs) 0 0;
  }
`;

const GroupDescription = styled.p`
  margin: 0 0 var(--goa-space-s);
`;

const Actions = styled.div`
  display: flex;
  gap: var(--goa-space-2xs);
`;

const Endpoint = styled.code`
  display: block;
  overflow-wrap: anywhere;
`;
