import { render } from '@testing-library/react';
import { StatusBadge } from './StatusBadge';

const badgeOf = (status?: string) => {
  const { container } = render(<StatusBadge status={status} />);
  return container.querySelector('goa-badge') as Element;
};

describe('StatusBadge', () => {
  test('shows active as a success badge', () => {
    expect(badgeOf('active').getAttribute('type')).toBe('success');
  });

  test('shows inactive as an archived badge', () => {
    expect(badgeOf('inactive').getAttribute('type')).toBe('archived');
  });

  test('shows pending as an important badge', () => {
    expect(badgeOf('pending').getAttribute('type')).toBe('important');
  });

  test('shows an unknown status as an information badge', () => {
    expect(badgeOf('migrating').getAttribute('type')).toBe('information');
  });

  test('treats a missing status as active', () => {
    expect(badgeOf(undefined).getAttribute('content')).toBe('active');
  });

  test('normalises the label', () => {
    expect(badgeOf('  Active ').getAttribute('content')).toBe('active');
  });
});
