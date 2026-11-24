import { useEffect, useRef } from 'react';

/** Calls `poll` every `intervalMs` while `active`, and stops when inactive or unmounted. */
export function usePolling(active: boolean, intervalMs: number, poll: () => void): void {
  const pollRef = useRef(poll);
  pollRef.current = poll;

  useEffect(() => {
    if (!active) {
      return undefined;
    }
    const timer = setInterval(() => pollRef.current(), intervalMs);
    return () => clearInterval(timer);
  }, [active, intervalMs]);
}
