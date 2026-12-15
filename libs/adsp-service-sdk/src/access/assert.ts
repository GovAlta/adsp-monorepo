import { formatUserForLog, User } from './user';
import { AdspId, GoAError, GoAErrorExtra } from '../utils';
import * as HttpStatusCodes from 'http-status-codes';

export class UnauthorizedUserError extends GoAError {
  constructor(operation: string, user: User, extra?: GoAErrorExtra) {
    super(`${formatUserForLog(user)?.replace(/^user /, 'User ') ?? 'Anonymous user'} not permitted to ${operation}.`, {
      statusCode: HttpStatusCodes.FORBIDDEN,
      ...extra,
    });

    Object.setPrototypeOf(this, UnauthorizedUserError.prototype);
  }
}

type AssertRole = (
  operation: string,
  roles: string | string[],
  roleProperties?: string | string[],
  allowCore?: boolean
  // eslint-disable-next-line @typescript-eslint/no-unsafe-function-type
) => <T extends Function>(
  // eslint-disable-next-line @typescript-eslint/no-unsafe-function-type
  target: object,
  propertyKey: string,
  descriptor: TypedPropertyDescriptor<T>
) => TypedPropertyDescriptor<T>;

export function hasRequiredRole(user: User, roles: string | string[]): boolean {
  if (!(roles instanceof Array)) {
    roles = [roles];
  }

  const userRoles = user?.roles || [];

  // If user has at least one of the roles, then they are permitted.
  const matchedRole = roles.find((required) => userRoles.includes(required));
  return !!matchedRole;
}

/**
 * Checks a broad service role that gates an endpoint. A request that the ADSP proxy authorized for a registered
 * application passes without the role, because the proxy checked the endpoint permission instead.
 * Never use it for a resource role, such as a file type or stream role: use hasRequiredRole or isAllowedUser.
 */
export function hasServiceRole(user: User, roles: string | string[]): boolean {
  return !!user?.isProxyAuthorized || hasRequiredRole(user, roles);
}

export function isAllowedTenant(user: User, tenantId: AdspId, allowCore = false): boolean {
  return (
    (allowCore && !!user?.isCore) ||
    (!!user?.tenantId && (!tenantId || tenantId.toString() === user.tenantId.toString()))
  );
}

export function isAllowedUser(user: User, tenantId: AdspId, roles: string | string[], allowCore = false): boolean {
  return isAllowedTenant(user, tenantId, allowCore) && hasRequiredRole(user, roles);
}

export const AssertRole: AssertRole =
  (operation, constRoles, roleProperties = [], allowCore = false) =>
  (_target, _propertyKey, descriptor) => {
    const method = descriptor.value;
    descriptor.value = function (...args: unknown[]) {
      const [user] = args as [User, ...unknown[]];

      const roles: string[] = constRoles instanceof Array ? [...constRoles] : constRoles ? [constRoles] : [];
      if (roleProperties) {
        const properties = roleProperties instanceof Array ? [...roleProperties] : [roleProperties];
        const propertyRoles = properties.reduce((values, property) => [...values, ...(this[property] || [])], []);
        roles.push(...propertyRoles);
      }

      // If we don't allow core user or user is not a core user, AND
      // User has no tenant ID or tenant context on this exists and doesn't match user tenant, THEN
      // user is not authorized.
      if (!isAllowedUser(user, this.tenantId, roles, allowCore)) {
        throw new UnauthorizedUserError(operation, user as User);
      }

      return method.apply(this, args);
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
    } as any;

    return descriptor;
  };

export const AssertCoreRole: AssertRole = (operation, roles) => (_target, _propertyKey, descriptor) => {
  const method = descriptor.value;
  descriptor.value = function (...args: unknown[]) {
    const [user] = args as [User, ...unknown[]];

    if (!(user as User)?.isCore || !hasRequiredRole(user, roles)) {
      throw new UnauthorizedUserError(operation, user as User);
    }

    return method.apply(this, args);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
  } as any;

  return descriptor;
};
