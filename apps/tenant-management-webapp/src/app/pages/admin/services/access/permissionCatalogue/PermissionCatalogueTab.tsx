import React, { FunctionComponent, useCallback, useEffect, useMemo, useState } from 'react';
import {
  GoabAccordion,
  GoabButton,
  GoabButtonGroup,
  GoabCallout,
  GoabCircularProgress,
  GoabContainer,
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
const COLUMN_WIDTHS = ['19%', '14%', '25%', '34%', '8%'];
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

// IDs and paths have no spaces. Break opportunities at dots and slashes keep them from overflowing the cell.
function withBreaks(text: string, boundary: RegExp): React.ReactNode[] {
  return text.split(boundary).flatMap((part, index) => (index === 0 ? [part] : [<wbr key={index} />, part]));
}

const groupKey = (service: string, groupId: string) => `${service}:${groupId}`;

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
  const [saving, setSaving] = useState(false);
  const [openGroups, setOpenGroups] = useState<Set<string>>(new Set());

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
  const visibleGroups = useMemo(
    () => sections.flatMap(({ service, groups }) => groups.map(({ group }) => groupKey(service, group.id))),
    [sections],
  );
  const allOpen = visibleGroups.length > 0 && visibleGroups.every((key) => openGroups.has(key));
  const filtering = !!search.trim() || !!service;

  // A search or service filter opens the groups it matches, so the matches are not hidden in closed groups.
  useEffect(() => {
    if (filtering) {
      setOpenGroups(new Set(visibleGroups));
    }
  }, [filtering, visibleGroups]);

  const setGroupOpen = (key: string, open: boolean) =>
    setOpenGroups((current) => {
      const next = new Set(current);
      if (open) {
        next.add(key);
      } else {
        next.delete(key);
      }
      return next;
    });

  const open = (next: Dialog) => {
    setSaveError(null);
    setDialog(next);
  };
  const close = () => {
    setSaveError(null);
    setDialog(null);
  };

  const save = async (
    next: PermissionCatalogue,
    { entryPath, closeOnFailure = false }: { entryPath?: string; closeOnFailure?: boolean } = {},
  ) => {
    const { lastChange, ...content } = next;
    const errors = validateCatalogue(content);
    if (errors.length) {
      setSaveError({ message: 'The permission catalogue is not valid.', errors, entryPath });
      if (closeOnFailure) {
        setDialog(null);
      }
      return;
    }
    setSaving(true);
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
      setSaveError({ ...toSaveError(err), entryPath });
      if (closeOnFailure) {
        setDialog(null);
      }
    } finally {
      setSaving(false);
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
            {visibleGroups.length > 0 && (
              <GoabButton
                type="tertiary"
                size="compact"
                leadingIcon={allOpen ? 'chevron-up' : 'chevron-down'}
                onClick={() => setOpenGroups(allOpen ? new Set() : new Set(visibleGroups))}
                testId="toggle-all-groups"
              >
                {allOpen ? 'Collapse all' : 'Expand all'}
              </GoabButton>
            )}
          </Toolbar>

          {catalogue.permissions.length === 0 && <p>No permissions yet.</p>}

          {sections.map(({ service: sectionService, groups }) => (
            <GoabContainer
              key={sectionService}
              type="interactive"
              accent="thick"
              mb="xl"
              title={<ServiceHeading>{sectionService}</ServiceHeading>}
              testId={`permission-service-${sectionService}`}
            >
              {groups.map(({ group, permissions }) => {
                const key = groupKey(group.service, group.id);
                return (
                  <GoabAccordion
                    key={group.id}
                    heading={group.name}
                    secondaryText={`${permissions.length} ${permissions.length === 1 ? 'permission' : 'permissions'}`}
                    open={openGroups.has(key)}
                    onChange={(isOpen) => setGroupOpen(key, isOpen)}
                    actions={
                      <Actions>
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
                      </Actions>
                    }
                    testId={`permission-group-${group.service}-${group.id}`}
                  >
                    <GroupBody>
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
                              <td>{withBreaks(permission.id, /(?<=\.)/)}</td>
                              <td>{permission.name}</td>
                              <td>{permission.description}</td>
                              <td>
                                {permission.endpoints.map(({ method, path }) => (
                                  <Endpoint key={`${method} ${path}`}>
                                    <span>{method}</span> <span>{withBreaks(path, /(?=\/)/)}</span>
                                  </Endpoint>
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
                    </GroupBody>
                  </GoabAccordion>
                );
              })}
            </GoabContainer>
          ))}

          {dialog?.kind === 'permission' && (
            <PermissionModal
              catalogue={catalogue}
              permission={dialog.permission}
              error={saveError}
              saving={saving}
              onSave={(permission, originalId) => {
                setGroupOpen(groupKey(permission.service, permission.group), true);
                const next = upsertPermission(catalogue, permission, originalId);
                save(next, { entryPath: `permissions[${next.permissions.indexOf(permission)}]` });
              }}
              onCancel={close}
              onSignIn={onSignIn}
            />
          )}
          {dialog?.kind === 'group' && (
            <GroupModal
              group={dialog.group}
              error={saveError}
              saving={saving}
              onSave={(group, original) => {
                const next = upsertGroup(catalogue, group, original);
                save(next, { entryPath: `groups[${next.groups.indexOf(group)}]` });
              }}
              onCancel={close}
              onSignIn={onSignIn}
            />
          )}
          {dialog?.kind === 'delete-permission' && (
            <DeleteModal
              isOpen={true}
              title="Delete permission"
              isDeleting={saving}
              content={
                <>
                  <p>{`Delete ${dialog.id}? A permission that an application registration grants cannot be deleted.`}</p>
                  <SaveErrorCallout error={saveError} onSignIn={onSignIn} />
                </>
              }
              onDelete={() => save(removePermission(catalogue, dialog.id))}
              onCancel={close}
            />
          )}
          {dialog?.kind === 'delete-group' && (
            <DeleteModal
              isOpen={true}
              title="Delete group"
              isDeleting={saving}
              content={`Delete the group ${dialog.group.name}?`}
              onDelete={() =>
                save(removeGroup(catalogue, dialog.group.service, dialog.group.id), { closeOnFailure: true })
              }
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
  display: flex;
  justify-content: space-between;
  align-items: flex-end;
  margin-bottom: var(--goa-space-xl);
`;

// The doubled class outranks the page's h3 margin and size rules, so the name keeps the header font and the
// header centers it vertically.
const ServiceHeading = styled.h3`
  && {
    margin: 0;
    font: inherit;
    font-size: var(--goa-font-size-5);
    color: inherit;
  }
`;

const GroupBody = styled.div`
  td {
    overflow-wrap: anywhere;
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
  display: grid;
  grid-template-columns: 6ch 1fr;
  column-gap: 1ch;

  & + & {
    margin-top: var(--goa-space-xs);
  }
`;
