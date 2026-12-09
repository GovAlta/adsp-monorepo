import { render, screen } from '@testing-library/react';
import { SessionProvider, useSession } from './SessionContext';

function Probe() {
  const { session, error, loading } = useSession();
  return <span>{loading ? 'loading' : `${session?.authenticated}:${error}`}</span>;
}

describe('SessionProvider', () => {
  it('treats a 401 from the session endpoint as signed out, not as an error', async () => {
    global.fetch = jest.fn().mockResolvedValue({ ok: false, status: 401, json: async () => ({}) });

    render(
      <SessionProvider>
        <Probe />
      </SessionProvider>,
    );

    expect(await screen.findByText('false:null')).toBeTruthy();
  });

  it('still reports other failures as an error', async () => {
    global.fetch = jest.fn().mockResolvedValue({ ok: false, status: 502, json: async () => ({}) });

    render(
      <SessionProvider>
        <Probe />
      </SessionProvider>,
    );

    expect(await screen.findByText('undefined:Your session could not be loaded. Please sign in again.')).toBeTruthy();
  });
});
