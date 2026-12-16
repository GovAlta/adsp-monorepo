import { render, screen } from '@testing-library/react';
import { MissingRoleState } from './MissingRoleState';

describe('MissingRoleState', () => {
  it('names the page and the missing role', () => {
    render(<MissingRoleState page="Audit Log" roleName="audit-reader" />);

    expect(screen.getByText("You don't have access to Audit Log")).toBeTruthy();
    expect(screen.getByText(/needs the audit-reader role in a tenant/)).toBeTruthy();
  });

  it('asks for a role in a tenant when no particular role is named', () => {
    render(<MissingRoleState page="Subscriptions" />);

    expect(screen.getByText(/Subscriptions needs a role in a tenant/)).toBeTruthy();
  });
});
