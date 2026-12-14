import { useState } from 'react';
import {
  GoabCallout,
  GoabCheckbox,
  GoabFilterChip,
  GoabInput,
  GoabRadioGroup,
  GoabRadioItem,
  GoabText,
} from '@abgov/react-components';

export const ALL_TENANTS = 'all';
const NO_EMAIL_LABEL = 'no email on file';

export interface BroadcastTenantOption {
  id: string;
  name: string;
  adminEmail?: string | null;
}

interface BroadcastTenantPickerProps {
  tenants: BroadcastTenantOption[];
  selected: string[];
  onChange: (selected: string[]) => void;
  confirmedAll: boolean;
  onConfirmAll: (confirmed: boolean) => void;
}

const tenantLabel = (tenant: BroadcastTenantOption) => `${tenant.name} (${tenant.adminEmail ?? NO_EMAIL_LABEL})`;
const plural = (count: number, noun: string) => `${count} ${noun}${count === 1 ? '' : 's'}`;

function recipientsOf(tenants: BroadcastTenantOption[], selected: string[]) {
  return selected.includes(ALL_TENANTS) ? tenants : tenants.filter((tenant) => selected.includes(tenant.id));
}

export function emailRecipientCount(tenants: BroadcastTenantOption[], selected: string[]) {
  return recipientsOf(tenants, selected).filter((tenant) => tenant.adminEmail).length;
}

export function BroadcastTenantPicker({
  tenants,
  selected,
  onChange,
  confirmedAll,
  onConfirmAll,
}: BroadcastTenantPickerProps) {
  const [search, setSearch] = useState('');
  const allSelected = selected.includes(ALL_TENANTS);
  const visible = tenants.filter((tenant) => tenantLabel(tenant).toLowerCase().includes(search.trim().toLowerCase()));
  const emailCount = emailRecipientCount(tenants, selected);
  const withoutEmail = recipientsOf(tenants, selected).length - emailCount;
  const selectedTenants = tenants.filter((tenant) => selected.includes(tenant.id));

  const chooseAudience = (audience?: string) => {
    onConfirmAll(false);
    onChange(audience === ALL_TENANTS ? [ALL_TENANTS] : []);
  };

  const toggleTenant = (id: string, checked: boolean) =>
    onChange(checked ? [...selected, id] : selected.filter((selectedId) => selectedId !== id));

  return (
    <div className="tenant-picker">
      <GoabRadioGroup
        name="broadcast-audience"
        orientation="horizontal"
        value={allSelected ? ALL_TENANTS : 'selected'}
        onChange={(detail) => chooseAudience(detail.value)}
      >
        <GoabRadioItem
          value="selected"
          label="Selected tenants"
          description="Email only the admins of the tenants you choose."
        />
        <GoabRadioItem
          value={ALL_TENANTS}
          label="All tenants"
          description="Email the admin of every tenant on the platform."
        />
      </GoabRadioGroup>
      {allSelected ? (
        <>
          <GoabCallout type="important" heading="This will email every tenant admin">
            An email will be sent to the admins of {plural(emailCount, 'tenant')}.
            {withoutEmail > 0 && ` ${plural(withoutEmail, 'tenant')} with no email on file will be skipped.`}
          </GoabCallout>
          <GoabCheckbox
            name="broadcast-confirm-all"
            text="I understand this will email the admin of every tenant"
            checked={confirmedAll}
            onChange={(detail) => onConfirmAll(detail.checked)}
          />
        </>
      ) : (
        <>
          <GoabInput
            name="broadcast-tenant-search"
            value={search}
            onChange={(detail) => setSearch(detail.value)}
            placeholder="Search tenants"
            leadingIcon="search"
            width="100%"
          />
          <div className="tenant-picker__list">
            {visible.map((tenant) => (
              <GoabCheckbox
                key={tenant.id}
                name={`broadcast-tenant-${tenant.id}`}
                text={tenantLabel(tenant)}
                checked={selected.includes(tenant.id)}
                onChange={(detail) => toggleTenant(tenant.id, detail.checked)}
              />
            ))}
            {visible.length === 0 && (
              <GoabText tag="div" size="body-s" color="secondary" mt="none" mb="none">
                No tenants match.
              </GoabText>
            )}
          </div>
          <GoabText tag="div" size="body-xs" color="secondary" mt="none" mb="none">
            {selected.length === 0
              ? 'No tenants selected.'
              : `${plural(selected.length, 'tenant')} selected.${
                  withoutEmail > 0 ? ` ${plural(withoutEmail, 'tenant')} with no email on file will be skipped.` : ''
                }`}
          </GoabText>
          {selectedTenants.length > 0 && (
            <div className="tenant-picker__selected">
              {selectedTenants.map((tenant) => (
                <GoabFilterChip
                  key={tenant.id}
                  content={tenantLabel(tenant)}
                  onClick={() => toggleTenant(tenant.id, false)}
                />
              ))}
            </div>
          )}
        </>
      )}
    </div>
  );
}
