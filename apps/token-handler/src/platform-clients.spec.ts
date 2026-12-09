import { createPlatformClients } from './platform-clients';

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
