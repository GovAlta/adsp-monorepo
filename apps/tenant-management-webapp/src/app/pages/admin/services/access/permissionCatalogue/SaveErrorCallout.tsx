import React, { FunctionComponent } from 'react';
import { GoabButton, GoabCallout } from '@abgov/react-components';
import type { CatalogueError } from '@core-services/permission-catalogue';

export interface SaveError {
  message: string;
  errors?: CatalogueError[];
  signIn?: boolean;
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
