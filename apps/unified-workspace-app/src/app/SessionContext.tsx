import { createContext, useContext, useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import type { SessionResponse } from './types';

interface SessionContextValue {
  session: SessionResponse | null;
  loading: boolean;
  error: string | null;
}

const SessionContext = createContext<SessionContextValue>({ session: null, loading: true, error: null });

export function SessionProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<SessionResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetch('/api/session')
      .then((r) => {
        // Token Handler answers 401 when nobody is signed in.
        if (r.status === 401) return { authenticated: false, platformRoles: [], tenants: [], shell: 'public' };
        if (!r.ok) throw new Error('API unavailable');
        return r.json();
      })
      .then((data: SessionResponse) => {
        setSession(data);
        setLoading(false);
      })
      .catch(() => {
        setSession(null);
        setLoading(false);
        setError('Your session could not be loaded. Please sign in again.');
      });
  }, []);

  return <SessionContext.Provider value={{ session, loading, error }}>{children}</SessionContext.Provider>;
}

export const useSession = () => useContext(SessionContext);
