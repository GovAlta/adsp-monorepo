import { getServiceUrls, HttpRequestError, ServiceNotInDirectoryError } from '@abgov/adsp-cli';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import { getMetrics } from '../metrics';
import { jsonText } from './envelope';
import { withLiveToolPermit } from './liveToolLimit';
import { DirectoryLocation, locateDirectory } from './serviceDirectory';
import { classifyUpstreamError } from './upstreamErrors';
import { LIVE_TOOL_ANNOTATIONS, LiveToolDefinition } from './types';

const TOOL_NAME = 'resolve_service_url';
const PLATFORM_URN = /^urn:ads:platform:[a-z0-9-]+(:[a-z0-9-]+)?$/;
const ADSP_URN = /^urn:ads:([^:]+):/;

const Args = z.object({ urn: z.string().optional() });

function toolError(message: string): CallToolResult {
  // clean-code-ignore: 2.18 — isError is the standard MCP CallToolResult field for a handled failure, not a hidden side effect.
  return { isError: true, content: [{ type: 'text', text: message }] };
}

function invalidUrn(urn: string): string | undefined {
  if (PLATFORM_URN.test(urn)) {
    return undefined;
  }
  const namespace = ADSP_URN.exec(urn)?.[1];
  if (namespace && namespace !== 'platform') {
    return `${urn} is in the tenant namespace "${namespace}". Only platform URNs (urn:ads:platform:...) are supported.`;
  }
  return `"${urn}" is not a platform service URN. Use urn:ads:platform:<service> or urn:ads:platform:<service>:<api>, e.g. urn:ads:platform:file-service:v1.`;
}

function describeError(err: unknown, urn: string | undefined, directory: DirectoryLocation): string {
  const where = `directory at ${directory.url} (from ${directory.source})`;
  if (err instanceof ServiceNotInDirectoryError) {
    return (
      `${urn} is not in the ${where}. Tell the user that, and that list_service_apis gives the URNs of the ` +
      'services that publish a REST API; offer to call it, or resolve_service_url without a urn to list every entry.'
    );
  }
  if (err instanceof HttpRequestError) {
    return err.status >= 500
      ? `The ${where} returned an error (${err.status}). It may be experiencing an outage — try again shortly.`
      : `The ${where} refused the request (${err.status}).`;
  }
  if (err instanceof TypeError) {
    return `Could not reach the ${where} (${err.message}). Check the environment and your network connection.`;
  }
  return err instanceof Error ? err.message : String(err);
}

export function createResolveServiceUrlTools(): LiveToolDefinition[] {
  return [
    {
      kind: 'live',
      name: TOOL_NAME,
      annotations: LIVE_TOOL_ANNOTATIONS,
      description:
        "Resolve an ADSP platform service or API URN to its URL in the user's ADSP environment, read live from the " +
        'directory service, e.g. urn:ads:platform:file-service or urn:ads:platform:tenant-service:v2. Without a urn, ' +
        'lists every platform directory entry. Also returns which directory was used and why. Needs no sign-in.',
      inputSchema: {
        type: 'object',
        properties: {
          urn: {
            type: 'string',
            description: 'Optional platform URN, urn:ads:platform:<service>[:<api>]. Leave out to list every entry.',
          },
        },
      },
      handler: (args, context) => {
        const urn = Args.parse(args).urn?.trim().toLowerCase();
        const invalid = urn === undefined ? undefined : invalidUrn(urn);
        if (invalid) {
          return toolError(invalid);
        }

        const directory = locateDirectory(context?.caller);
        return withLiveToolPermit(async () => {
          try {
            const urls = await getServiceUrls(directory.url);
            if (urn === undefined) {
              const results = Object.keys(urls)
                .sort()
                .map((entry) => ({ urn: entry, url: urls[entry] }));
              return jsonText({ results, directory });
            }
            if (!urls[urn]) {
              throw new ServiceNotInDirectoryError(urn);
            }
            return jsonText({ urn, url: urls[urn], directory });
          } catch (err) {
            getMetrics().recordUpstreamError(TOOL_NAME, classifyUpstreamError(err));
            return toolError(describeError(err, urn, directory));
          }
        }, context?.signal);
      },
    },
  ];
}
