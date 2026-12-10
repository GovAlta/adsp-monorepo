import { createBuilderPreviewClient } from './builder';
import { combineClients } from './token';
import { createUnifiedWorkspaceClient } from './unified-workspace';

type ClientConfigurations = Parameters<typeof combineClients>[1];

interface PlatformClientUrls {
  builderAppUrl?: string;
  unifiedWorkspaceAppUrl?: string;
}

// Clients defined in code are added to the core configuration for the platform apps that are configured.
export function createPlatformClients({ builderAppUrl, unifiedWorkspaceAppUrl }: PlatformClientUrls) {
  return {
    ...(builderAppUrl ? createBuilderPreviewClient(builderAppUrl) : {}),
    ...(unifiedWorkspaceAppUrl ? createUnifiedWorkspaceClient(unifiedWorkspaceAppUrl) : {}),
  };
}

// Every instance publishes its platform clients to the shared core configuration, so this instance's own take
// precedence: a copy published by another instance, such as a local run, can't change how this one signs in.
export const overlayPlatformClients = (
  stored: ClientConfigurations,
  platform: ClientConfigurations,
): ClientConfigurations => ({ ...stored, ...platform });
