import { createBuilderPreviewClient } from './builder';
import { createUnifiedWorkspaceClient } from './unified-workspace';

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
