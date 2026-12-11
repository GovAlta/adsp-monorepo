import React, { FunctionComponent, useState } from 'react';
import {
  GoabButton,
  GoabButtonGroup,
  GoabDropdown,
  GoabDropdownItem,
  GoabFormItem,
  GoabModal,
} from '@abgov/react-components';
import type { GoabDropdownOnChangeDetail } from '@abgov/ui-components-common';
import type { RegistrableClient } from '@core-services/permission-catalogue';

interface AddRegistrationModalProps {
  clients: RegistrableClient[];
  realm?: string;
  onCancel: () => void;
  onContinue: (client: RegistrableClient) => void;
}

export const AddRegistrationModal: FunctionComponent<AddRegistrationModalProps> = ({
  clients,
  realm,
  onCancel,
  onContinue,
}) => {
  const [clientId, setClientId] = useState<string>('');
  const selected = clients.find((client) => client.clientId === clientId);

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
      <GoabFormItem
        label="Application (Keycloak client)"
        helpText={`Lists the clients in the ${realm ?? 'tenant'} realm. Built-in Keycloak clients, bearer-only clients, clients that ADSP creates and clients that already have a registration are not listed. To register a new app, create its client in Keycloak first.`}
      >
        <GoabDropdown
          name="client"
          value={clientId}
          width="100%"
          placeholder="Select a client"
          onChange={(detail: GoabDropdownOnChangeDetail) => setClientId(detail.value as string)}
          testId="registration-add-client"
        >
          {clients.map(({ clientId: id, name }) => (
            <GoabDropdownItem key={id} value={id} label={name ? `${id} (${name})` : id} />
          ))}
        </GoabDropdown>
      </GoabFormItem>
      <p>
        Next, map the client's roles to permissions. Nothing is saved until you save on that page. A new registration
        starts with Proxy Off.
      </p>
    </GoabModal>
  );
};
