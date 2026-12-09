import { GoabButton, GoabCallout } from '@abgov/react-components';
import { useTenantConnections } from '../TenantConnectionsContext';

// Shown on every page, so a tenant that needs the user isn't missed by someone who never opens My Tenants.
export function TenantConnectionsNotice() {
  const { states, connectAll } = useTenantConnections();
  const results = Object.values(states);
  if (results.includes('connecting') || !results.includes('failed')) return null;

  return (
    <div className="tenant-connections-notice">
      <GoabCallout type="information" heading="Missing tenants">
        <p>We couldn't connect to some of your tenants automatically.</p>
        <GoabButton size="compact" onClick={connectAll}>
          Connect
        </GoabButton>
      </GoabCallout>
    </div>
  );
}
