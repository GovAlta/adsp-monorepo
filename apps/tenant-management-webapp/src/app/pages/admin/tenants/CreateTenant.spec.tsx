import React from 'react';
import { Provider } from 'react-redux';
import { MemoryRouter } from 'react-router-dom';
import configureStore from 'redux-mock-store';
import { fireEvent, render } from '@testing-library/react';
import '@testing-library/jest-dom';
import CreateRealm from './CreateTenant';
import { CHECK_IS_TENANT_ADMIN, FETCH_CREATION_LIMIT } from '@store/tenant/actions';

const mockStore = configureStore([]);

const storeFor = (tenant: Record<string, unknown>) =>
  mockStore({
    config: { serviceUrls: {}, featureFlags: {}, keycloakApi: {} },
    tenant: { realm: 'first-realm', ...tenant },
    session: {
      userInfo: { email: 'admin@gov.ab.ca' },
    },
    notifications: { notifications: [] },
  });

const renderWith = (store: ReturnType<typeof storeFor>) =>
  render(
    <Provider store={store}>
      <MemoryRouter>
        <CreateRealm />
      </MemoryRouter>
    </Provider>,
  );

describe('CreateTenant page', () => {
  it('shows the create form to a user who already administers a tenant', () => {
    const store = storeFor({ isTenantAdmin: true, adminInTenants: [{ name: 'First', realm: 'first-realm' }] });
    const { getByText, baseElement, queryByText } = renderWith(store);

    expect(getByText('Create tenant', { selector: 'h2' })).toBeInTheDocument();
    expect(baseElement.querySelector("goa-input[name='name']")).toBeInTheDocument();
    expect(queryByText(/has already created a tenant/)).toBeNull();
    expect(queryByText(/one tenant/)).toBeNull();
  });

  it('does not look up the tenants the user already administers', () => {
    const store = storeFor({ isTenantAdmin: true });
    renderWith(store);

    expect(store.getActions().map((action) => action.type)).not.toContain(CHECK_IS_TENANT_ADMIN);
  });

  it('shows the creation limit message in a callout instead of the input fields', () => {
    const message = 'You can create up to 3 tenants and you already administer 3.';
    const store = storeFor({ creationLimitMessage: message });
    const { baseElement, getByText } = renderWith(store);

    const callout = baseElement.querySelector("goa-callout[testid='tenant-creation-limit-callout']");
    expect(callout).toBeInTheDocument();
    expect(callout).toHaveAttribute('heading', 'Tenant creation limit reached');
    expect(getByText(message)).toBeInTheDocument();
    expect(baseElement.querySelector("goa-input[name='name']")).toBeNull();
    expect(baseElement.querySelector("goa-button[testid='create-tenant-button']")).toBeNull();
  });

  it('looks up the creation limit once the user info is loaded', () => {
    const store = storeFor({});
    renderWith(store);

    expect(store.getActions().map((action) => action.type)).toContain(FETCH_CREATION_LIMIT);
  });

  it('renders nothing until the user info is loaded', () => {
    const store = mockStore({
      config: { serviceUrls: {}, featureFlags: {}, keycloakApi: {} },
      tenant: {},
      session: {},
      notifications: { notifications: [] },
    });

    expect(() => renderWith(store as never)).not.toThrow();
  });

  it('shows no creation limit callout before the limit is reached', () => {
    const { baseElement } = renderWith(storeFor({}));

    expect(baseElement.querySelector("goa-callout[testid='tenant-creation-limit-callout']")).toBeNull();
  });

  describe('create button', () => {
    const typeName = (baseElement: HTMLElement, value: string) =>
      fireEvent(baseElement.querySelector("goa-input[name='name']"), new CustomEvent('_change', { detail: { name: 'name', value } }));
    const createButton = (baseElement: HTMLElement) =>
      baseElement.querySelector("goa-button[testid='create-tenant-button']");

    it('is enabled once a name is entered', () => {
      const { baseElement } = renderWith(storeFor({}));

      typeName(baseElement, 'Second');

      expect(createButton(baseElement)).not.toHaveAttribute('disabled', 'true');
    });
  });
});
