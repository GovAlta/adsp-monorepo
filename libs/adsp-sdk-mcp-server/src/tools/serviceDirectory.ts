import { getDirectoryServiceUrl, getServiceUrls, getStatus, ServiceNotInDirectoryError } from '@abgov/adsp-cli';
import type { CallerSignIn, ToolCallContext } from './types';

export interface DirectoryLocation {
  url: string;
  /** Where the URL came from, so a silent fallback to prod is visible. */
  source: string;
}

const ENV_SOURCES = {
  env: (env: string) => `ADSP_ENV=${env}`,
  config: (env: string) => `the environment from \`adsp login --env\` (${env})`,
  default: () => 'the prod default (no ADSP_ENV or `adsp login --env`)',
};

/** Hosted: the instance's configured directory. stdio: the adsp-cli environment. */
export function locateDirectory(caller?: CallerSignIn): DirectoryLocation {
  if (caller) {
    return { url: caller.directoryServiceUrl, source: "the server's ADSP_DIRECTORY_SERVICE_URL" };
  }
  if (process.env.ADSP_DIRECTORY_SERVICE_URL) {
    return { url: getDirectoryServiceUrl(), source: 'ADSP_DIRECTORY_SERVICE_URL' };
  }
  const { env, envSource } = getStatus();
  return { url: getDirectoryServiceUrl(), source: ENV_SOURCES[envSource](env) };
}

export type ServiceUrlResolver = (urn: string, context?: ToolCallContext) => Promise<string>;

/** Throws ServiceNotInDirectoryError when the platform directory has no entry for `urn`. */
export const resolveServiceUrl: ServiceUrlResolver = async (urn, context) => {
  const urls = await getServiceUrls(context?.caller ? context.caller.directoryServiceUrl : getDirectoryServiceUrl());
  const url = urls[urn];
  if (!url) {
    throw new ServiceNotInDirectoryError(urn);
  }
  return url;
};
