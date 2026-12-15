import { createUnifiedWorkspaceClient, UNIFIED_WORKSPACE_CLIENT_ID } from './unified-workspace';

describe('createUnifiedWorkspaceClient', () => {
  const client = createUnifiedWorkspaceClient('https://workspace.example.ca/some/path')[UNIFIED_WORKSPACE_CLIENT_ID];

  it('signs in back to the multi-tenant callback on the app origin', () => {
    expect(client.redirectUris).toEqual([
      'https://workspace.example.ca/token-handler/v1/multi-tenant/clients/unified-workspace/callback',
    ]);
  });

  it('returns every sign in to the callback page and brokers tenants to the core session', () => {
    expect(client).toMatchObject({
      id: 'unified-workspace',
      successRedirectUrl: '/sign-in-complete.html',
      failureRedirectUrl: '/sign-in-complete.html',
      idpHint: 'core',
    });
  });

  it('has the workspace service and the tenant services as targets', () => {
    expect(Object.keys(client.targets).sort()).toEqual([
      'audit-service',
      'configuration-service',
      'event-service',
      'feedback-service',
      'file-service',
      'form-service',
      'notification-service',
      'status-service',
      'unified-workspace-service',
      'value-service',
    ]);
    expect(client.targets['form-service']).toEqual({
      id: 'form-service',
      upstream: 'urn:ads:platform:form-service',
    });
  });
});
