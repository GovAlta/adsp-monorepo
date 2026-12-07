import { GoabBadge } from '@abgov/react-components';
import type { GoabBadgeType } from '@abgov/ui-components-common';

interface ServiceChipProps {
  serviceName: string;
  url?: string;
}

const SERVICE_BADGE_TYPES: Record<string, GoabBadgeType> = {
  'Form Service': 'information',
  'File Service': 'lilac',
  'Notification Service': 'success',
  'PDF Service': 'emergency',
  'Event Service': 'sunset',
  'Status Service': 'sky',
  'Calendar Service': 'dawn',
  'Configuration Service': 'pasture',
  'Directory Service': 'archived',
};

export function ServiceChip({ serviceName, url }: ServiceChipProps) {
  const badge = (
    <GoabBadge
      type={SERVICE_BADGE_TYPES[serviceName] ?? 'default'}
      emphasis="subtle"
      content={serviceName.replace(' Service', '')}
      ariaLabel={serviceName}
    />
  );

  if (!url) return badge;

  return (
    <a className="chip-link" href={url} target="_blank" rel="noopener noreferrer">
      {badge}
    </a>
  );
}
