import { adspId, AdspId, ServiceDirectory, TenantService } from '@abgov/adsp-service-sdk';
import { Logger } from 'winston';

export interface FormAdminUrlProps {
  logger: Logger;
  directory: ServiceDirectory;
  tenantService: TenantService;
}

/**
 * Link to a page of the form admin app, for emails to reviewers.
 *
 * The admin app route is tenant scoped and resolves its tenant segment by realm id as well as by
 * name (see form-admin-app user.slice.ts), so the realm is used: it is a uuid and needs no
 * escaping, unlike a name with spaces in it.
 *
 * Returns undefined when the app is not in the directory or the tenant cannot be read, which
 * leaves the notification without a link rather than failing to send it.
 */
export async function getFormAdminUrl(
  { logger, directory, tenantService }: FormAdminUrlProps,
  tenantId: AdspId,
  path: string,
): Promise<string> {
  try {
    const adminAppUrl = await directory.getServiceUrl(adspId`urn:ads:platform:form-admin-app`);
    if (!adminAppUrl) {
      return undefined;
    }

    const tenant = await tenantService.getTenant(tenantId);
    if (!tenant?.realm) {
      return undefined;
    }

    return new URL(`/${tenant.realm}${path}`, adminAppUrl).href;
  } catch (err) {
    logger.warn(`Unable to resolve form admin app link ${path}; notifying without it. ${err}`);
    return undefined;
  }
}
