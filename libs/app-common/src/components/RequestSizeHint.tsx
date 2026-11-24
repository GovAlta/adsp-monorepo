import { GoabBadge, GoabButton } from '@abgov/react-components';
import { FunctionComponent, useEffect, useRef, useState } from 'react';
import styled from 'styled-components';
import { RequestSize, UserContent } from '../types/agent';

/** Asks how big a message would be, without sending it. */
export type RequestSizeCheck = (content: UserContent) => Promise<RequestSize | undefined>;

const SIZE_CHECK_DELAY_MS = 600;

/**
 * Checks how big the message being written is once the user pauses typing or attaching, so a big one can be flagged
 * before it's sent. There is no size without a check or for an empty message. The content must keep its identity while
 * it doesn't change, since every new content restarts the delay.
 */
export function useRequestSize(checkSize: RequestSizeCheck | undefined, content: UserContent): RequestSize | undefined {
  const [size, setSize] = useState<RequestSize>();
  // Hosts may pass a new function on every render; keeping the latest in a ref stops that from restarting the delay.
  const checkSizeRef = useRef(checkSize);
  checkSizeRef.current = checkSize;
  const canCheck = Boolean(checkSize);

  useEffect(() => {
    if (!canCheck || content.length === 0) {
      setSize(undefined);
      return;
    }

    let current = true;
    const timer = setTimeout(async () => {
      try {
        const result = await checkSizeRef.current?.(content);
        if (current) {
          setSize(result);
        }
      } catch {
        // The hint is only a heads-up and agent-service still decides when the message arrives, so a failed check
        // just leaves the message unflagged.
        if (current) {
          setSize(undefined);
        }
      }
    }, SIZE_CHECK_DELAY_MS);

    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [canCheck, content]);

  return size;
}

interface RequestSizeHintProps {
  size: RequestSize;
  disabled?: boolean;
  onSend: () => void;
}

/** Tells the user, before they send it, that a big message will run in the background, and why. */
export const RequestSizeHint: FunctionComponent<RequestSizeHintProps> = ({ size, disabled, onSend }) => {
  const [showReason, setShowReason] = useState(false);

  return (
    <HintDiv data-testid="request-size-hint">
      <div className="hint-row">
        <div className="hint">
          <GoabBadge type="important" emphasis="subtle" iconType="time" content="Big request" />
          <span>This will run in the background.</span>
        </div>
        <GoabButton size="compact" disabled={disabled} testId="agent-send-to-queue" onClick={onSend}>
          Send to queue
        </GoabButton>
      </div>
      {size.reason && (
        <>
          <button
            type="button"
            className="why"
            aria-expanded={showReason}
            onClick={() => setShowReason((shown) => !shown)}
          >
            Why?
          </button>
          {showReason && <p className="reason">{size.reason}</p>}
        </>
      )}
    </HintDiv>
  );
};

const HintDiv = styled.div`
  margin: 0 var(--goa-space-xs);
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: var(--goa-space-2xs);
  font-size: var(--goa-font-size-2);

  .hint-row {
    align-self: stretch;
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: var(--goa-space-s);
  }

  .hint {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--goa-space-xs);
  }

  .why {
    padding: 0;
    border: none;
    background: none;
    color: var(--goa-color-interactive-default);
    font: inherit;
    text-decoration: underline;
    cursor: pointer;
  }

  .reason {
    margin: 0;
    color: var(--goa-color-text-secondary);
  }
`;
