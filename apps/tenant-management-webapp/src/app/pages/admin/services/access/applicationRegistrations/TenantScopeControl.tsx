import React, { FunctionComponent, useEffect, useState } from 'react';
import {
  GoabButton,
  GoabDropdown,
  GoabDropdownItem,
  GoabFilterChip,
  GoabFormItem,
  GoabRadioGroup,
  GoabRadioItem,
} from '@abgov/react-components';
import type { GoabDropdownOnChangeDetail, GoabRadioGroupOnChangeDetail } from '@abgov/ui-components-common';
import type { TenantScope } from '@core-services/permission-catalogue';
import styled from 'styled-components';
import type { RegistrationTenant } from './registrationApi';

interface TenantScopeControlProps {
  value: TenantScope;
  tenants: RegistrationTenant[];
  onChange: (scope: TenantScope) => void;
}

// GoA has no public multi-select here, so a filterable dropdown adds one tenant at a time and chips remove them.
export const TenantScopeControl: FunctionComponent<TenantScopeControlProps> = ({ value, tenants, onChange }) => {
  const [lastSelected, setLastSelected] = useState<string[]>(value.type === 'selected' ? value.tenantIds : []);
  const [pending, setPending] = useState<string>();

  useEffect(() => {
    if (value.type === 'selected') {
      setLastSelected(value.tenantIds);
    }
  }, [value]);

  const selected = value.type === 'selected' ? value.tenantIds : [];
  const nameOf = (id: string) => tenants.find((tenant) => tenant.id === id)?.name ?? id;
  const choices = tenants.filter(({ id }) => !selected.includes(id));

  const add = () => {
    if (pending && !selected.includes(pending)) {
      onChange({ type: 'selected', tenantIds: [...selected, pending] });
    }
    setPending(undefined);
  };

  return (
    <GoabFormItem
      label="Tenant scope"
      helpText="The tenants where this registration applies. The ADSP Proxy uses it only for tokens of these tenants."
      mb="l"
    >
      <GoabRadioGroup
        name="registration-scope"
        value={value.type}
        onChange={(detail: GoabRadioGroupOnChangeDetail) =>
          onChange(detail.value === 'all' ? { type: 'all' } : { type: 'selected', tenantIds: lastSelected })
        }
        testId="registration-scope"
      >
        <GoabRadioItem value="all" label="All tenants" />
        <GoabRadioItem value="selected" label="Selected tenants" />
      </GoabRadioGroup>
      {value.type === 'selected' && (
        <Picker>
          <PickerRow>
            <GoabDropdown
              name="registration-scope-tenant"
              value={pending}
              filterable={true}
              placeholder="Search for a tenant"
              ariaLabel="Tenant to add"
              width="320px"
              onChange={(detail: GoabDropdownOnChangeDetail) => setPending(detail.value as string)}
              testId="registration-scope-tenant"
            >
              {choices.map(({ id, name }) => (
                <GoabDropdownItem key={id} value={id} label={name} />
              ))}
            </GoabDropdown>
            <GoabButton
              type="secondary"
              size="compact"
              disabled={!pending}
              onClick={add}
              testId="registration-scope-add"
            >
              Add
            </GoabButton>
          </PickerRow>
          <Chips>
            {selected.map((id) => (
              <GoabFilterChip
                key={id}
                content={nameOf(id)}
                onClick={() => onChange({ type: 'selected', tenantIds: selected.filter((other) => other !== id) })}
                testId={`registration-scope-chip-${id}`}
              />
            ))}
          </Chips>
        </Picker>
      )}
    </GoabFormItem>
  );
};

const Picker = styled.div`
  margin-top: var(--goa-space-s);
  margin-left: var(--goa-space-l);
`;

const PickerRow = styled.div`
  display: flex;
  align-items: center;
  gap: var(--goa-space-s);
`;

const Chips = styled.div`
  display: flex;
  flex-wrap: wrap;
  gap: var(--goa-space-xs);
  margin-top: var(--goa-space-s);
`;
