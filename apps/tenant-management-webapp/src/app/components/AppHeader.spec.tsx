import React from 'react';
import '@testing-library/jest-dom';
import { render, screen } from '@testing-library/react';
import { Provider } from 'react-redux';
import configureStore from 'redux-mock-store';
import AppHeader from './AppHeader';

jest.mock('./aiRequests/AiRequestsMenu', () => ({
  AiRequestsMenu: () => <div data-testid="ai-requests-menu" />,
}));
jest.mock('@lib/keycloak', () => ({ getIdpHint: jest.fn() }));
jest.mock('@store/tenant/actions', () => ({ TenantAdminLogin: jest.fn(), TenantLogout: jest.fn() }));

const mockStore = configureStore([]);

function renderHeader(authenticated: boolean, admin: boolean) {
  const store = mockStore({ session: { authenticated, userInfo: { name: 'Subbu Mettu' } } });
  return render(
    <Provider store={store}>
      <AppHeader admin={admin} />
    </Provider>,
  );
}

describe('AppHeader', () => {
  it('shows AI requests to a signed-in admin', () => {
    // Act
    renderHeader(true, true);

    // Assert
    expect(screen.getByTestId('ai-requests-menu')).toBeInTheDocument();
  });

  it.each([
    ['on public pages', true, false],
    ['before sign in', false, true],
  ])('leaves AI requests out %s', (_case, authenticated, admin) => {
    // Act
    renderHeader(authenticated, admin);

    // Assert
    expect(screen.queryByTestId('ai-requests-menu')).toBeNull();
  });
});
