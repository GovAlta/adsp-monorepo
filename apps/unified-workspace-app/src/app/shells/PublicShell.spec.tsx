import { fireEvent, render, screen } from '@testing-library/react';
import { PublicShell } from './PublicShell';

describe('PublicShell', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  test('renders the hero heading', () => {
    render(<PublicShell />);

    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('One Platform. Every GoA Digital Service.');
  });

  test.each(['Form Service', 'File Service', 'Notification Service', 'PDF Service', 'Event Service', 'Status Service'])(
    'lists %s in the platform services section',
    (serviceName) => {
      render(<PublicShell />);

      expect(screen.getByText(serviceName)).toBeTruthy();
    },
  );

  test('offers a single sign in action', () => {
    render(<PublicShell />);

    expect(screen.getAllByText(/^Sign In/)).toHaveLength(1);
  });

  test('opens the documentation in a new tab without an opener', () => {
    const open = jest.spyOn(window, 'open').mockReturnValue(null);
    render(<PublicShell />);

    fireEvent(screen.getByText('View Documentation'), new CustomEvent('_click'));

    expect(open).toHaveBeenCalledWith('https://govalta.github.io/adsp-monorepo', '_blank', 'noopener,noreferrer');
  });

  test('links the footer to the deployment guide', () => {
    render(<PublicShell />);

    expect(screen.getByText('Deployment Guide').getAttribute('href')).toBe(
      'https://govalta.github.io/adsp-monorepo/platform/deployment.html',
    );
  });
});
