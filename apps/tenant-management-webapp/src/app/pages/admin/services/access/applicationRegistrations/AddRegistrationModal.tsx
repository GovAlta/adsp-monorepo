import React, { FunctionComponent, useState } from 'react';
import {
  GoabButton,
  GoabButtonGroup,
  GoabCallout,
  GoabCircularProgress,
  GoabDropdown,
  GoabDropdownItem,
  GoabFormItem,
  GoabInput,
  GoabModal,
  GoabText,
  GoabTextArea,
} from '@abgov/react-components';
import type {
  GoabDropdownOnChangeDetail,
  GoabInputOnChangeDetail,
  GoabTextAreaOnChangeDetail,
} from '@abgov/ui-components-common';
import {
  CatalogueError,
  CreateClientRequest,
  RegistrableClient,
  validateCreateClientRequest,
} from '@core-services/permission-catalogue';
import styled from 'styled-components';
import { RegistrationConflictError, RegistrationValidationError } from './registrationApi';
import type { RegistrationApiMode } from './registrationHttpApi';

// Core admins register only reserved platform client IDs, and tenant admins only the other IDs.
const LIST_HELP: Record<RegistrationApiMode, string> = {
  tenant:
    'The list shows only clients that have Standard flow or Implicit flow on and Service accounts roles off in ' +
    "Keycloak. It does not show Keycloak's built-in clients, clients that ADSP creates or clients that have a " +
    'registration.',
  core:
    'The list shows only clients that have Standard flow or Implicit flow on and Service accounts roles off in ' +
    'Keycloak, and that have a client ID reserved for ADSP platform apps, such as an ID that starts with ' +
    "urn:ads:platform:. It does not show Keycloak's built-in clients or clients that have a registration.",
};

const NO_CLIENT: Record<RegistrationApiMode, string> = {
  tenant:
    'No client in this realm can be registered. Create a new client, or create one in Keycloak with Standard flow on ' +
    'and Service accounts roles off.',
  core:
    'No platform app client in the core realm can be registered. In Keycloak, create the client with its reserved ' +
    'client ID, such as urn:ads:platform:form-app, with Standard flow on and Service accounts roles off. Then ' +
    'create its client roles.',
};

interface AddRegistrationModalProps {
  mode: RegistrationApiMode;
  /** Not set while the list loads. */
  clients?: RegistrableClient[];
  error?: string;
  /** Set when the admin can create a client in the realm. The caller adds the new client to clients. */
  onCreateClient?: (request: CreateClientRequest) => Promise<RegistrableClient>;
  onCancel: () => void;
  onContinue: (client: RegistrableClient) => void;
}

type ClientField = 'clientId' | 'name' | 'redirectUris';
type FieldErrors = Partial<Record<ClientField, string>>;

const emptyClient = { clientId: '', name: '', redirectUris: '' };

const toRedirectUris = (text: string) =>
  text
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);

// Errors of one redirect URI have paths like redirectUris[1]. The redirect URIs field shows them all.
function toFieldErrors(errors: CatalogueError[]): FieldErrors {
  return errors.reduce<FieldErrors>((fields, { path, message }) => {
    const field: ClientField = path.startsWith('redirectUris') ? 'redirectUris' : (path as ClientField);
    return { ...fields, [field]: fields[field] ? `${fields[field]} ${message}` : message };
  }, {});
}

interface CreateClientFormProps {
  form: typeof emptyClient;
  fields: FieldErrors;
  error?: string;
  onChange: (values: Partial<typeof emptyClient>) => void;
}

const CreateClientForm: FunctionComponent<CreateClientFormProps> = ({ form, fields, error, onChange }) => (
  <>
    <GoabText as="p" mt="none" mb="l">
      Create a public client in the realm of this tenant. The client has Standard flow on and Service accounts roles
      off. On the next page, you add its roles.
    </GoabText>
    {error && (
      <GoabCallout type="emergency" size="medium" mb="l" testId="registration-new-client-error">
        {error}
      </GoabCallout>
    )}
    <GoabFormItem
      label="Client ID"
      requirement="required"
      mb="l"
      error={fields.clientId}
      helpText="The ID that the application sends to Keycloak. It cannot start with urn:ads:platform:."
    >
      <GoabInput
        name="new-client-id"
        value={form.clientId}
        width="100%"
        error={!!fields.clientId}
        onChange={(detail: GoabInputOnChangeDetail) => onChange({ clientId: detail.value })}
        testId="registration-new-client-id"
      />
    </GoabFormItem>
    <GoabFormItem label="Name" requirement="required" mb="l" error={fields.name}>
      <GoabInput
        name="new-client-name"
        value={form.name}
        width="100%"
        error={!!fields.name}
        onChange={(detail: GoabInputOnChangeDetail) => onChange({ name: detail.value })}
        testId="registration-new-client-name"
      />
    </GoabFormItem>
    <GoabFormItem
      label="Redirect URIs"
      requirement="required"
      error={fields.redirectUris}
      helpText="Enter one URL on each line, for example https://intake.alberta.ca/*. Only the last character can be *."
    >
      <GoabTextArea
        name="new-client-redirect-uris"
        value={form.redirectUris}
        width="100%"
        rows={3}
        error={!!fields.redirectUris}
        onChange={(detail: GoabTextAreaOnChangeDetail) => onChange({ redirectUris: detail.value })}
        testId="registration-new-client-redirect-uris"
      />
    </GoabFormItem>
  </>
);

export const AddRegistrationModal: FunctionComponent<AddRegistrationModalProps> = ({
  mode,
  clients,
  error,
  onCreateClient,
  onCancel,
  onContinue,
}) => {
  const [clientId, setClientId] = useState<string>('');
  const selected = clients?.find((client) => client.clientId === clientId);
  const [creating, setCreating] = useState(false);
  const [form, setForm] = useState(emptyClient);
  const [fields, setFields] = useState<FieldErrors>({});
  const [createError, setCreateError] = useState<string>();
  const [submitting, setSubmitting] = useState(false);

  const createClient = async () => {
    const request: CreateClientRequest = {
      clientId: form.clientId,
      name: form.name,
      redirectUris: toRedirectUris(form.redirectUris),
    };
    const errors = validateCreateClientRequest(request);
    setFields(toFieldErrors(errors));
    setCreateError(undefined);
    if (errors.length) {
      return;
    }
    setSubmitting(true);
    try {
      const created = await onCreateClient(request);
      setClientId(created.clientId);
      setCreating(false);
      setForm(emptyClient);
    } catch (err) {
      if (err instanceof RegistrationConflictError) {
        setFields({ clientId: err.message });
      } else if (err instanceof RegistrationValidationError) {
        setFields(toFieldErrors(err.errors));
      } else {
        setCreateError((err as Error).message);
      }
    } finally {
      setSubmitting(false);
    }
  };

  const stopCreating = () => {
    setCreating(false);
    setFields({});
    setCreateError(undefined);
  };

  return (
    <GoabModal
      heading={creating ? 'Create a new client' : 'Add registration'}
      open={true}
      onClose={onCancel}
      testId="registration-add-modal"
      actions={
        creating ? (
          <GoabButtonGroup alignment="end">
            <GoabButton type="secondary" size="compact" onClick={stopCreating} testId="registration-new-client-back">
              Back
            </GoabButton>
            <GoabButton
              type="primary"
              size="compact"
              disabled={submitting}
              onClick={createClient}
              testId="registration-new-client-create"
            >
              Create client
            </GoabButton>
          </GoabButtonGroup>
        ) : (
          <GoabButtonGroup alignment="end">
            <GoabButton type="secondary" size="compact" onClick={onCancel} testId="registration-add-cancel">
              Cancel
            </GoabButton>
            <GoabButton
              type="primary"
              size="compact"
              disabled={!selected}
              onClick={() => selected && onContinue(selected)}
              testId="registration-add-continue"
            >
              Continue
            </GoabButton>
          </GoabButtonGroup>
        )
      }
    >
      {creating ? (
        <CreateClientForm
          form={form}
          fields={fields}
          error={createError}
          onChange={(values) => setForm((current) => ({ ...current, ...values }))}
        />
      ) : (
        <>
          <Intro>
            Select the Keycloak client of the application. On the next page, you map its roles to permissions. The
            registration is saved when you save that page, and it starts with Proxy off.
          </Intro>
          {error ? (
            <GoabCallout type="emergency" size="medium" mt="xl" testId="registration-add-error">
              {error}
            </GoabCallout>
          ) : !clients ? (
            <Loading data-testid="registration-add-loading">
              <GoabCircularProgress variant="inline" size="small" visible={true} message="Loading clients" />
            </Loading>
          ) : clients.length ? (
            <GoabFormItem label="Application (Keycloak client)" mt="xl" helpText={LIST_HELP[mode]}>
              <GoabDropdown
                name="client"
                value={clientId}
                width="100%"
                filterable
                placeholder="Type to search clients"
                onChange={(detail: GoabDropdownOnChangeDetail) => setClientId(detail.value as string)}
                testId="registration-add-client"
              >
                {clients.map(({ clientId: id, name }) => (
                  <GoabDropdownItem key={id} value={id} label={name ? `${id} (${name})` : id} />
                ))}
              </GoabDropdown>
            </GoabFormItem>
          ) : (
            <GoabCallout type="information" size="medium" mt="xl" testId="registration-add-none">
              {NO_CLIENT[mode]}
            </GoabCallout>
          )}
          {!error && clients && onCreateClient && (
            <GoabButtonGroup alignment="start" mt="l">
              <GoabButton
                type="tertiary"
                size="compact"
                leadingIcon="add"
                onClick={() => setCreating(true)}
                testId="registration-new-client"
              >
                Create a new client
              </GoabButton>
            </GoabButtonGroup>
          )}
        </>
      )}
    </GoabModal>
  );
};

const Intro = styled.p`
  margin: 0;
`;

const Loading = styled.div`
  display: flex;
  justify-content: center;
  margin-top: var(--goa-space-xl);
`;
