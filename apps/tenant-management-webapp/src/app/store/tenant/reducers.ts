import {
  ActionType,
  CREATE_TENANT,
  CREATE_TENANT_SUCCESS,
  FETCH_REALM_ROLES_FAILED,
  FETCH_REALM_ROLES_SUCCESS,
  FETCH_TENANT_SUCCESS,
  SELECT_TENANT,
  TENANT_CREATION_LIMIT_REACHED,
  UPDATE_LOGIN_SUCCESS,
  UPDATE_TENANT_ADMIN_INFO,
  UPDATE_TENANT_CREATED,
} from './actions';
import { TENANT_INIT, Tenant } from './models';

export default (state = TENANT_INIT, action: ActionType): Tenant => {
  switch (action.type) {
    case FETCH_TENANT_SUCCESS:
      return {
        ...state,
        id: action.payload.id,
        name: action.payload.name,
        adminEmail: action.payload.adminEmail,
        realm: action.payload.realm,
      };

    case UPDATE_TENANT_ADMIN_INFO:
      if (action.payload.isTenantAdmin === false) {
        return { ...state, isTenantAdmin: false };
      }

      return { ...state, ...action.payload };

    // Cleared on each attempt, so a repeated limit error still changes state and the page can react to it.
    case CREATE_TENANT:
      return {
        ...state,
        creationLimitMessage: undefined,
      };

    case TENANT_CREATION_LIMIT_REACHED:
      return {
        ...state,
        creationLimitMessage: action.payload,
      };

    case CREATE_TENANT_SUCCESS:
      return {
        ...state,
        isTenantCreated: true,
        realm: action.payload,
      };

    case UPDATE_TENANT_CREATED:
      return {
        ...state,
        isTenantCreated: false,
      };

    case SELECT_TENANT:
      return {
        ...state,
        realm: action.payload,
      };

    case FETCH_REALM_ROLES_SUCCESS:
      return {
        ...state,
        realmRoles: action.payload,
        realmRolesFailed: false,
      };

    case FETCH_REALM_ROLES_FAILED:
      return {
        ...state,
        realmRolesFailed: true,
      };

    case UPDATE_LOGIN_SUCCESS: {
      return {
        ...state,
        loginSucceeded: action.payload,
      };
    }

    default:
      return state;
  }
};
