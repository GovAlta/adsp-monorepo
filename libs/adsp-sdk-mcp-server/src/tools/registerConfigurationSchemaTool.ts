import {
  getAccessToken,
  getDirectoryServiceUrl,
  getServiceConfigurationSchemas,
  HttpRequestError,
  ServiceNotInDirectoryError,
} from '@abgov/adsp-cli';
import { getMetrics } from '../metrics';
import { LIVE_TOOL_ANNOTATIONS, LiveToolDefinition, McpTransportKind } from './types';
import { withLiveToolPermit } from './liveToolLimit';
import { callWithTenantToken, TENANT_ARGUMENT } from './tenantToken';
import { classifyUpstreamError, LIVE_TOOL_SIGN_IN } from './upstreamErrors';

const TOOL_NAME = 'get_service_configuration_schema';

function describeError(err: unknown): string {
  if (err instanceof ServiceNotInDirectoryError) {
    return err.message;
  }

  if (err instanceof HttpRequestError) {
    if (err.status === 401) {
      return 'Access token was rejected (401). Run `npx @abgov/adsp-cli login` again to refresh it.';
    }
    if (err.status === 403) {
      return (
        'Access denied (403) reading configuration-service schemas. This is more likely the wrong tenant realm ' +
        'or environment than a missing role — check ADSP_TENANT_REALM and ADSP_ENV.'
      );
    }
    if (err.status >= 500) {
      return `The ADSP platform returned an error (${err.status}). It may be experiencing an outage — try again shortly.`;
    }
    return `Request failed with status ${err.status}.`;
  }

  if (err instanceof TypeError) {
    return `Could not reach the ADSP platform (${err.message}). Check ADSP_ENV/ADSP_DIRECTORY_SERVICE_URL and your network connection.`;
  }

  return err instanceof Error ? err.message : String(err);
}

export function createConfigurationSchemaTools(transport: McpTransportKind = 'stdio'): LiveToolDefinition[] {
  return [
    {
      kind: 'live',
      name: 'get_service_configuration_schema',
      annotations: LIVE_TOOL_ANNOTATIONS,
      description:
        'Returns the configuration schema(s) for ADSP platform services, read live from configuration-service. ' +
        'Use this to determine the correct shape for `serviceConfigurations` entries in `initializeService` when ' +
        'registering with a service that does not have a named field in `ServiceRegistration` (e.g. form-service, ' +
        "task-service). Pass a `serviceId` URN to get one service's schema; omit to list all registered schemas. " +
        LIVE_TOOL_SIGN_IN[transport],
      inputSchema: {
        type: 'object',
        properties: {
          serviceId: {
            type: 'string',
            description: 'Optional ADSP service URN to filter to (e.g. "urn:ads:platform:form-service").',
          },
          ...(transport === 'http' && { tenant: TENANT_ARGUMENT }),
        },
        ...(transport === 'http' && { required: ['tenant'] }),
      },
      handler: (args: { serviceId?: string; tenant?: unknown }, context) => {
        const caller = context?.caller;
        if (caller) {
          return withLiveToolPermit(
            () =>
              callWithTenantToken(TOOL_NAME, caller, args.tenant, async (token) => {
                const schemas = await getServiceConfigurationSchemas(token, caller.directoryServiceUrl, args.serviceId);
                return { content: [{ type: 'text', text: JSON.stringify(schemas, null, 2) }] };
              }),
            context?.signal,
          );
        }
        return withLiveToolPermit(async () => {
          const tokenResult = await getAccessToken();

          if (tokenResult.status === 'not-authenticated') {
            getMetrics().recordUpstreamError('get_service_configuration_schema', 'not_authenticated');
            return {
              isError: true,
              content: [
                { type: 'text', text: 'Not authenticated. Run `npx @abgov/adsp-cli login` in a terminal, then retry.' },
              ],
            };
          }

          try {
            const schemas = await getServiceConfigurationSchemas(
              tokenResult.token,
              getDirectoryServiceUrl(),
              args.serviceId,
            );
            return {
              content: [{ type: 'text', text: JSON.stringify(schemas, null, 2) }],
            };
          } catch (err) {
            getMetrics().recordUpstreamError('get_service_configuration_schema', classifyUpstreamError(err));
            return { isError: true, content: [{ type: 'text', text: describeError(err) }] };
          }
        }, context?.signal);
      },
    },
  ];
}
