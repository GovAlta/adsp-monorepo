import { GoabBadge, GoabButton, GoabContainer, GoabText } from '@abgov/react-components';
import type { TenantDetail } from '../types';
import { RoleBadge } from './RoleBadge';
import { ServiceChip } from './ServiceChip';

interface TenantCardProps {
  tenant: TenantDetail;
  compact?: boolean;
}

const VISIBLE_SERVICE_COUNT = 4;

function formatRelativeTime(isoString: string): string {
  const diff = Date.now() - new Date(isoString).getTime();
  const mins = Math.floor(diff / 60000);
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  return `${Math.floor(hours / 24)}d ago`;
}

export function TenantCard({ tenant, compact = false }: TenantCardProps) {
  const visibleServices = tenant.services.slice(0, VISIBLE_SERVICE_COUNT);
  const extraCount = tenant.services.length - visibleServices.length;

  return (
    <GoabContainer type="non-interactive" padding={compact ? 'compact' : 'relaxed'}>
      <div className="tenant-card">
        <div className="tenant-card__header">
          <GoabText tag="h3" size="heading-xs" mt="none" mb="none">
            {tenant.name}
          </GoabText>
          <GoabBadge
            type={tenant.status === 'active' ? 'success' : 'archived'}
            emphasis="subtle"
            content={tenant.status}
          />
        </div>
        <GoabText tag="div" size="body-xs" color="secondary" mt="none" mb="none">
          Realm: {tenant.realm}
        </GoabText>

        <div className="chip-row">
          {tenant.roles.map((role) => (
            <RoleBadge key={role} role={role} />
          ))}
        </div>

        {!compact && (
          <div className="chip-row">
            {visibleServices.map((service) => (
              <ServiceChip key={service.serviceId} serviceName={service.name} url={service.url} />
            ))}
            {extraCount > 0 && (
              <GoabText tag="span" size="body-xs" color="secondary" mt="none" mb="none">
                +{extraCount} more
              </GoabText>
            )}
          </div>
        )}

        <div className="tenant-card__footer">
          {tenant.lastActivityAt && (
            <GoabText tag="span" size="body-xs" color="secondary" mt="none" mb="none">
              Active {formatRelativeTime(tenant.lastActivityAt)}
            </GoabText>
          )}
          <GoabButton
            size="compact"
            trailingIcon="open"
            onClick={() => window.open(tenant.openUrl, '_blank', 'noopener,noreferrer')}
          >
            Open Tenant
          </GoabButton>
        </div>
      </div>
    </GoabContainer>
  );
}
