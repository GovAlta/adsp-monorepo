import { GoabBadge, GoabContainer, GoabSpinner, GoabText } from '@abgov/react-components';
import type { GoabIconType } from '@abgov/ui-components-common';
import { IconTile } from './IconTile';
import type { IconTone } from './IconTile';

interface StatTileProps {
  label: string;
  value: string | number;
  loading?: boolean;
  trend?: number;
  icon?: GoabIconType;
  tone?: IconTone;
}

export function StatTile({ label, value, loading = false, trend, icon, tone = 'info' }: StatTileProps) {
  return (
    <GoabContainer type="non-interactive" padding="compact">
      <div className="stat-tile__header">
        <GoabText tag="span" size="body-xs" color="secondary" mt="none" mb="none">
          {label}
        </GoabText>
        {icon && <IconTile icon={icon} tone={tone} />}
      </div>
      <div className="stat-tile__value">
        {loading ? (
          <span role="status" aria-label={`Loading ${label}`}>
            <GoabSpinner type="infinite" size="small" />
          </span>
        ) : (
          <GoabText tag="span" size="heading-m" mt="none" mb="none">
            {value}
          </GoabText>
        )}
        {trend !== undefined && (
          <GoabBadge
            type={trend >= 0 ? 'success' : 'emergency'}
            emphasis="subtle"
            iconType={trend >= 0 ? 'trending-up' : 'trending-down'}
            content={`${Math.abs(trend)}%`}
          />
        )}
      </div>
    </GoabContainer>
  );
}
