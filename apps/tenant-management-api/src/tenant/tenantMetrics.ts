import { AdspId, TokenProvider, toTenantMetricLabel } from '@abgov/adsp-service-sdk';
import axios from 'axios';
import { TenantMetricsProvisioner } from './types';

interface TenantMetricsProvisionerProps {
  // The tenant metrics gateway, e.g. https://tenant-metrics-gateway-adsp-dev.apps.aro-01.int.gov.ab.ca.
  gatewayUrl: string;
  tokenProvider: TokenProvider;
}

/**
 * Sets up a new tenant's team and folder in tenant Grafana through the tenant metrics gateway, which accepts the call
 * from tenant service's service account only. The gateway's reconcile backfills and retries tenants this misses.
 */
export function createTenantMetricsProvisioner({
  gatewayUrl,
  tokenProvider,
}: TenantMetricsProvisionerProps): TenantMetricsProvisioner {
  const baseUrl = gatewayUrl.replace(/\/$/, '');
  // The bare tenant ID, as on the metrics and in the gateway.
  const bareId = (tenantId: AdspId) => encodeURIComponent(toTenantMetricLabel(tenantId));

  return {
    async provision({ id, name }) {
      const token = await tokenProvider.getAccessToken();
      await axios.put(
        `${baseUrl}/gateway/tenants/${bareId(id)}`,
        { name },
        { headers: { Authorization: `Bearer ${token}` }, timeout: 10000 },
      );
    },
    dashboardUrl: (tenantId) => `${baseUrl}/gateway/open?tenant=${bareId(tenantId)}`,
  };
}
