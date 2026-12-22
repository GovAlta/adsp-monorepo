import React, { FunctionComponent, useState } from 'react';
import {
  GoabButton,
  GoabButtonGroup,
  GoabDropdown,
  GoabDropdownItem,
  GoabFormItem,
  GoabInput,
  GoabModal,
  GoabTextArea,
} from '@abgov/react-components';
import type {
  GoabDropdownOnChangeDetail,
  GoabInputOnChangeDetail,
  GoabTextAreaOnChangeDetail,
} from '@abgov/ui-components-common';
import type { HttpMethod, Permission, PermissionCatalogue } from '@core-services/permission-catalogue';
import styled from 'styled-components';
import { catalogueServices } from './catalogueView';
import { SaveError, SaveErrorCallout, splitFieldErrors } from './SaveErrorCallout';

const METHODS: HttpMethod[] = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'];

interface Props {
  catalogue: PermissionCatalogue;
  permission?: Permission;
  error?: SaveError | null;
  saving?: boolean;
  onSave: (permission: Permission, originalId?: string) => void;
  onCancel: () => void;
  onSignIn?: () => void;
}

const copy = (permission: Permission): Permission => ({
  ...permission,
  endpoints: permission.endpoints.map((endpoint) => ({ ...endpoint })),
});

// Errors of one endpoint have paths like endpoints[0].path. The endpoints field shows them with the row number.
function endpointsError(fields: Record<string, string>): string | undefined {
  const messages = Object.entries(fields)
    .filter(([field]) => field.startsWith('endpoints'))
    .map(([field, message]) => {
      const row = /^endpoints\[(\d+)\]/.exec(field);
      return row ? `Endpoint ${Number(row[1]) + 1}: ${message}` : message;
    });
  return messages.length ? messages.join(' ') : undefined;
}

const empty = (): Permission => ({
  id: '',
  name: '',
  description: '',
  service: '',
  group: '',
  endpoints: [{ method: 'GET', path: '' }],
});

export const PermissionModal: FunctionComponent<Props> = ({
  catalogue,
  permission,
  error,
  saving,
  onSave,
  onCancel,
  onSignIn,
}) => {
  const [form, setForm] = useState<Permission>(() => (permission ? copy(permission) : empty()));
  const set = (values: Partial<Permission>) => setForm((current) => ({ ...current, ...values }));
  const setEndpoint = (index: number, values: Partial<Permission['endpoints'][number]>) =>
    setForm((current) => ({
      ...current,
      endpoints: current.endpoints.map((endpoint, i) => (i === index ? { ...endpoint, ...values } : endpoint)),
    }));
  const groups = catalogue.groups.filter(({ service }) => service === form.service);
  const { fields, callout } = splitFieldErrors(error);
  const endpointHasError = (index: number, field: 'method' | 'path') =>
    !!(fields[`endpoints[${index}]`] || fields[`endpoints[${index}].${field}`]);

  return (
    <GoabModal
      testId="permission-modal"
      open={true}
      heading={permission ? 'Edit permission' : 'Add permission'}
      onClose={onCancel}
      actions={
        <GoabButtonGroup alignment="end">
          <GoabButton type="secondary" onClick={onCancel} testId="permission-cancel">
            Cancel
          </GoabButton>
          <GoabButton
            type="primary"
            disabled={saving}
            onClick={() => onSave(form, permission?.id)}
            testId="permission-save"
          >
            Save
          </GoabButton>
        </GoabButtonGroup>
      }
    >
      <SaveErrorCallout error={callout} onSignIn={onSignIn} />
      <GoabFormItem
        mb="s"
        label="ID"
        requirement="required"
        error={fields.id}
        helpText="resource.operation, for example file.upload. It cannot change later."
      >
        <GoabInput
          name="permission-id"
          value={form.id}
          readonly={!!permission}
          width="100%"
          onChange={(detail: GoabInputOnChangeDetail) => set({ id: detail.value })}
          testId="permission-id"
        />
      </GoabFormItem>
      <GoabFormItem mb="s" label="Name" requirement="required" error={fields.name}>
        <GoabInput
          name="permission-name"
          value={form.name}
          width="100%"
          onChange={(detail: GoabInputOnChangeDetail) => set({ name: detail.value })}
          testId="permission-name"
        />
      </GoabFormItem>
      <GoabFormItem mb="s" label="Description" requirement="required" error={fields.description}>
        <GoabTextArea
          name="permission-description"
          value={form.description}
          width="100%"
          onChange={(detail: GoabTextAreaOnChangeDetail) => set({ description: detail.value })}
          testId="permission-description"
        />
      </GoabFormItem>
      <GoabFormItem
        mb="s"
        label="Service"
        requirement="required"
        error={fields.service}
        helpText="To add a service, add a group for it first."
      >
        <GoabDropdown
          name="permission-service"
          value={form.service}
          placeholder="Select a service"
          width="100%"
          onChange={(detail: GoabDropdownOnChangeDetail) => set({ service: detail.value, group: '' })}
          testId="permission-service"
        >
          {catalogueServices(catalogue).map((service) => (
            <GoabDropdownItem key={service} value={service} label={service} />
          ))}
        </GoabDropdown>
      </GoabFormItem>
      <GoabFormItem mb="s" label="Group" requirement="required" error={fields.group}>
        {/* The key remounts the dropdown, so it shows the groups of a newly selected service. */}
        <GoabDropdown
          key={form.service}
          name="permission-group"
          value={form.group}
          placeholder={form.service ? 'Select a group' : 'Select a service first'}
          disabled={!form.service}
          width="100%"
          onChange={(detail: GoabDropdownOnChangeDetail) => set({ group: detail.value })}
          testId="permission-group"
        >
          {groups.map(({ id, name }) => (
            <GoabDropdownItem key={id} value={id} label={name} />
          ))}
        </GoabDropdown>
      </GoabFormItem>
      <GoabFormItem mb="s" label="Endpoints" requirement="required" error={endpointsError(fields)}>
        {form.endpoints.map(({ method, path }, index) => (
          <EndpointRow key={index}>
            <GoabDropdown
              name={`endpoint-method-${index}`}
              value={method}
              width="12ch"
              error={endpointHasError(index, 'method')}
              onChange={(detail: GoabDropdownOnChangeDetail) =>
                setEndpoint(index, { method: detail.value as HttpMethod })
              }
              testId={`endpoint-method-${index}`}
            >
              {METHODS.map((value) => (
                <GoabDropdownItem key={value} value={value} label={value} />
              ))}
            </GoabDropdown>
            <GoabInput
              name={`endpoint-path-${index}`}
              value={path}
              width="100%"
              error={endpointHasError(index, 'path')}
              placeholder="/file/v1/files/:fileId"
              onChange={(detail: GoabInputOnChangeDetail) => setEndpoint(index, { path: detail.value })}
              testId={`endpoint-path-${index}`}
            />
            <GoabButton
              type="tertiary"
              size="compact"
              disabled={form.endpoints.length === 1}
              onClick={() => set({ endpoints: form.endpoints.filter((_, i) => i !== index) })}
              testId={`endpoint-remove-${index}`}
            >
              Remove
            </GoabButton>
          </EndpointRow>
        ))}
        <GoabButton
          type="tertiary"
          size="compact"
          leadingIcon="add"
          onClick={() => set({ endpoints: [...form.endpoints, { method: 'GET', path: '' }] })}
          testId="endpoint-add"
        >
          Add endpoint
        </GoabButton>
      </GoabFormItem>
    </GoabModal>
  );
};

const EndpointRow = styled.div`
  display: flex;
  gap: var(--goa-space-s);
  align-items: center;
  margin-bottom: var(--goa-space-s);
`;
