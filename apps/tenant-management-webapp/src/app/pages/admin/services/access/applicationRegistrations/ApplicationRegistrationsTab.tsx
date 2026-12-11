import React, { FunctionComponent, useCallback, useEffect, useMemo, useState } from 'react';
import { GoabButton, GoabButtonGroup, GoabCallout, GoabCircularProgress, GoabModal } from '@abgov/react-components';
import type { RegistrableClient, RegistrationView, TenantCatalogue } from '@core-services/permission-catalogue';
import { useDispatch, useSelector } from 'react-redux';
import styled from 'styled-components';
import type { AppDispatch, RootState } from '@store/index';
import { getAccessToken } from '@store/tenant/actions';
import { AddRegistrationModal } from './AddRegistrationModal';
import { RegistrationApi, RegistrationNotFoundError } from './registrationApi';
import { createRegistrationApi } from './registrationHttpApi';
import { RegistrationsTable } from './RegistrationsTable';
import { RegistrationEditor } from './RegistrationEditor';
import { EditTarget, REGISTRATION_GONE_MESSAGE } from './types';

interface ViewProps {
  api: RegistrationApi;
  realm?: string;
}

const ApplicationRegistrationsView: FunctionComponent<ViewProps> = ({ api, realm }) => {
  const [registrations, setRegistrations] = useState<RegistrationView[]>([]);
  const [catalogue, setCatalogue] = useState<TenantCatalogue>({ groups: [], permissions: [] });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string>();
  const [notice, setNotice] = useState<string>();
  const [editing, setEditing] = useState<EditTarget>();
  const [deleting, setDeleting] = useState<RegistrationView>();
  const [addClients, setAddClients] = useState<RegistrableClient[]>();

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [views, loadedCatalogue] = await Promise.all([api.list(), api.getCatalogue()]);
      setRegistrations(views);
      setCatalogue(loadedCatalogue);
      setError(undefined);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  }, [api]);

  useEffect(() => {
    load();
  }, [load]);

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
        setError((err as Error).message);
      }
    }
  };

  const openAdd = async () => {
    try {
      setAddClients(await api.getClients());
    } catch (err) {
      setError((err as Error).message);
    }
  };

  if (editing) {
    return (
      <RegistrationEditor
        api={api}
        target={editing}
        catalogue={catalogue}
        onDone={(_saved, doneNotice) => {
          setEditing(undefined);
          setNotice(doneNotice);
          load();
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
          <GoabButton type="primary" leadingIcon="add" onClick={openAdd} testId="registration-add">
            Add registration
          </GoabButton>
        </GoabButtonGroup>
      </Toolbar>
      {error && (
        <GoabCallout type="emergency" heading="Application registrations" mb="l" testId="registrations-error">
          {error}
        </GoabCallout>
      )}
      {notice && (
        <GoabCallout type="information" mb="l" testId="registrations-notice">
          {notice}
        </GoabCallout>
      )}
      {loading && <GoabCircularProgress visible={true} size="small" />}
      {!loading && !error && registrations.length === 0 && <p>No registrations yet.</p>}
      {!loading && registrations.length > 0 && (
        <>
          <RegistrationsTable
            registrations={registrations}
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
      {addClients && (
        <AddRegistrationModal
          clients={addClients}
          realm={realm}
          onCancel={() => setAddClients(undefined)}
          onContinue={(client) => {
            setAddClients(undefined);
            setEditing({ client });
          }}
        />
      )}
    </section>
  );
};

const ConnectedApplicationRegistrationsTab: FunctionComponent = () => {
  const dispatch = useDispatch<AppDispatch>();
  const baseUrl = useSelector((state: RootState) => state.config.serviceUrls?.applicationRegistrationApiUrl);
  const realm = useSelector((state: RootState) => state.session.realm);
  const api = useMemo(
    () =>
      createRegistrationApi(
        () => baseUrl,
        () => dispatch(getAccessToken()),
      ),
    [baseUrl, dispatch],
  );
  return <ApplicationRegistrationsView api={api} realm={realm} />;
};

export const ApplicationRegistrationsTab: FunctionComponent<{ api?: RegistrationApi }> = ({ api }) =>
  api ? <ApplicationRegistrationsView api={api} /> : <ConnectedApplicationRegistrationsTab />;

const Toolbar = styled.div`
  margin-bottom: var(--goa-space-xl);
`;

const Note = styled.p`
  margin-top: var(--goa-space-m);
  color: var(--goa-color-text-secondary);
  font-size: var(--goa-font-size-3);
`;
