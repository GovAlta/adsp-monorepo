import { render } from '@testing-library/react';
import { LevelBadge } from './LevelBadge';

const badgeOf = (level: string, content?: string) => {
  const { container } = render(<LevelBadge level={level} content={content} />);
  return container.querySelector('goa-badge') as Element;
};

describe('LevelBadge', () => {
  test.each([
    ['info', 'information'],
    ['warn', 'important'],
    ['warning', 'important'],
    ['error', 'emergency'],
    ['critical', 'emergency'],
  ])('shows %s as a %s badge', (level, type) => {
    expect(badgeOf(level).getAttribute('type')).toBe(type);
  });

  test('shows an unknown level as an information badge', () => {
    expect(badgeOf('debug').getAttribute('type')).toBe('information');
  });

  test('uses the uppercase level as the label', () => {
    expect(badgeOf('warn').getAttribute('content')).toBe('WARN');
  });

  test('uses the provided label when given', () => {
    expect(badgeOf('warn', 'Warning').getAttribute('content')).toBe('Warning');
  });
});
