import { useState } from 'react';
import { GoabAccordion, GoabBadge, GoabButton, GoabTable } from '@abgov/react-components';
import type { GoabBadgeType } from '@abgov/ui-components-common';
import { useApi } from '../useApi';
import { LoadState } from './LoadState';

type DeliveryStatus = 'sent' | 'failed' | 'pending' | 'no-email';

interface BroadcastStatus {
  tenants: Array<{ id: string; name: string; status: DeliveryStatus }>;
}

const STATUS_BADGE: Record<DeliveryStatus, { label: string; type: GoabBadgeType }> = {
  sent: { label: 'Sent', type: 'success' },
  failed: { label: 'Failed', type: 'emergency' },
  pending: { label: 'Pending', type: 'information' },
  'no-email': { label: 'No email on file', type: 'important' },
};

interface BroadcastStatusPanelProps {
  announcementId: string;
}

export function BroadcastStatusPanel({ announcementId }: BroadcastStatusPanelProps) {
  const [expanded, setExpanded] = useState(false);
  const api = useApi<BroadcastStatus>(
    expanded ? `/api/announcements/${encodeURIComponent(announcementId)}/broadcast-status` : null,
  );

  return (
    <div className="announcement__delivery">
      <GoabAccordion heading="Delivery status" headingSize="small" open={expanded} onChange={setExpanded}>
        {expanded && (
          <LoadState loading={api.loading} error={api.error} onRetry={api.reload}>
            <GoabTable width="100%">
              <thead>
                <tr>
                  <th>Tenant</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {(api.data?.tenants ?? []).map((tenant) => (
                  <tr key={tenant.id}>
                    <td>{tenant.name}</td>
                    <td>
                      <GoabBadge
                        type={STATUS_BADGE[tenant.status].type}
                        emphasis="subtle"
                        content={STATUS_BADGE[tenant.status].label}
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </GoabTable>
            <GoabButton type="tertiary" size="compact" leadingIcon="refresh" mt="s" onClick={api.reload}>
              Refresh status
            </GoabButton>
          </LoadState>
        )}
      </GoabAccordion>
    </div>
  );
}
