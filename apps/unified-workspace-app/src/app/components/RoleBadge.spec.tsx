import { render } from '@testing-library/react';
import { RoleBadge } from './RoleBadge';

const badgeOf = (role: string) => {
  const { container } = render(<RoleBadge role={role} />);
  return container.querySelector('goa-badge') as HTMLElement;
};

describe('RoleBadge', () => {
  test.each([
    ['tenant:admin', 'Admin'],
    ['tenant:member', 'Member'],
  ])('labels %s as %s', (role, label) => {
    expect(badgeOf(role).getAttribute('content')).toBe(label);
  });

  test('turns an unknown role into a readable label', () => {
    expect(badgeOf('tenant:form-reviewer').getAttribute('content')).toBe('Tenant Form Reviewer');
  });

  test.each([
    ['tenant:admin', 'information'],
    ['urn:ads:platform:audit-service:audit-reader', 'important'],
    ['tenant:member', 'default'],
  ])('shows %s as a %s badge', (role, type) => {
    expect(badgeOf(role).getAttribute('type')).toBe(type);
  });

  test('keeps the raw role name for assistive technology', () => {
    expect(badgeOf('urn:ads:platform:audit-service:audit-reader').getAttribute('arialabel')).toBe(
      'urn:ads:platform:audit-service:audit-reader',
    );
  });
});
