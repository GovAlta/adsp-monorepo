import React, { FunctionComponent, useState } from 'react';
import { GoabBlock, GoabButton, GoabFormItem, GoabInput } from '@abgov/react-components';
import type { GoabInputOnChangeDetail } from '@abgov/ui-components-common';
import { validateClientRoleName } from '@core-services/permission-catalogue';

interface AddRoleControlProps {
  clientId: string;
  roles: string[];
  /** Creates the role in Keycloak. A rejection shows its message on the field. */
  onAdd: (name: string) => Promise<void>;
}

export const AddRoleControl: FunctionComponent<AddRoleControlProps> = ({ clientId, roles, onAdd }) => {
  const [name, setName] = useState('');
  const [error, setError] = useState<string>();
  const [adding, setAdding] = useState(false);

  const add = async () => {
    const [invalid] = validateClientRoleName(name);
    const message =
      invalid?.message ?? (roles.includes(name) ? `The client already has the role '${name}'.` : undefined);
    setError(message);
    if (message) {
      return;
    }
    setAdding(true);
    try {
      await onAdd(name);
      setName('');
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setAdding(false);
    }
  };

  return (
    <GoabFormItem
      label="New role"
      mb="l"
      error={error}
      helpText={`Creates the role on the ${clientId} client in Keycloak. You then map it to permissions here.`}
    >
      <GoabBlock direction="row" gap="m" alignment="center">
        <GoabInput
          name="new-role"
          value={name}
          width="40ch"
          error={!!error}
          onChange={(detail: GoabInputOnChangeDetail) => setName(detail.value)}
          testId="registration-new-role"
        />
        <GoabButton
          type="secondary"
          leadingIcon="add"
          disabled={adding}
          onClick={add}
          testId="registration-new-role-add"
        >
          Add role
        </GoabButton>
      </GoabBlock>
    </GoabFormItem>
  );
};
