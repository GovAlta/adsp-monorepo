import { GoabIcon } from '@abgov/react-components';
import type { GoabIconType } from '@abgov/ui-components-common';

export type IconTone = 'info' | 'brand' | 'success' | 'emergency' | 'warning' | 'accent';

interface IconTileProps {
  icon: GoabIconType;
  tone: IconTone;
}

export function IconTile({ icon, tone }: IconTileProps) {
  return (
    <div className={`icon-tile icon-tile--${tone}`} aria-hidden="true">
      <GoabIcon type={icon} size="large" theme="filled" />
    </div>
  );
}
