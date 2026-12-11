import React, { FunctionComponent, useState } from 'react';
import {
  GoabButton,
  GoabButtonGroup,
  GoabCallout,
  GoabCircularProgress,
  GoabDropdown,
  GoabDropdownItem,
  GoabFormItem,
  GoabModal,
} from '@abgov/react-components';
import type { GoabDropdownOnChangeDetail } from '@abgov/ui-components-common';
import type { RegistrableClient } from '@core-services/permission-catalogue';
import styled from 'styled-components';

interface AddRegistrationModalProps {
  /** Not set while the list loads. */
  clients?: RegistrableClient[];
  error?: string;
  onCancel: () => void;
  onContinue: (client: RegistrableClient) => void;
}

export const AddRegistrationModal: FunctionComponent<AddRegistrationModalProps> = ({
  clients,
  error,
  onCancel,
  onContinue,
}) => {
  const [clientId, setClientId] = useState<string>('');
  const selected = clients?.find((client) => client.clientId === clientId);

  return (
    <GoabModal
      heading="Add registration"
      open={true}
      onClose={onCancel}
      testId="registration-add-modal"
      actions={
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
      }
    >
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
        <GoabFormItem
          label="Application (Keycloak client)"
          mt="xl"
          helpText="The list shows only clients that have Standard flow or Implicit flow on and Service accounts roles off in Keycloak. It does not show Keycloak's built-in clients, clients that ADSP creates or clients that have a registration."
        >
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
          No client in this realm can be registered. In Keycloak, create a client with Standard flow on and Service
          accounts roles off. Then create its client roles.
        </GoabCallout>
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
