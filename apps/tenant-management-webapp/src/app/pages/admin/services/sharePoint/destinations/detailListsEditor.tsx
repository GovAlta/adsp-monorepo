import React from 'react';
import {
  GoabButton,
  GoabFormItem,
  GoabIconButton,
  GoabInput,
  GoabRadioGroup,
  GoabRadioItem,
} from '@abgov/react-components';
import { GoabInputOnChangeDetail, GoabRadioGroupOnChangeDetail } from '@abgov/ui-components-common';
import { SharepointDetailList, SharepointNameLookup } from '@store/sharePoint/actions';
import { FieldLabel } from '../fieldLabel';
import { DetailListBox, DetailListHeader, FieldPair, ListField } from '../styled-components';
import { DetailListChoice, detailListChoiceOf, withDetailListChoice } from './destinationHelpers';
import { PARENT_REF_COLUMN } from './generateMappings';
import { MappingRows } from './mappingRows';
import { NameCheck } from './nameCheck';

type DetailListsUpdate = (detailLists: SharepointDetailList[]) => SharepointDetailList[];

interface DetailListsEditorProps {
  detailLists: SharepointDetailList[];
  connectionId: string;
  mainListId: string;
  error?: string;
  onChange: (update: DetailListsUpdate) => void;
}

export const newDetailList = (): SharepointDetailList => ({
  listName: '',
  dataPath: '',
  parentRefField: PARENT_REF_COLUMN,
  fieldMappings: [{ source: '', target: '' }],
});

// A list the destination already uses is never used again: their rows would replace each other.
const describeListLookup =
  (name: string, usedIds: string[]) =>
  ({ status, listId }: SharepointNameLookup): string => {
    if (status === 'found' && usedIds.includes(listId)) {
      return `'${name}' is a list this destination already uses. Choose another name.`;
    }
    return {
      found: `Found the list '${name}' on the site. It will be used.`,
      notFound: 'No list has this name yet. Verify setup will create it.',
      wrongKind: `'${name}' is a document library, not a list. Choose another name.`,
    }[status];
  };

export const DetailListsEditor = ({
  detailLists,
  connectionId,
  mainListId,
  error,
  onChange,
}: DetailListsEditorProps): JSX.Element => {
  const update = (index: number, change: (list: SharepointDetailList) => Partial<SharepointDetailList>) =>
    onChange((current) => current.map((list, i) => (i === index ? { ...list, ...change(list) } : list)));

  const textField = (index: number, field: 'listId' | 'dataPath' | 'parentRefField', name: string) => (
    <GoabInput
      size="compact"
      name={`detail-${index}-${name}`}
      testId={`detail-${index}-${name}`}
      value={detailLists[index][field] ?? ''}
      width="100%"
      onChange={(detail: GoabInputOnChangeDetail) => update(index, () => ({ [field]: detail.value }))}
    />
  );

  const listField = (index: number) => {
    const list = detailLists[index];
    if (detailListChoiceOf(list) === 'id') {
      return textField(index, 'listId', 'list-id');
    }
    const name = list.listName ?? '';
    const usedIds = [mainListId, ...detailLists.filter((_list, i) => i !== index).map(({ listId }) => listId)];
    return (
      <NameCheck
        connectionId={connectionId}
        name={name}
        kind="list"
        testId={`detail-${index}-name`}
        describe={describeListLookup(name.trim(), usedIds)}
        onFound={(listId) => !usedIds.includes(listId) && update(index, () => ({ listId }))}
      >
        <GoabInput
          size="compact"
          name={`detail-${index}-name`}
          testId={`detail-${index}-name`}
          value={name}
          width="40ch"
          onChange={(detail: GoabInputOnChangeDetail) =>
            update(index, () => ({ listName: detail.value, listId: undefined }))
          }
        />
      </NameCheck>
    );
  };

  return (
    <GoabFormItem label="" error={error}>
      {detailLists.map((list, index) => (
        <DetailListBox key={index} data-testid={`detail-list-${index}`}>
          <DetailListHeader>
            <span>{list.listName || list.dataPath || `Detail list ${index + 1}`}</span>
            <GoabIconButton
              icon="trash"
              ariaLabel={`Remove detail list ${index + 1}`}
              testId={`detail-${index}-remove`}
              onClick={() => onChange((current) => current.filter((_list, i) => i !== index))}
            />
          </DetailListHeader>
          <FieldLabel
            label="SharePoint list"
            hint="An existing list by its ID, or a list by name, which is found on the site or created by Verify setup."
          />
          <GoabRadioGroup
            name={`detail-${index}-list-choice`}
            testId={`detail-${index}-list-choice`}
            value={detailListChoiceOf(list)}
            orientation="horizontal"
            mb="m"
            onChange={(detail: GoabRadioGroupOnChangeDetail) =>
              update(index, (current) => withDetailListChoice(current, detail.value as DetailListChoice))
            }
          >
            <GoabRadioItem value="name" label="List by name" />
            <GoabRadioItem value="id" label="Existing list by ID" />
          </GoabRadioGroup>
          <ListField>{listField(index)}</ListField>
          <FieldPair>
            <div>
              <FieldLabel
                label="Array path in the data"
                hint="The path to the repeating section in the data. Each item becomes one row."
              />
              {textField(index, 'dataPath', 'data-path')}
            </div>
            <div>
              <FieldLabel
                label="Parent reference column"
                hint="ADSP writes the main row's item ID here so the rows can be joined. Verify setup creates it, indexed."
              />
              {textField(index, 'parentRefField', 'parent')}
            </div>
          </FieldPair>
          <MappingRows
            prefix={`detail-${index}-mapping`}
            label={`Detail list ${index + 1}`}
            sourceHeading="Path within each item"
            mappings={list.fieldMappings}
            onChange={(mappingsUpdate) =>
              update(index, (current) => ({ fieldMappings: mappingsUpdate(current.fieldMappings) }))
            }
          />
        </DetailListBox>
      ))}
      <GoabButton
        size="compact"
        type="tertiary"
        leadingIcon="add"
        testId="detail-list-add"
        onClick={() => onChange((current) => [...current, newDetailList()])}
      >
        Add detail list
      </GoabButton>
    </GoabFormItem>
  );
};
