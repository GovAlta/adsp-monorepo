import { LoadingScreen } from './components/LoadingScreen';
import { SessionProvider, useSession } from './SessionContext';
import { PublicShell } from './shells/PublicShell';
import { AuthenticatedShell } from './shells/AuthenticatedShell';

function ShellRouter() {
  const { session, loading } = useSession();

  if (loading) return <LoadingScreen title="Loading workspace" />;
  if (!session?.authenticated) return <PublicShell />;
  return <AuthenticatedShell session={session} />;
}

export function App() {
  return (
    <SessionProvider>
      <ShellRouter />
    </SessionProvider>
  );
}
