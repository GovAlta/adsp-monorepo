import React, { FunctionComponent, useState } from 'react';
import { GoabButton, GoabButtonGroup, GoabFormItem, GoabInput, GoabModal, GoabTextArea } from '@abgov/react-components';
import type { GoabInputOnChangeDetail, GoabTextAreaOnChangeDetail } from '@abgov/ui-components-common';
import type { PermissionGroup } from '@core-services/permission-catalogue';
import { toKebabName } from '@lib/kebabName';
import { SaveError, SaveErrorCallout } from './SaveErrorCallout';

interface Props {
  group?: PermissionGroup;
  error?: SaveError | null;
  onSave: (group: PermissionGroup, original?: { service: string; id: string }) => void;
  onCancel: () => void;
  onSignIn?: () => void;
}

export const GroupModal: FunctionComponent<Props> = ({ group, error, onSave, onCancel, onSignIn }) => {
  const [form, setForm] = useState<PermissionGroup>(() => ({ id: '', service: '', name: '', ...group }));
  const set = (values: Partial<PermissionGroup>) => setForm((current) => ({ ...current, ...values }));
  const save = () => {
    const { description, ...rest } = form;
    onSave(description ? { ...rest, description } : rest, group ? { service: group.service, id: group.id } : undefined);
  };

  return (
    <GoabModal
      testId="group-modal"
      open={true}
      heading={group ? 'Edit group' : 'Add group'}
      onClose={onCancel}
      actions={
        <GoabButtonGroup alignment="end">
          <GoabButton type="secondary" onClick={onCancel} testId="group-cancel">
            Cancel
          </GoabButton>
          <GoabButton type="primary" onClick={save} testId="group-save">
            Save
          </GoabButton>
        </GoabButtonGroup>
      }
    >
      <SaveErrorCallout error={error} onSignIn={onSignIn} />
      <GoabFormItem mb="s" label="Name" requirement="required">
        <GoabInput
          name="group-name"
          value={form.name}
          width="100%"
          onChange={(detail: GoabInputOnChangeDetail) =>
            set(group ? { name: detail.value } : { name: detail.value, id: toKebabName(detail.value) })
          }
          testId="group-name"
        />
      </GoabFormItem>
      <GoabFormItem mb="s" label="ID">
        <GoabInput name="group-id" value={form.id} disabled={true} width="100%" onChange={() => {}} testId="group-id" />
      </GoabFormItem>
      <GoabFormItem
        mb="s"
        label="Service"
        requirement="required"
        helpText="Service URN, for example urn:ads:platform:file-service."
      >
        <GoabInput
          name="group-service"
          value={form.service}
          readonly={!!group}
          width="100%"
          onChange={(detail: GoabInputOnChangeDetail) => set({ service: detail.value })}
          testId="group-service"
        />
      </GoabFormItem>
      <GoabFormItem mb="s" label="Description" requirement="optional">
        <GoabTextArea
          name="group-description"
          value={form.description ?? ''}
          width="100%"
          onChange={(detail: GoabTextAreaOnChangeDetail) => set({ description: detail.value })}
          testId="group-description"
        />
      </GoabFormItem>
    </GoabModal>
  );
};
