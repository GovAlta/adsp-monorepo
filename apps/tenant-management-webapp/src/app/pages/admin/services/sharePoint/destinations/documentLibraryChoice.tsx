import React from 'react';
import { GoabFormItem, GoabInput, GoabRadioGroup, GoabRadioItem } from '@abgov/react-components';
import { GoabInputOnChangeDetail, GoabRadioGroupOnChangeDetail } from '@abgov/ui-components-common';
import { SharepointDestination, SharepointNameLookup } from '@store/sharePoint/actions';
import { FieldLabel } from '../fieldLabel';
import { NameCheck } from './nameCheck';

export type LibraryChoice = 'documents' | 'id' | 'name';

export const libraryChoiceOf = ({
  documentFilesLibraryId,
  documentFilesLibraryName,
}: SharepointDestination): LibraryChoice =>
  documentFilesLibraryName ? 'name' : documentFilesLibraryId ? 'id' : 'documents';

// Keeps only the field of the chosen option, so a destination never has both a name and an ID typed in.
export const withLibraryChoice = (destination: SharepointDestination, choice: LibraryChoice): SharepointDestination => {
  switch (choice) {
    case 'documents':
      return { ...destination, documentFilesLibraryId: undefined, documentFilesLibraryName: undefined };
    case 'id':
      return { ...destination, documentFilesLibraryName: undefined };
    case 'name':
      return libraryChoiceOf(destination) === 'name'
        ? destination
        : { ...destination, documentFilesLibraryId: undefined };
  }
};

export function libraryChoiceError(destination: SharepointDestination, choice: LibraryChoice): string | undefined {
  if (choice === 'id' && !destination.documentFilesLibraryId?.trim()) {
    return "Enter the document library ID, or choose the site's Documents library.";
  }
  if (choice === 'name' && !destination.documentFilesLibraryName?.trim()) {
    return "Enter the document library name, or choose the site's Documents library.";
  }
  return undefined;
}

interface DocumentLibraryChoiceProps {
  destination: SharepointDestination;
  choice: LibraryChoice;
  error?: string;
  onChoiceChange: (choice: LibraryChoice) => void;
  onChange: (update: (current: SharepointDestination) => SharepointDestination) => void;
}

export const DocumentLibraryChoice = ({
  destination,
  choice,
  error,
  onChoiceChange,
  onChange,
}: DocumentLibraryChoiceProps): JSX.Element => {
  const name = destination.documentFilesLibraryName ?? '';

  const describe = ({ status }: SharepointNameLookup) =>
    ({
      found: `Found the document library '${name.trim()}' on the site. It will be used.`,
      notFound: 'No document library has this name yet. Verify setup will create it.',
      wrongKind: `'${name.trim()}' is a list, not a document library. Choose another name.`,
    })[status];

  return (
    <>
      <FieldLabel
        label="Document library"
        hint="Where uploaded files are stored: the site's Documents library, an existing library by its ID, or a library by name, which is found on the site or created by Verify setup."
      />
      <GoabFormItem label="">
        <GoabRadioGroup
          name="destination-library-choice"
          testId="destination-library-choice"
          value={choice}
          orientation="horizontal"
          mb="m"
          onChange={(detail: GoabRadioGroupOnChangeDetail) => onChoiceChange(detail.value as LibraryChoice)}
        >
          <GoabRadioItem value="documents" label="Site's Documents library" />
          <GoabRadioItem value="id" label="Existing library by ID" />
          <GoabRadioItem value="name" label="Library by name" />
        </GoabRadioGroup>
      </GoabFormItem>
      {choice === 'id' && (
        <GoabFormItem label="Document library ID" error={error}>
          <GoabInput
            size="compact"
            name="destination-library-id"
            testId="destination-library-id"
            value={destination.documentFilesLibraryId ?? ''}
            width="100%"
            onChange={(detail: GoabInputOnChangeDetail) =>
              onChange((current) => ({ ...current, documentFilesLibraryId: detail.value }))
            }
          />
        </GoabFormItem>
      )}
      {choice === 'name' && (
        <GoabFormItem label="Document library name" error={error}>
          <NameCheck
            connectionId={destination.connectionId}
            name={name}
            kind="documentLibrary"
            testId="destination-library"
            describe={describe}
            onFound={(listId) => onChange((current) => ({ ...current, documentFilesLibraryId: listId }))}
          >
            <GoabInput
              size="compact"
              name="destination-library-name"
              testId="destination-library-name"
              value={name}
              width="40ch"
              onChange={(detail: GoabInputOnChangeDetail) =>
                onChange((current) => ({
                  ...current,
                  documentFilesLibraryName: detail.value,
                  documentFilesLibraryId: undefined,
                }))
              }
            />
          </NameCheck>
        </GoabFormItem>
      )}
    </>
  );
};
