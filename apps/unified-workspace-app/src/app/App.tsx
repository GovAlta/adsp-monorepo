import { GoabSpinner, GoabText } from '@abgov/react-components';
import { SessionProvider, useSession } from './SessionContext';
import { PublicShell } from './shells/PublicShell';
import { AuthenticatedShell } from './shells/AuthenticatedShell';
import { OperatorShell } from './shells/OperatorShell';

function ShellRouter() {
  const { session, loading } = useSession();

  if (loading) {
    return (
      <div className="app-loading">
        <GoabSpinner type="infinite" size="xlarge" />
        <GoabText tag="p" size="body-s" color="secondary" mt="none" mb="none">
          Loading workspace...
        </GoabText>
      </div>
    );
  }

  if (!session?.authenticated) return <PublicShell />;
  if (session.shell === 'operator') return <OperatorShell session={session} />;
  return <AuthenticatedShell session={session} />;
}

export function App() {
  return (
    <SessionProvider>
      <ShellRouter />
    </SessionProvider>
  );
}
