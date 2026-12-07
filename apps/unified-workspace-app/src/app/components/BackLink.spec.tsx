import { render, screen } from '@testing-library/react';
import { BackLink } from './BackLink';

describe('BackLink', () => {
  test('links back to the overview by default', () => {
    render(<BackLink />);

    expect(screen.getByText('Back to Overview').getAttribute('href')).toBe('#overview');
  });

  test('uses the provided destination and label', () => {
    render(<BackLink href="#tenants" label="Back to My Tenants" />);

    expect(screen.getByText('Back to My Tenants').getAttribute('href')).toBe('#tenants');
  });
});
