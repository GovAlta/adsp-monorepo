import React, { ReactNode, useEffect, useState } from 'react';
import { GoabButton } from '@abgov/react-components';
import { useDispatch, useSelector } from 'react-redux';
import { RootState } from '@store/index';
import {
  lookUpSharepointName,
  SharepointListKind,
  SharepointNameLookup,
  sharepointLookupKey,
} from '@store/sharePoint/actions';
import { CheckboxRow } from '../styled-components';
import { describeTestFailure } from './destinationHelpers';

interface NameCheckProps {
  connectionId: string;
  name: string;
  kind: SharepointListKind;
  testId: string;
  describe: (lookup: SharepointNameLookup) => string;
  onFound: (listId: string) => void;
  // The name input, shown beside the Check button.
  children: ReactNode;
}

// Looks a name up on the connection's site, and passes on the ID of what was found.
export const NameCheck = ({
  connectionId,
  name,
  kind,
  testId,
  describe,
  onFound,
  children,
}: NameCheckProps): JSX.Element => {
  const dispatch = useDispatch();
  const lookup = useSelector(
    (state: RootState) => state.sharepoint.nameLookups?.[sharepointLookupKey(connectionId, kind, name)],
  );
  const foundId = lookup?.status === 'found' ? lookup.listId : undefined;
  const [tried, setTried] = useState(false);

  useEffect(() => {
    if (foundId) {
      onFound(foundId);
    }
    // Only a new check result passes on an ID; the user's own edits clear it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [foundId]);

  const message = () => {
    if (lookup.loading) {
      return 'Checking the site…';
    }
    return lookup.errorCode ? describeTestFailure(lookup.errorCode) : describe(lookup);
  };

  // Check stays clickable and says what is missing, since a greyed-out button doesn't say why.
  const missing = !connectionId ? 'Choose a connection first.' : !name.trim() ? 'Enter a name first.' : undefined;
  const check = () => {
    setTried(true);
    if (!missing) {
      dispatch(lookUpSharepointName(connectionId, name, kind));
    }
  };

  return (
    <>
      <CheckboxRow>
        {children}
        <GoabButton
          size="compact"
          type="secondary"
          testId={`${testId}-check`}
          disabled={lookup?.loading}
          onClick={check}
        >
          Check
        </GoabButton>
      </CheckboxRow>
      {tried && missing ? (
        <p data-testid={`${testId}-check-result`}>{missing}</p>
      ) : (
        lookup && <p data-testid={`${testId}-check-result`}>{message()}</p>
      )}
    </>
  );
};
