import React, { FunctionComponent } from 'react';
import { GoabButton, GoabCallout } from '@abgov/react-components';
import type { CatalogueError } from '@core-services/permission-catalogue';

export interface SaveError {
  message: string;
  errors?: CatalogueError[];
  signIn?: boolean;
  // The catalogue entry that the save was for, for example permissions[4].
  entryPath?: string;
}

export interface SplitSaveError {
  fields: Record<string, string>;
  callout: SaveError | null;
}

// Validation errors of the saved entry belong on its fields. The callout keeps every other error.
export function splitFieldErrors(error?: SaveError | null): SplitSaveError {
  if (!error?.entryPath || !error.errors?.length) {
    return { fields: {}, callout: error ?? null };
  }
  const prefix = `${error.entryPath}.`;
  const fields: Record<string, string> = {};
  const others: CatalogueError[] = [];
  for (const entryError of error.errors) {
    if (entryError.path.startsWith(prefix)) {
      const field = entryError.path.slice(prefix.length);
      fields[field] = fields[field] ? `${fields[field]} ${entryError.message}` : entryError.message;
    } else {
      others.push(entryError);
    }
  }
  return { fields, callout: others.length ? { ...error, errors: others } : null };
}

interface Props {
  error?: SaveError | null;
  onSignIn?: () => void;
}

export const SaveErrorCallout: FunctionComponent<Props> = ({ error, onSignIn }) =>
  error ? (
    <GoabCallout type="emergency" heading="Not saved" testId="catalogue-save-error">
      <p>{error.message}</p>
      {error.errors?.length > 0 && (
        <ul>
          {error.errors.map(({ path, message }) => (
            <li key={`${path} ${message}`}>{message}</li>
          ))}
        </ul>
      )}
      {error.signIn && onSignIn && (
        <GoabButton type="secondary" size="compact" onClick={onSignIn} testId="catalogue-sign-in">
          Sign in
        </GoabButton>
      )}
    </GoabCallout>
  ) : null;
