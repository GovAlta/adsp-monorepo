import { InvalidOperationError } from '@core-services/core-common';
import * as HttpStatusCodes from 'http-status-codes';
import { Logger } from 'winston';
import { environment } from '../../environments/environment';
import { TenantRepository } from '../repository';

const LOG_CONTEXT = { context: 'TenantRouter' };

/** TENANT_CREATION_LIMIT_PER_USER (3 by default), for routers created without an explicit limit. */
export const DEFAULT_CREATION_LIMIT_PER_USER = environment.TENANT_CREATION_LIMIT_PER_USER;

// An InvalidOperationError, because the shared error handler answers only the error types it knows.
export class TenantCreationLimitError extends InvalidOperationError {
  constructor(message?: string) {
    super(message, { statusCode: HttpStatusCodes.TOO_MANY_REQUESTS });

    Object.setPrototypeOf(this, TenantCreationLimitError.prototype);
  }
}

/** A null limit means the caller is exempt, so nothing is counted against them. */
export interface CreationAllowance {
  limit: number | null;
  used: number;
  remaining: number | null;
}

const tenants = (count: number) => `${count} ${count === 1 ? 'tenant' : 'tenants'}`;

/** Counted from stored tenants of every status, so the limit holds across replicas and includes archived tenants. */
export async function getCreationAllowance(
  repository: TenantRepository,
  email: string | undefined,
  limit: number | null,
): Promise<CreationAllowance> {
  // An empty email criterion is ignored by find, which would count every tenant.
  if (!email) {
    throw new InvalidOperationError('Your account has no email address, so tenants created by it cannot be counted.');
  }
  const used = (await repository.find({ adminEmailEquals: email })).length;
  return { limit, used, remaining: limit === null ? null : Math.max(limit - used, 0) };
}

export async function validateCreationLimit(
  logger: Logger,
  repository: TenantRepository,
  email: string,
  limit: number,
): Promise<void> {
  logger.debug(`Validate - has the user reached the tenant creation limit?`, LOG_CONTEXT);
  const { used, remaining } = await getCreationAllowance(repository, email, limit);

  if (remaining === 0) {
    throw new TenantCreationLimitError(
      `You can create up to ${tenants(limit)} and you already administer ${used}. ` +
        'To create another, ask the ADSP team to raise the limit or remove one of your tenants.',
    );
  }
}
