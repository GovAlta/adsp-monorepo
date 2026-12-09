import { render, screen } from '@testing-library/react';
import { App } from './App';

describe('App', () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => window.history.replaceState({}, '', '/'));

  it('keeps a tenant sign-in mode chosen on the public page, since signing in drops the query', async () => {
    global.fetch = jest.fn().mockResolvedValue({ ok: false, status: 401, json: async () => ({}) });
    window.history.replaceState({}, '', '/?tenantSignIn=frames');

    render(<App />);

    expect(await screen.findByText('One Platform. Every GoA Digital Service.')).toBeTruthy();
    expect(localStorage.getItem('adsp-tenant-sign-in-mode')).toBe('frames');
  });
});
