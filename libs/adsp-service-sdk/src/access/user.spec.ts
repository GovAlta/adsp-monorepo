import { formatUserForLog } from './user';

describe('formatUserForLog', () => {
  it('can omit the name of a person', () => {
    expect(formatUserForLog({ id: 'user-1', name: 'Jane Doe' })).toBe('user (ID: user-1)');
  });

  it('can keep the name of a service account', () => {
    expect(formatUserForLog({ id: 'sa-1', name: 'service-account-urn:ads:platform:pdf-service' })).toBe(
      'service-account-urn:ads:platform:pdf-service (ID: sa-1)',
    );
  });

  it('can handle a user without a name', () => {
    expect(formatUserForLog({ id: 'user-1', name: undefined })).toBe('user (ID: user-1)');
  });

  it('can return null for no user', () => {
    expect(formatUserForLog(null)).toBeNull();
  });
});
