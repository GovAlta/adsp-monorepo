import { createPlatformClients, overlayPlatformClients } from './platform-clients';

describe('createPlatformClients', () => {
  it('has no clients when no app URL is set', () => {
    expect(createPlatformClients({})).toEqual({});
  });

  it('adds each client whose app URL is set', () => {
    expect(Object.keys(createPlatformClients({ unifiedWorkspaceAppUrl: 'https://w.example.ca' }))).toEqual([
      'unified-workspace',
    ]);
    expect(
      Object.keys(
        createPlatformClients({
          builderAppUrl: 'https://b.example.ca',
          unifiedWorkspaceAppUrl: 'https://w.example.ca',
        }),
      ).sort(),
    ).toEqual(['builder-preview', 'unified-workspace']);
  });
});

describe('overlayPlatformClients', () => {
  const local = createPlatformClients({ unifiedWorkspaceAppUrl: 'http://localhost:4200' });
  const stored = createPlatformClients({
    builderAppUrl: 'https://b.example.ca',
    unifiedWorkspaceAppUrl: 'https://w.example.ca',
  });

  it("uses this instance's platform clients over stored ones published by another instance", () => {
    const clients = overlayPlatformClients(stored, local);

    expect(clients['unified-workspace']).toBe(local['unified-workspace']);
    expect(clients['unified-workspace'].redirectUris).toEqual([
      'http://localhost:4200/token-handler/v1/multi-tenant/clients/unified-workspace/callback',
    ]);
  });

  it('keeps stored clients this instance does not define, and works without stored ones', () => {
    expect(overlayPlatformClients(stored, local)['builder-preview']).toBe(stored['builder-preview']);
    expect(overlayPlatformClients(undefined, local)).toEqual(local);
  });
});
