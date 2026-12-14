import { expectSaga } from 'redux-saga-test-plan';
import { KeycloakApi } from '@store/access/api';
import { ERROR_NOTIFICATION } from '@store/notifications/actions';
import { CreateTenant, FetchRealmRolesFailed, FetchRealmRolesSuccess, TenantCreationLimitReached } from './actions';
import { TenantApi, TenantRequestError } from './api';
import { createTenant, fetchRealmRoles, getAccessToken } from './sagas';

const state = {
  config: {
    keycloakApi: { url: 'https://keycloak.example/auth/admin/realms' },
    tenantApi: { host: 'https://tenant.example' },
  },
  session: { realm: 'tenant-realm' },
  tenant: { realmRoles: null },
};

const provideToken = {
  call(effect, next) {
    if (effect.fn === getAccessToken) {
      return 'token';
    }
    return next();
  },
};

describe('fetchRealmRoles', () => {
  afterEach(() => jest.restoreAllMocks());

  it('stores the realm roles when the request succeeds', async () => {
    // Arrange
    const roles = [{ id: '1', name: 'admin' }];
    jest.spyOn(KeycloakApi.prototype, 'getRoles').mockResolvedValue(roles);

    // Act / Assert
    await expectSaga(fetchRealmRoles)
      .withState(state)
      .provide(provideToken)
      .put(FetchRealmRolesSuccess(roles))
      .not.put(FetchRealmRolesFailed())
      .run();
  });

  it('marks realm roles as failed and notifies when the request fails', async () => {
    // Arrange
    jest.spyOn(KeycloakApi.prototype, 'getRoles').mockRejectedValue(new Error('Request failed with status code 403'));

    // Act
    const { effects } = await expectSaga(fetchRealmRoles)
      .withState(state)
      .provide(provideToken)
      .put(FetchRealmRolesFailed())
      .run();

    // Assert
    const putTypes = effects.put.map((effect) => effect.payload.action.type);
    expect(putTypes).toContain(ERROR_NOTIFICATION);
  });

  it('does not fetch again once roles are loaded', async () => {
    // Arrange
    const getRoles = jest.spyOn(KeycloakApi.prototype, 'getRoles');

    // Act
    await expectSaga(fetchRealmRoles)
      .withState({ ...state, tenant: { realmRoles: [{ id: '1', name: 'admin' }] } })
      .provide(provideToken)
      .run();

    // Assert
    expect(getRoles).not.toHaveBeenCalled();
  });
});

describe('createTenant', () => {
  afterEach(() => jest.restoreAllMocks());

  it('reports the creation limit instead of notifying when the API answers 429', async () => {
    // Arrange
    const message = 'You can create up to 3 tenants and you already administer 3.';
    jest.spyOn(TenantApi.prototype, 'createTenant').mockRejectedValue(new TenantRequestError(message, 429));

    // Act / Assert
    await expectSaga(createTenant, CreateTenant('fourth'))
      .withState(state)
      .provide(provideToken)
      .put(TenantCreationLimitReached(message))
      .not.put.like({ action: { type: ERROR_NOTIFICATION } })
      .run();
  });

  it('notifies for other create errors', async () => {
    // Arrange
    const message = 'This tenant name has already been used. Please enter a different tenant name.';
    jest.spyOn(TenantApi.prototype, 'createTenant').mockRejectedValue(new TenantRequestError(message, 400));

    // Act / Assert
    await expectSaga(createTenant, CreateTenant('taken'))
      .withState(state)
      .provide(provideToken)
      .put.like({ action: { type: ERROR_NOTIFICATION } })
      .not.put(TenantCreationLimitReached(message))
      .run();
  });
});
