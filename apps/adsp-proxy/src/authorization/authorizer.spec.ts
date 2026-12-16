import type { User } from '@abgov/adsp-service-sdk';
import type { ApplicationRegistration, PermissionCatalogue } from '@core-services/permission-catalogue';
import { formCatalogue } from '@core-services/permission-catalogue/testing';
import type { IncomingMessage } from 'http';
import { Authorize, createAuthorizer } from './authorizer';
import type { AuthorizationSnapshot } from './loader';
import { createLookups } from './lookups';
import type { TokenVerifier, Verification } from './verifier';

const ROOT_URL = new URL('https://access.adsp-dev.gov.ab.ca');
const T1 = 'urn:ads:platform:tenant-service:v2:/tenants/t1';
const T2 = 'urn:ads:platform:tenant-service:v2:/tenants/t2';

const base64url = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
const tokenOf = (payload: Record<string, unknown>) =>
  `${base64url({ alg: 'RS256', typ: 'JWT' })}.${base64url(payload)}.signature`;
const requestWith = (payload: Record<string, unknown>) =>
  ({ headers: { authorization: `Bearer ${tokenOf(payload)}` } }) as IncomingMessage;
const tenantToken = (overrides: Record<string, unknown> = {}) =>
  requestWith({
    iss: 'https://access.adsp-dev.gov.ab.ca/auth/realms/Demo-Realm',
    azp: 'forms-app',
    resource_access: { 'forms-app': { roles: ['clerk'] } },
    ...overrides,
  });

const registration = (overrides: Partial<ApplicationRegistration> = {}): ApplicationRegistration => ({
  registeringTenantId: T1,
  tenantScope: { type: 'selected', tenantIds: [T1] },
  clientId: 'forms-app',
  enabled: true,
  roles: { clerk: ['form.read'], viewer: ['formDefinition.read'] },
  ...overrides,
});
const coreRegistration = (overrides: Partial<ApplicationRegistration> = {}) =>
  registration({ registeringTenantId: 'core', tenantScope: { type: 'all' }, ...overrides });

function snapshotOf(registrations: ApplicationRegistration[], catalogue: PermissionCatalogue = formCatalogue()) {
  return {
    registryRevision: 1,
    catalogueRevision: 1,
    registrations,
    tenantIdsByRealm: new Map([['Demo-Realm', T1]]),
    catalogue,
    ...createLookups(registrations, catalogue),
  } as AuthorizationSnapshot;
}

describe('createAuthorizer', () => {
  let current: jest.Mock<AuthorizationSnapshot | undefined, []>;
  let verify: jest.Mock<Promise<Verification>, [IncomingMessage]>;
  let authorize: Authorize;

  const build = (verifyTimeoutMs = 5000) =>
    createAuthorizer({
      keycloakRootUrl: ROOT_URL,
      current,
      verifier: { verify } as TokenVerifier,
      verifyTimeoutMs,
    });

  beforeEach(() => {
    current = jest.fn(() => snapshotOf([registration()]));
    verify = jest.fn<Promise<Verification>, [IncomingMessage]>(async () => ({
      ok: true,
      user: { id: 'user-1' } as User,
    }));
    authorize = build();
  });

  it('forwards a caller that is not a tenant caller before it reads the snapshot', async () => {
    current.mockReturnValue(undefined);

    const decision = await authorize(
      requestWith({ iss: 'https://access.adsp-dev.gov.ab.ca/auth/realms/core', azp: 'urn:ads:platform:x' }),
      'GET',
      '/form/v1/forms',
    );

    expect(decision).toMatchObject({ action: 'forward', marker: false, reason: 'core-realm' });
    expect(current).not.toHaveBeenCalled();
  });

  it('rejects with 503 when the snapshot is missing or stale', async () => {
    current.mockReturnValue(undefined);

    expect(await authorize(tenantToken(), 'GET', '/form/v1/forms')).toMatchObject({
      action: 'reject',
      status: 503,
      reason: 'configuration-unavailable',
    });
  });

  it('forwards an unknown realm', async () => {
    const decision = await authorize(
      tenantToken({ iss: 'https://access.adsp-dev.gov.ab.ca/auth/realms/other' }),
      'GET',
      '/form/v1/forms',
    );

    expect(decision).toMatchObject({ action: 'forward', marker: false, reason: 'unknown-realm' });
  });

  it('forwards a realm that differs only in case', async () => {
    const decision = await authorize(
      tenantToken({ iss: 'https://access.adsp-dev.gov.ab.ca/auth/realms/demo-realm' }),
      'GET',
      '/form/v1/forms',
    );

    expect(decision).toMatchObject({ action: 'forward', marker: false, reason: 'unknown-realm' });
    expect(verify).not.toHaveBeenCalled();
  });

  it('forwards an unregistered client', async () => {
    const decision = await authorize(tenantToken({ azp: 'other-app' }), 'GET', '/form/v1/forms');

    expect(decision).toMatchObject({ action: 'forward', marker: false, reason: 'unregistered' });
    expect(verify).not.toHaveBeenCalled();
  });

  it('rejects 2 registrations for one tenant and client as ambiguous', async () => {
    current.mockReturnValue(snapshotOf([registration(), registration()]));

    expect(await authorize(tenantToken(), 'GET', '/form/v1/forms')).toMatchObject({
      action: 'reject',
      status: 403,
      reason: 'ambiguous-registration',
    });
  });

  it('rejects a tenant registration with a core registration in scope as ambiguous', async () => {
    current.mockReturnValue(snapshotOf([registration(), coreRegistration()]));

    expect(await authorize(tenantToken(), 'GET', '/form/v1/forms')).toMatchObject({
      action: 'reject',
      status: 403,
      reason: 'ambiguous-registration',
    });
  });

  it('uses the tenant registration when the core registration is outside the scope', async () => {
    current.mockReturnValue(
      snapshotOf([registration(), coreRegistration({ tenantScope: { type: 'selected', tenantIds: [T2] } })]),
    );

    expect(await authorize(tenantToken(), 'GET', '/form/v1/forms')).toMatchObject({
      action: 'forward',
      marker: true,
    });
  });

  it('rejects a core registration outside its scope', async () => {
    current.mockReturnValue(snapshotOf([coreRegistration({ tenantScope: { type: 'selected', tenantIds: [T2] } })]));

    expect(await authorize(tenantToken(), 'GET', '/form/v1/forms')).toMatchObject({
      action: 'reject',
      status: 403,
      reason: 'outside-scope',
    });
    expect(verify).not.toHaveBeenCalled();
  });

  it('applies a core registration that has the tenant in its scope', async () => {
    current.mockReturnValue(snapshotOf([coreRegistration()]));

    expect(await authorize(tenantToken(), 'GET', '/form/v1/forms')).toMatchObject({
      action: 'forward',
      marker: true,
    });
    expect(verify).toHaveBeenCalled();
  });

  it('forwards a core registration that is off, with no marker', async () => {
    current.mockReturnValue(snapshotOf([coreRegistration({ enabled: false })]));

    expect(await authorize(tenantToken(), 'GET', '/form/v1/forms')).toMatchObject({
      action: 'forward',
      marker: false,
      reason: 'registration-off',
    });
  });

  it('rejects with 401 when verification fails', async () => {
    verify.mockResolvedValue({ ok: false, reason: 'jwt expired' });

    expect(await authorize(tenantToken(), 'GET', '/form/v1/forms')).toMatchObject({
      action: 'reject',
      status: 401,
      reason: 'verification-failed: jwt expired',
    });
  });

  it('rejects with 503 when verification errors or passes its deadline', async () => {
    verify.mockRejectedValueOnce(new Error('lookup failed'));
    expect(await authorize(tenantToken(), 'GET', '/form/v1/forms')).toMatchObject({
      action: 'reject',
      status: 503,
      reason: 'verification-error',
    });

    verify.mockImplementationOnce(() => new Promise(() => undefined));
    expect(await build(20)(tenantToken(), 'GET', '/form/v1/forms')).toMatchObject({
      action: 'reject',
      status: 503,
      reason: 'verification-error',
    });
  });

  it('forwards a turned-off registration with no marker', async () => {
    current.mockReturnValue(snapshotOf([registration({ enabled: false })]));

    expect(await authorize(tenantToken(), 'GET', '/form/v1/forms')).toMatchObject({
      action: 'forward',
      marker: false,
      reason: 'registration-off',
    });
  });

  it('rejects an endpoint not in the catalogue', async () => {
    expect(await authorize(tenantToken(), 'GET', '/form/v1/unknown')).toMatchObject({
      action: 'reject',
      status: 403,
      reason: 'endpoint-not-in-catalogue',
    });
  });

  it('rejects an ambiguous endpoint', async () => {
    const catalogue = formCatalogue();
    catalogue.permissions
      .find(({ id }) => id === 'formDefinition.read')
      .endpoints.push({ method: 'GET', path: '/form/v1/forms/:id' });
    current.mockReturnValue(snapshotOf([registration()], catalogue));

    expect(await authorize(tenantToken(), 'GET', '/form/v1/forms/1')).toMatchObject({
      action: 'reject',
      status: 403,
      reason: 'endpoint-ambiguous',
    });
  });

  it('forwards with the marker when a role grants the permission', async () => {
    expect(await authorize(tenantToken(), 'GET', '/form/v1/forms')).toEqual({
      action: 'forward',
      marker: true,
      reason: 'granted',
      tenantId: T1,
      clientId: 'forms-app',
      permissionId: 'form.read',
    });
  });

  it('combines the permissions of all roles', async () => {
    const decision = await authorize(
      tenantToken({ resource_access: { 'forms-app': { roles: ['viewer', 'clerk'] } } }),
      'GET',
      '/form/v1/definitions',
    );

    expect(decision).toMatchObject({ action: 'forward', marker: true, permissionId: 'formDefinition.read' });
  });

  it('rejects a permission that no role grants', async () => {
    expect(await authorize(tenantToken(), 'POST', '/form/v1/forms')).toMatchObject({
      action: 'reject',
      status: 403,
      reason: 'permission-not-granted',
      permissionId: 'form.create',
    });
  });

  it('ignores token roles that are not roles of the registration', async () => {
    const decision = await authorize(
      tenantToken({ resource_access: { 'forms-app': { roles: ['constructor', '__proto__', 'toString'] } } }),
      'GET',
      '/form/v1/forms',
    );

    expect(decision).toMatchObject({ action: 'reject', status: 403, reason: 'permission-not-granted' });
  });

  it('verifies before it reads the roles', async () => {
    verify.mockResolvedValue({ ok: false, reason: 'invalid signature' });

    expect(await authorize(tenantToken(), 'GET', '/form/v1/forms')).toMatchObject({ action: 'reject', status: 401 });
    expect(verify).toHaveBeenCalledTimes(1);
  });
});
