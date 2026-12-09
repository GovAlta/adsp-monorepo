import { fireEvent, render, screen } from '@testing-library/react';
import { useTenantConnections } from '../TenantConnectionsContext';
import type { ConnectionState } from '../tenantConnections';
import { TenantConnectionsNotice } from './TenantConnectionsNotice';

jest.mock('../TenantConnectionsContext', () => ({ useTenantConnections: jest.fn() }));

function renderWith(states: Record<string, ConnectionState>) {
  const connectAll = jest.fn();
  jest.mocked(useTenantConnections).mockReturnValue({
    states,
    ready: true,
    connect: jest.fn(),
    connectAll,
  });
  const view = render(<TenantConnectionsNotice />);
  return { ...view, connectAll };
}

describe('TenantConnectionsNotice', () => {
  it.each([
    ['one tenant', { t1: 'connected', t2: 'failed', t3: 'refused' }],
    ['several tenants', { t1: 'failed', t2: 'connected', t3: 'failed' }],
  ] as const)('asks the user to connect when %s need them, without listing them', (_case, states) => {
    const { container, connectAll } = renderWith(states);

    expect(screen.getByText("We couldn't connect to some of your tenants automatically.")).toBeTruthy();
    expect(container.textContent).not.toMatch(/Alpha|Beta|Gamma/);
    expect(container.querySelector('goa-button')?.textContent).toBe('Connect');
    fireEvent(container.querySelector('goa-button') as Element, new CustomEvent('_click'));
    expect(connectAll).toHaveBeenCalled();
  });

  it('stays hidden while tenants are still connecting, and when nothing needs the user', () => {
    expect(renderWith({ t1: 'failed', t2: 'connecting' }).container.innerHTML).toBe('');
    expect(renderWith({ t1: 'connected', t2: 'refused' }).container.innerHTML).toBe('');
  });
});
