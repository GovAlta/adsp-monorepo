import { AdspId, TenantService, User } from '@abgov/adsp-service-sdk';
import { InvalidOperationError } from '@core-services/core-common';
import axios, { isAxiosError } from 'axios';
import * as HttpStatusCodes from 'http-status-codes';
import { Logger } from 'winston';

// Group membership is read and changed with the signed-in user's own token, so Keycloak applies that user's
// realm-management permissions. Form service holds no admin rights in tenant realms.
export interface AccessGroupService {
  isMember(tenantId: AdspId, user: User, groupPath: string): Promise<boolean>;
  addMember(tenantId: AdspId, user: User, userId: string, groupPath: string): Promise<void>;
}

interface GroupRepresentation {
  id: string;
  path: string;
}

const LOG_CONTEXT = { context: 'AccessGroupService' };
const REQUEST_TIMEOUT_MS = 10000;
const MAX_USER_GROUPS = 1000;

const toSegments = (groupPath: string): string[] => groupPath.split('/').filter(Boolean);

// Members of a subgroup inherit the roles of its parent groups, so they count as members of the parent. Paths are
// compared without empty segments, so "/a/", "a" and "/a" are the same group, as they are for group-by-path.
const isWithinGroup = (path: string, groupPath: string): boolean => {
  const group = toSegments(groupPath);
  const member = toSegments(path);
  return group.length > 0 && group.every((segment, index) => member[index] === segment);
};

const toGroupByPath = (groupPath: string): string => toSegments(groupPath).map(encodeURIComponent).join('/');

const isStatus = (err: unknown, ...statuses: number[]): boolean =>
  isAxiosError(err) && statuses.includes(err.response?.status);

class KeycloakAccessGroupService implements AccessGroupService {
  constructor(
    private accessServiceUrl: URL,
    private tenantService: TenantService,
    private logger: Logger,
  ) {}

  private async adminUrl(tenantId: AdspId, path: string): Promise<string> {
    const tenant = await this.tenantService.getTenant(tenantId);
    return new URL(`/auth/admin/realms/${encodeURIComponent(tenant.realm)}${path}`, this.accessServiceUrl).href;
  }

  private request(user: User) {
    return { headers: { Authorization: `Bearer ${user.token?.bearer}` }, timeout: REQUEST_TIMEOUT_MS };
  }

  private unreachable(err: unknown, tenantId: AdspId, operation: string): Error {
    this.logger.error(`Error encountered trying to ${operation} in Keycloak. ${err}`, {
      ...LOG_CONTEXT,
      tenant: tenantId?.toString(),
    });
    return new InvalidOperationError(`Keycloak could not be reached to ${operation}. Try again later.`, {
      statusCode: HttpStatusCodes.BAD_GATEWAY,
    });
  }

  async isMember(tenantId: AdspId, user: User, groupPath: string): Promise<boolean> {
    try {
      const { data } = await axios.get<GroupRepresentation[]>(
        await this.adminUrl(tenantId, `/users/${encodeURIComponent(user.id)}/groups`),
        { ...this.request(user), params: { briefRepresentation: true, first: 0, max: MAX_USER_GROUPS } },
      );
      return data.some(({ path }) => isWithinGroup(path, groupPath));
    } catch (err) {
      if (isStatus(err, HttpStatusCodes.UNAUTHORIZED, HttpStatusCodes.FORBIDDEN)) {
        throw new InvalidOperationError(
          "Keycloak didn't allow checking that you're in the form's approver group. Reviewers need the " +
            'realm-management view-users role in the tenant realm.',
          { statusCode: HttpStatusCodes.FORBIDDEN },
        );
      }
      throw this.unreachable(err, tenantId, 'check the approver group');
    }
  }

  async addMember(tenantId: AdspId, user: User, userId: string, groupPath: string): Promise<void> {
    let group: GroupRepresentation;
    try {
      ({ data: group } = await axios.get<GroupRepresentation>(
        await this.adminUrl(tenantId, `/group-by-path/${toGroupByPath(groupPath)}`),
        this.request(user),
      ));
    } catch (err) {
      if (isStatus(err, HttpStatusCodes.NOT_FOUND)) {
        this.logger.warn(`User group '${groupPath}' of an access request doesn't exist in Keycloak.`, {
          ...LOG_CONTEXT,
          tenant: tenantId?.toString(),
        });
        throw new InvalidOperationError(
          "The form's user group doesn't exist in Keycloak. Update the form's access request settings.",
        );
      }
      if (isStatus(err, HttpStatusCodes.UNAUTHORIZED, HttpStatusCodes.FORBIDDEN)) {
        throw this.notAllowedToAdd();
      }
      throw this.unreachable(err, tenantId, 'find the user group');
    }

    try {
      // Adding a user who is already a member succeeds without a change, so a retried approval is harmless.
      await axios.put(
        await this.adminUrl(tenantId, `/users/${encodeURIComponent(userId)}/groups/${encodeURIComponent(group.id)}`),
        undefined,
        this.request(user),
      );
    } catch (err) {
      if (isStatus(err, HttpStatusCodes.NOT_FOUND)) {
        throw new InvalidOperationError(
          "The applicant's Keycloak account no longer exists, so access can't be granted.",
        );
      }
      if (isStatus(err, HttpStatusCodes.UNAUTHORIZED, HttpStatusCodes.FORBIDDEN)) {
        throw this.notAllowedToAdd();
      }
      throw this.unreachable(err, tenantId, 'add the applicant to the user group');
    }
  }

  private notAllowedToAdd(): Error {
    return new InvalidOperationError(
      "Keycloak didn't allow adding the applicant to the form's user group. Approvers need the realm-management " +
        'manage-users role in the tenant realm.',
      { statusCode: HttpStatusCodes.FORBIDDEN },
    );
  }
}

export function createAccessGroupService(
  accessServiceUrl: URL,
  tenantService: TenantService,
  logger: Logger,
): AccessGroupService {
  return new KeycloakAccessGroupService(accessServiceUrl, tenantService, logger);
}
