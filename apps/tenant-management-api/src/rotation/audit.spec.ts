import { AdspId, User, auditDefinitions } from '@abgov/adsp-service-sdk';
import { RotationAuditActions, toRotationAuditDetails } from './audit';
import { TenantAuditActions } from '../tenant/audit';

describe('rotation audit', () => {
  const tenantId = AdspId.parse('urn:ads:platform:tenant-service:v2:/tenants/test');
  const user = { id: 'user-1', name: 'Tester', email: 'tester@test.co', roles: ['client-secret-admin'] } as User;

  describe('RotationAuditActions', () => {
    it('can define the rotation action catalog', () => {
      const catalog = auditDefinitions(RotationAuditActions);

      expect(Object.keys(catalog).sort()).toEqual(
        [
          'client-secret-rotation.client-disabled',
          'client-secret-rotation.client-enabled',
          'client-secret-rotation.contacts-updated',
          'client-secret-rotation.notification-sent',
          'client-secret-rotation.previous-secret-invalidated',
          'client-secret-rotation.realm-disabled',
          'client-secret-rotation.realm-enabled',
          'client-secret-rotation.schedule-updated',
          'client-secret-rotation.secret-rotated',
        ].sort(),
      );
      Object.values(catalog).forEach((definition) =>
        expect(definition).toEqual(
          expect.objectContaining({ category: 'administrative', retentionClass: 'compliance' }),
        ),
      );
    });

    it('does not collide with the tenant actions registered in the same catalog', () => {
      const names = [...TenantAuditActions, ...RotationAuditActions].map(({ name }) => name);

      expect(new Set(names).size).toBe(names.length);
    });
  });

  describe('toRotationAuditDetails', () => {
    it('can map a realm event', () => {
      const details = toRotationAuditDetails(user, { tenantId, realm: 'test-realm' });

      expect(details).toEqual(
        expect.objectContaining({
          resource: { type: 'client-secret-rotation-realm', id: 'test-realm', name: 'test-realm' },
          correlationId: 'test-realm',
          metadata: { realm: 'test-realm' },
        }),
      );
    });

    it('can map a client event', () => {
      const details = toRotationAuditDetails(
        user,
        { tenantId, realm: 'test-realm', clientId: 'urn:ads:test:app' },
        { metadata: { contacts: 2 } },
      );

      expect(details).toEqual(
        expect.objectContaining({
          resource: {
            type: 'client-secret-rotation-client',
            id: 'test-realm/urn:ads:test:app',
            name: 'urn:ads:test:app',
          },
          metadata: { contacts: 2, realm: 'test-realm', clientId: 'urn:ads:test:app' },
        }),
      );
    });
  });
});
