import { render, screen } from '@testing-library/react';
import { NotFound } from './NotFound';

describe('NotFound', () => {
  test('says the page is not found', () => {
    render(<NotFound />);

    expect(screen.getByText('Page not found')).toBeTruthy();
  });

  test('explains that the page may be missing or restricted', () => {
    render(<NotFound />);

    expect(screen.getByText("This page doesn't exist or you don't have access to it")).toBeTruthy();
  });

  test('links back to the overview', () => {
    render(<NotFound />);

    expect(screen.getByText('Back to Overview').getAttribute('href')).toBe('#overview');
  });
});
