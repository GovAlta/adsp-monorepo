import tenantReducer from './reducers';
import { CreateTenant, FetchRealmRolesFailed, FetchRealmRolesSuccess, TenantCreationLimitReached } from './actions';
import { TENANT_INIT } from './models';

describe('tenant reducer creation limit', () => {
  it('stores the creation limit message', () => {
    // Arrange / Act
    const state = tenantReducer(TENANT_INIT, TenantCreationLimitReached('You can create up to 3 tenants.'));

    // Assert
    expect(state.creationLimitMessage).toBe('You can create up to 3 tenants.');
  });

  it('clears the creation limit message on a new create attempt', () => {
    // Arrange
    const limited = { ...TENANT_INIT, creationLimitMessage: 'You can create up to 3 tenants.' };

    // Act
    const state = tenantReducer(limited, CreateTenant('another'));

    // Assert
    expect(state.creationLimitMessage).toBeUndefined();
  });
});

describe('tenant reducer realm roles', () => {
  it('marks realm roles as failed when the fetch fails', () => {
    // Arrange / Act
    const state = tenantReducer(TENANT_INIT, FetchRealmRolesFailed());

    // Assert
    expect(state.realmRolesFailed).toBe(true);
    expect(state.realmRoles).toBeNull();
  });

  it('clears the failed flag when roles load', () => {
    // Arrange
    const failed = { ...TENANT_INIT, realmRolesFailed: true };

    // Act
    const state = tenantReducer(failed, FetchRealmRolesSuccess([{ id: '1', name: 'admin' }]));

    // Assert
    expect(state.realmRolesFailed).toBe(false);
    expect(state.realmRoles).toEqual([{ id: '1', name: 'admin' }]);
  });
});
