import type { AuditService } from '@abgov/adsp-service-sdk';
import { createRecordTenantAccess, TenantDataViewed } from './audit';
import { testUser } from './testing';

const tenantId = 'urn:ads:platform:tenant-service:v2:/tenants/t1';

function recorder() {
  const record = jest.fn().mockResolvedValue({ status: 'recorded' });
  return { record, recordAccess: createRecordTenantAccess({ record } as unknown as AuditService) };
}

describe('createRecordTenantAccess', () => {
  it('records a successful read in the viewed tenant, with the reader as actor', () => {
    const { record, recordAccess } = recorder();

    recordAccess(testUser({ platformRole: 'operator' }), {
      tenantId,
      page: 'audit-log',
      status: 'success',
      recordCount: 0,
    });

    expect(record).toHaveBeenCalledWith(TenantDataViewed, {
      tenantId: expect.anything(),
      status: 'success',
      actor: { id: 'user-1', type: 'user', name: 'Pat', email: 'pat@gov.ab.ca' },
      metadata: { page: 'audit-log', recordCount: 0 },
    });
    expect(record.mock.calls[0][1].tenantId.toString()).toBe(tenantId);
  });

  it('records a denied attempt without a record count', () => {
    const { record, recordAccess } = recorder();

    recordAccess(testUser(), { tenantId, page: 'feedback', status: 'failure' });

    expect(record).toHaveBeenCalledWith(
      TenantDataViewed,
      expect.objectContaining({ status: 'failure', metadata: { page: 'feedback' } }),
    );
  });

  it('never throws, even for a tenant ID it cannot read', () => {
    const { record, recordAccess } = recorder();

    expect(() =>
      recordAccess(testUser(), { tenantId: 'not-a-urn', page: 'feedback', status: 'success' }),
    ).not.toThrow();
    expect(record).not.toHaveBeenCalled();
  });

  it('defines one data-access action for the catalog', () => {
    expect(TenantDataViewed).toMatchObject({
      name: 'tenant-data.viewed',
      version: 1,
      category: 'data-access',
      severity: 'info',
    });
  });
});
