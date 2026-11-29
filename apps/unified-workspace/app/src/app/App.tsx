import { SessionProvider, useSession } from './SessionContext';
import { PublicShell } from './shells/PublicShell';
import { AuthenticatedShell } from './shells/AuthenticatedShell';
import { OperatorShell } from './shells/OperatorShell';

function ShellRouter() {
  const { session, loading } = useSession();

  if (loading) {
    return (
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          height: '100vh',
          flexDirection: 'column',
          gap: '16px',
        }}
      >
        <div
          style={{
            width: '48px',
            height: '48px',
            border: '4px solid #E8F2FA',
            borderTopColor: '#0070C4',
            borderRadius: '50%',
            animation: 'spin 1s linear infinite',
          }}
        />
        <p style={{ color: '#666', fontSize: '14px', margin: 0 }}>Loading workspace...</p>
        <style>{`@keyframes spin { to { transform: rotate(360deg); } }`}</style>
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
