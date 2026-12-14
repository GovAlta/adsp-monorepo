import React from 'react';
import { fireEvent, render } from '@testing-library/react';
import type { TenantScope } from '@core-services/permission-catalogue';
import { TenantScopeControl } from './TenantScopeControl';

const goaElement = (testId: string) => document.querySelector(`[testid="${testId}"]`) as Element;
const choose = (testId: string, value: string) =>
  fireEvent(goaElement(testId), new CustomEvent('_change', { detail: { name: testId, value } }));
const click = (testId: string) => fireEvent(goaElement(testId), new CustomEvent('_click'));

const acme = { id: 'urn:ads:platform:tenant-service:v2:/tenants/a1', name: 'Acme' };
const beta = { id: 'urn:ads:platform:tenant-service:v2:/tenants/b2', name: 'Beta Ministry' };
const gone = 'urn:ads:platform:tenant-service:v2:/tenants/c3';

const renderControl = (value: TenantScope) => {
  const onChange = jest.fn();
  render(<TenantScopeControl value={value} tenants={[acme, beta]} onChange={onChange} />);
  return onChange;
};

describe('TenantScopeControl', () => {
  it('gives all tenants when the admin chooses All tenants', () => {
    const onChange = renderControl({ type: 'selected', tenantIds: [acme.id] });
    choose('registration-scope', 'all');
    expect(onChange).toHaveBeenCalledWith({ type: 'all' });
  });

  it('shows no tenant picker while the scope is all tenants', () => {
    renderControl({ type: 'all' });
    expect(goaElement('registration-scope-tenant')).toBeNull();
  });

  it('adds the chosen tenant once', () => {
    const onChange = renderControl({ type: 'selected', tenantIds: [acme.id] });
    choose('registration-scope-tenant', beta.id);
    click('registration-scope-add');
    expect(onChange).toHaveBeenCalledWith({ type: 'selected', tenantIds: [acme.id, beta.id] });
  });

  it('lists only the tenants that are not in the scope yet', () => {
    renderControl({ type: 'selected', tenantIds: [acme.id] });
    const options = Array.from(goaElement('registration-scope-tenant').querySelectorAll('goa-dropdown-item')).map(
      (item) => item.getAttribute('value'),
    );
    expect(options).toEqual([beta.id]);
  });

  it('removes a tenant when the admin deletes its chip', () => {
    const onChange = renderControl({ type: 'selected', tenantIds: [acme.id, beta.id] });
    click(`registration-scope-chip-${acme.id}`);
    expect(onChange).toHaveBeenCalledWith({ type: 'selected', tenantIds: [beta.id] });
  });

  it('shows the ID of a tenant that the tenant list no longer has, so the admin can remove it', () => {
    const onChange = renderControl({ type: 'selected', tenantIds: [gone] });
    expect(goaElement(`registration-scope-chip-${gone}`).getAttribute('content')).toBe(gone);
    click(`registration-scope-chip-${gone}`);
    expect(onChange).toHaveBeenCalledWith({ type: 'selected', tenantIds: [] });
  });

  it('gives the earlier selected tenants back when the admin chooses Selected tenants again', () => {
    const onChange = jest.fn();
    const { rerender } = render(
      <TenantScopeControl
        value={{ type: 'selected', tenantIds: [acme.id] }}
        tenants={[acme, beta]}
        onChange={onChange}
      />,
    );
    rerender(<TenantScopeControl value={{ type: 'all' }} tenants={[acme, beta]} onChange={onChange} />);
    choose('registration-scope', 'selected');
    expect(onChange).toHaveBeenLastCalledWith({ type: 'selected', tenantIds: [acme.id] });
  });

  it('names the tenant dropdown for screen readers', () => {
    renderControl({ type: 'selected', tenantIds: [] });
    expect(goaElement('registration-scope-tenant').getAttribute('arialabel')).toBe('Tenant to add');
  });
});
