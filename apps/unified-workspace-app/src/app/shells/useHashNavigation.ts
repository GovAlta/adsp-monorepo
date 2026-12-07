import { useCallback, useEffect, useState } from 'react';

const DEFAULT_HASH = 'overview';

function readHash(): string {
  return window.location.hash.replace('#', '') || DEFAULT_HASH;
}

export function useHashNavigation(): [string, (hash: string) => void] {
  const [activeHash, setActiveHash] = useState(readHash);

  useEffect(() => {
    const onHashChange = () => setActiveHash(readHash());
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  const navigate = useCallback((hash: string) => {
    window.location.hash = hash;
    setActiveHash(hash);
  }, []);

  return [activeHash, navigate];
}
