import React, { FunctionComponent, useCallback, useEffect, useMemo, useState } from 'react';
import {
  GoabButton,
  GoabButtonGroup,
  GoabCallout,
  GoabCircularProgress,
  GoabFormItem,
  GoabModal,
  GoabRadioGroup,
  GoabRadioItem,
} from '@abgov/react-components';
import type { GoabRadioGroupOnChangeDetail } from '@abgov/ui-components-common';
import type { RegistrableClient, RegistrationView, TenantCatalogue } from '@core-services/permission-catalogue';
import { useDispatch, useSelector } from 'react-redux';
import styled from 'styled-components';
import type { AppDispatch, RootState } from '@store/index';
import { getAccessToken } from '@store/tenant/actions';
import { CoreSessionExpiredError } from '@lib/coreSession';
import { useCoreSession } from '../permissionCatalogue/useCoreSession';
import { AddRegistrationModal } from './AddRegistrationModal';
import { RegistrationApi, RegistrationNotFoundError, RegistrationTenant } from './registrationApi';
import { createRegistrationApi, RegistrationApiMode } from './registrationHttpApi';
import { RegistrationsTable } from './RegistrationsTable';
import { RegistrationEditor } from './RegistrationEditor';
import { CORE_SESSION_EXPIRED_MESSAGE, EditTarget, REGISTRATION_GONE_MESSAGE } from './types';

interface ViewProps {
  api: RegistrationApi;
  mode: RegistrationApiMode;
  onSignIn?: () => void;
}

const ApplicationRegistrationsView: FunctionComponent<ViewProps> = ({ api, mode, onSignIn }) => {
  const [registrations, setRegistrations] = useState<RegistrationView[]>([]);
  const [catalogue, setCatalogue] = useState<TenantCatalogue>({ groups: [], permissions: [] });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string>();
  const [signIn, setSignIn] = useState(false);
  const [tenants, setTenants] = useState<RegistrationTenant[]>();
  const [notice, setNotice] = useState<string>();
  const [editing, setEditing] = useState<EditTarget>();
  const [deleting, setDeleting] = useState<RegistrationView>();
  const [clients, setClients] = useState<RegistrableClient[]>();
  const [clientsError, setClientsError] = useState<string>();
  const [adding, setAdding] = useState(false);

  const showError = (err: unknown) => {
    const expired = err instanceof CoreSessionExpiredError;
    setError(expired ? CORE_SESSION_EXPIRED_MESSAGE : (err as Error).message);
    setSignIn(expired);
  };

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [views, loadedCatalogue, loadedTenants] = await Promise.all([
        api.list(),
        api.getCatalogue(),
        mode === 'core' ? api.listTenants() : Promise.resolve(undefined),
      ]);
      setRegistrations(views);
      setCatalogue(loadedCatalogue);
      setTenants(loadedTenants);
      setError(undefined);
      setSignIn(false);
    } catch (err) {
      showError(err);
    } finally {
      setLoading(false);
    }
  }, [api, mode]);

  // The client list is read from Keycloak and can be slow, so it loads with the tab, not when the dialog opens.
  const loadClients = useCallback(async () => {
    try {
      setClients(await api.getClients());
      setClientsError(undefined);
    } catch (err) {
      setClientsError(err instanceof CoreSessionExpiredError ? CORE_SESSION_EXPIRED_MESSAGE : (err as Error).message);
    }
  }, [api]);

  useEffect(() => {
    load();
    loadClients();
  }, [load, loadClients]);

  const confirmDelete = async () => {
    const target = deleting;
    setDeleting(undefined);
    try {
      await api.delete(target.clientId);
      setRegistrations((current) => current.filter(({ clientId }) => clientId !== target.clientId));
      setNotice(undefined);
    } catch (err) {
      if (err instanceof RegistrationNotFoundError) {
        setNotice(REGISTRATION_GONE_MESSAGE);
        await load();
      } else {
        showError(err);
        return;
      }
    }
    loadClients();
  };

  if (editing) {
    return (
      <RegistrationEditor
        api={api}
        target={editing}
        catalogue={catalogue}
        tenants={tenants}
        onSignIn={onSignIn}
        onDone={(_saved, doneNotice) => {
          setEditing(undefined);
          setNotice(doneNotice);
          load();
          loadClients();
        }}
      />
    );
  }

  return (
    <section data-testid="application-registrations">
      <p>
        Register an application so that the ADSP Proxy authorizes its users by their application roles. A registration
        maps the roles of one Keycloak client to permissions from the permission catalogue.
      </p>
      <Toolbar>
        <GoabButtonGroup alignment="start">
          <GoabButton type="primary" leadingIcon="add" onClick={() => setAdding(true)} testId="registration-add">
            Add registration
          </GoabButton>
        </GoabButtonGroup>
      </Toolbar>
      {error && (
        <GoabCallout type="emergency" heading="Application registrations" mb="l" testId="registrations-error">
          {error}
          {signIn && onSignIn && (
            <GoabButtonGroup alignment="start" mt="s">
              <GoabButton type="secondary" size="compact" onClick={onSignIn} testId="registrations-sign-in">
                Sign in
              </GoabButton>
            </GoabButtonGroup>
          )}
        </GoabCallout>
      )}
      {notice && (
        <GoabCallout type="information" mb="l" testId="registrations-notice">
          {notice}
        </GoabCallout>
      )}
      {loading && (
        <Loading>
          <GoabCircularProgress variant="inline" visible={true} size="small" message="Loading registrations" />
        </Loading>
      )}
      {!loading && !error && registrations.length === 0 && <p>No registrations yet.</p>}
      {!loading && registrations.length > 0 && (
        <>
          <RegistrationsTable
            registrations={registrations}
            catalogue={catalogue}
            tenants={tenants}
            onEdit={(view) => setEditing({ view })}
            onDelete={(view) => setDeleting(view)}
          />
          <Note>
            "Roles mapped" counts the client's roles that have at least one permission. While Proxy is Off, the ADSP
            Proxy treats the app as unregistered, and its users keep their current authorization.
          </Note>
        </>
      )}
      {deleting && (
        <GoabModal
          heading="Delete registration"
          open={true}
          onClose={() => setDeleting(undefined)}
          testId="registration-delete-modal"
          actions={
            <GoabButtonGroup alignment="end">
              <GoabButton
                type="secondary"
                size="compact"
                onClick={() => setDeleting(undefined)}
                testId="registration-delete-cancel"
              >
                Cancel
              </GoabButton>
              <GoabButton
                type="primary"
                variant="destructive"
                size="compact"
                onClick={confirmDelete}
                testId="registration-delete-confirm"
              >
                Delete
              </GoabButton>
            </GoabButtonGroup>
          }
        >
          <p>
            Delete the registration of {deleting.clientId}? The ADSP Proxy then treats the app as unregistered, and its
            users need their service roles again.
          </p>
        </GoabModal>
      )}
      {adding && (
        <AddRegistrationModal
          clients={clients}
          error={clientsError}
          onCancel={() => setAdding(false)}
          onContinue={(client) => {
            setAdding(false);
            setEditing({ client });
          }}
        />
      )}
    </section>
  );
};

interface TabProps {
  tenantApi?: RegistrationApi;
  coreApi?: RegistrationApi;
  tenantName?: string;
  onSignIn?: () => void;
}

// An ADSP admin who is also a tenant admin switches between the tenant's registrations and the core ones.
const RegistrationsTabView: FunctionComponent<TabProps> = ({ tenantApi, coreApi, tenantName, onSignIn }) => {
  const [mode, setMode] = useState<RegistrationApiMode>(tenantApi ? 'tenant' : 'core');
  const api = mode === 'core' ? coreApi : tenantApi;
  return (
    <>
      {tenantApi && coreApi && (
        <GoabFormItem label="Registrations of" mb="l">
          <GoabRadioGroup
            name="registration-mode"
            value={mode}
            orientation="horizontal"
            onChange={(detail: GoabRadioGroupOnChangeDetail) => setMode(detail.value as RegistrationApiMode)}
            testId="registration-mode"
          >
            <GoabRadioItem value="tenant" label={tenantName || 'This tenant'} />
            <GoabRadioItem value="core" label="Core (ADSP platform apps)" />
          </GoabRadioGroup>
        </GoabFormItem>
      )}
      {api && <ApplicationRegistrationsView key={mode} api={api} mode={mode} onSignIn={onSignIn} />}
    </>
  );
};

const ConnectedApplicationRegistrationsTab: FunctionComponent<{ showTenant: boolean; showCore: boolean }> = ({
  showTenant,
  showCore,
}) => {
  const dispatch = useDispatch<AppDispatch>();
  const baseUrl = useSelector((state: RootState) => state.config.serviceUrls?.applicationRegistrationApiUrl);
  const tenantName = useSelector((state: RootState) => state.tenant?.name);
  const { client } = useCoreSession();
  const tenantApi = useMemo(
    () =>
      showTenant
        ? createRegistrationApi(
            () => baseUrl,
            () => dispatch(getAccessToken()),
          )
        : undefined,
    [baseUrl, dispatch, showTenant],
  );
  const coreApi = useMemo(
    () =>
      showCore && client
        ? createRegistrationApi(
            () => baseUrl,
            () => client.getToken(),
            { mode: 'core' },
          )
        : undefined,
    [baseUrl, client, showCore],
  );
  return (
    <RegistrationsTabView
      tenantApi={tenantApi}
      coreApi={coreApi}
      tenantName={tenantName}
      onSignIn={client ? () => client.login() : undefined}
    />
  );
};

export const ApplicationRegistrationsTab: FunctionComponent<
  TabProps & { showTenant?: boolean; showCore?: boolean }
> = ({ showTenant = true, showCore = false, ...props }) =>
  props.tenantApi || props.coreApi ? (
    <RegistrationsTabView {...props} />
  ) : (
    <ConnectedApplicationRegistrationsTab showTenant={showTenant} showCore={showCore} />
  );

const Toolbar = styled.div`
  margin-bottom: var(--goa-space-xl);
`;

const Loading = styled.div`
  display: flex;
  justify-content: center;
  padding: var(--goa-space-xl) 0;
`;

const Note = styled.p`
  margin-top: var(--goa-space-xl);
  color: var(--goa-color-text-secondary);
  font-size: var(--goa-font-size-3);
`;
