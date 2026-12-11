import React, { FunctionComponent, useCallback, useEffect, useMemo, useState } from 'react';
import {
  GoabButton,
  GoabButtonGroup,
  GoabCallout,
  GoabCircularProgress,
  GoabModal,
} from '@abgov/react-components';
import type { RegistrableClient, RegistrationView, TenantCatalogue } from '@core-services/permission-catalogue';
import { useDispatch, useSelector } from 'react-redux';
import type { AppDispatch, RootState } from '@store/index';
import { getAccessToken } from '@store/tenant/actions';
import { AddRegistrationModal } from './AddRegistrationModal';
import { RegistrationApi, RegistrationNotFoundError } from './registrationApi';
import { createRegistrationApi } from './registrationHttpApi';
import { RegistrationsTable } from './RegistrationsTable';
import { EditTarget, targetClientId } from './types';

interface ViewProps {
  api: RegistrationApi;
  realm?: string;
}

const EditorPlaceholder: FunctionComponent<{ target: EditTarget; onDone: () => void }> = ({ target, onDone }) => (
  <div data-testid="registration-editor">
    <h2>{targetClientId(target)}</h2>
    <GoabButton type="tertiary" onClick={onDone}>
      Back to application registrations
    </GoabButton>
  </div>
);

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
        setNotice('This registration no longer exists.');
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
      <EditorPlaceholder
        target={editing}
        onDone={() => {
          setEditing(undefined);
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
      <GoabButtonGroup alignment="start">
        <GoabButton type="primary" onClick={openAdd} testId="registration-add">
          Add registration
        </GoabButton>
      </GoabButtonGroup>
      {error && (
        <GoabCallout type="emergency" heading="Something went wrong" testId="registrations-error">
          {error}
        </GoabCallout>
      )}
      {notice && (
        <GoabCallout type="information" testId="registrations-notice">
          {notice}
        </GoabCallout>
      )}
      {loading ? (
        <GoabCircularProgress visible={true} size="small" />
      ) : (
        <RegistrationsTable
          registrations={registrations}
          onEdit={(view) => setEditing({ view })}
          onDelete={(view) => setDeleting(view)}
        />
      )}
      <p>
        "Roles mapped" counts the client's roles that have at least one permission. While Proxy is Off, the ADSP Proxy
        treats the app as unregistered, and its users keep their current authorization.
      </p>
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
