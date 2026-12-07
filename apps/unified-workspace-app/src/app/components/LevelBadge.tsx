import { GoabBadge } from '@abgov/react-components';
import type { GoabBadgeType } from '@abgov/ui-components-common';

const LEVEL_TYPES: Record<string, GoabBadgeType> = {
  info: 'information',
  success: 'success',
  warn: 'important',
  warning: 'important',
  error: 'emergency',
  critical: 'emergency',
};

interface LevelBadgeProps {
  level: string;
  content?: string;
}

export function LevelBadge({ level, content }: LevelBadgeProps) {
  const key = level.toLowerCase();

  return (
    <GoabBadge type={LEVEL_TYPES[key] ?? 'information'} emphasis="subtle" content={content ?? key.toUpperCase()} />
  );
}
