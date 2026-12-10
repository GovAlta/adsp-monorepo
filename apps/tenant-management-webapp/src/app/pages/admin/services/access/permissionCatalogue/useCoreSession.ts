import { CoreSession, CoreSessionClient, createCoreSessionClient } from '@lib/coreSession';
import { RootState } from '@store/index';
import { useEffect, useState } from 'react';
import { useSelector } from 'react-redux';

let client: CoreSessionClient | null = null;

export function useCoreSession(): { session: CoreSession | null; checked: boolean; client: CoreSessionClient | null } {
  const keycloakApi = useSelector((state: RootState) => state.config.keycloakApi);
  const [session, setSession] = useState<CoreSession | null>(null);
  const [checked, setChecked] = useState(false);

  if (!client && keycloakApi?.url) {
    client = createCoreSessionClient({ url: keycloakApi.url, clientId: keycloakApi.clientId });
  }

  useEffect(() => {
    let current = true;
    client
      ?.check()
      .then((result) => current && setSession(result))
      .catch(() => current && setSession(null))
      .finally(() => current && setChecked(true));
    return () => {
      current = false;
    };
  }, [keycloakApi?.url]);

  return { session, checked, client };
}
