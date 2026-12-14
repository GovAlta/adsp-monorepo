import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import type { RegistrationView } from '@core-services/permission-catalogue';
import { RegistrationsTable, scopeText } from './RegistrationsTable';

const acme = { id: 'urn:ads:platform:tenant-service:v2:/tenants/a1', name: 'Acme' };
const beta = { id: 'urn:ads:platform:tenant-service:v2:/tenants/b2', name: 'Beta Ministry' };
const gone = 'urn:ads:platform:tenant-service:v2:/tenants/c3';

const view = (overrides: Partial<RegistrationView> = {}): RegistrationView => ({
  registeringTenantId: 'core',
  tenantScope: { type: 'selected', tenantIds: [acme.id, gone] },
  clientId: 'urn:ads:platform:form-app',
  enabled: false,
  roles: {},
  clientRoles: [],
  issues: { clientMissing: false, unknownRoles: [], unknownPermissions: [] },
  ...overrides,
});
const headers = () => Array.from(document.querySelectorAll('th')).map((th) => th.textContent);
const catalogue = { groups: [], permissions: [] };

describe('scopeText', () => {
  it.each([
    [{ type: 'all' as const }, 'All tenants'],
    [{ type: 'selected' as const, tenantIds: [acme.id] }, '1 tenant'],
    [{ type: 'selected' as const, tenantIds: [acme.id, beta.id] }, '2 tenants'],
    [{ type: 'selected' as const, tenantIds: [] }, 'No tenants'],
  ])('words %j as %s', (scope, expected) => {
    expect(scopeText(scope)).toBe(expected);
  });
});

describe('RegistrationsTable', () => {
  it('shows a Scope column, and the tenants in the details row, for core registrations', () => {
    render(
      <RegistrationsTable
        registrations={[view()]}
        catalogue={catalogue}
        tenants={[acme, beta]}
        onEdit={jest.fn()}
        onDelete={jest.fn()}
      />,
    );

    expect(headers()).toContain('Scope');
    expect(screen.getByTestId('registration-scope-urn:ads:platform:form-app').textContent).toBe('2 tenants');

    fireEvent(
      document.querySelector('[testid="registration-details-urn:ads:platform:form-app"]'),
      new CustomEvent('_click'),
    );
    expect(screen.getByTestId('registration-details-scope-urn:ads:platform:form-app').textContent).toBe(
      `Applies in: Acme, ${gone}`,
    );
  });

  it('shows no Scope column for tenant registrations', () => {
    render(
      <RegistrationsTable registrations={[view()]} catalogue={catalogue} onEdit={jest.fn()} onDelete={jest.fn()} />,
    );
    expect(headers()).not.toContain('Scope');
  });
});
