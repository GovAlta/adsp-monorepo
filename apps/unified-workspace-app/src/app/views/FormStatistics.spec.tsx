import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useLinks } from '../links';
import {
  fetchTenantFormDefinitions,
  fetchWorkspaceFormDefinitions,
  useReaderTenants,
  type FormDefinitionBatch,
  type FormDefinitionRecord,
  type ReaderTenant,
} from '../tenantRecords';
import type { SessionResponse } from '../types';
import { useApi } from '../useApi';
import { FormStatistics } from './FormStatistics';

jest.mock('../links');
jest.mock('../useApi', () => ({ useApi: jest.fn() }));
jest.mock('../tenantRecords', () => ({
  ...jest.requireActual('../tenantRecords'),
  useReaderTenants: jest.fn(),
  fetchTenantFormDefinitions: jest.fn(),
  fetchWorkspaceFormDefinitions: jest.fn(),
}));

const FORM_ADMIN = 'urn:ads:platform:form-service:form-admin';
const FORM_APPLICANT = 'urn:ads:platform:form-service:form-applicant';
const TENANT_ADMIN = 'urn:ads:platform:tenant-service:tenant-admin';

const alpha = { id: 'urn:t1', name: 'Alpha', realm: 'alpha-realm', roles: [FORM_ADMIN, TENANT_ADMIN] };
const beta = { id: 'urn:t2', name: 'Beta', realm: 'beta-realm', roles: [FORM_ADMIN] };
const dormant = { id: 'urn:t3', name: 'Dormant', realm: 'dormant-realm', roles: null, status: 'inactive' };

const userSession: SessionResponse = { authenticated: true, tenants: [], platformRole: 'none' };
const operatorSession: SessionResponse = { ...userSession, platformRole: 'operator' };
const adminSession: SessionResponse = { ...userSession, platformRole: 'admin' };

const readerTenants = (overrides: Partial<ReturnType<typeof useReaderTenants>> = {}) => ({
  tenants: [alpha, beta],
  connected: [alpha, beta],
  loading: false,
  error: null,
  missingRole: false,
  ...overrides,
});

const idle = { data: undefined, loading: false, error: null, reload: jest.fn() };
const tenantListing = {
  ...idle,
  data: { tenants: [{ ...alpha, status: 'active' }, { ...beta, status: 'active' }, dormant] },
};

const definition = (overrides: Partial<FormDefinitionRecord> = {}): FormDefinitionRecord => ({
  id: 'intake',
  name: 'Intake',
  description: '',
  tenantName: 'Alpha',
  tenantRealm: 'alpha-realm',
  submissionCount: 12,
  lastUpdated: '2026-11-18T16:20:00.000Z',
  access: 'signed-in',
  applicantRoles: [],
  ...overrides,
});

const betaDefinition = (overrides: Partial<FormDefinitionRecord> = {}) =>
  definition({ id: 'permit', name: 'Permit', tenantName: 'Beta', tenantRealm: 'beta-realm', ...overrides });

const menuActions = (container: HTMLElement) =>
  Array.from(container.querySelectorAll('tbody goa-popover goa-button')).map((button) => button.textContent);

const chooseAction = (container: HTMLElement, label: string) =>
  fireEvent(
    Array.from(container.querySelectorAll('tbody goa-popover goa-button')).find(
      (button) => button.textContent === label,
    ) as Element,
    new CustomEvent('_click'),
  );

const cellsOf = (row: Element) => Array.from(row.querySelectorAll('td'));

const rowTexts = () =>
  Array.from(document.querySelectorAll('tbody tr')).map((row) => {
    const [name, , tenant, submissions] = cellsOf(row);
    return [name.textContent, tenant.textContent, submissions.textContent];
  });

const failureOf = (tenant: ReaderTenant): FormDefinitionBatch => ({
  definitions: [],
  failures: [{ tenantId: tenant.id, tenantName: tenant.name, status: 500 }],
});

const badges = (container: HTMLElement) =>
  Array.from(container.querySelectorAll('.form-statistics__badges goa-badge')).map((badge) =>
    badge.getAttribute('content'),
  );

function givenReads(byRealm: Record<string, FormDefinitionRecord[]>, failing: string[] = []) {
  const read = async (tenant: ReaderTenant): Promise<FormDefinitionBatch> =>
    failing.includes(tenant.realm)
      ? failureOf(tenant)
      : { definitions: byRealm[tenant.realm] ?? [], failures: [] };
  jest.mocked(fetchWorkspaceFormDefinitions).mockImplementation(read);
  jest.mocked(fetchTenantFormDefinitions).mockImplementation(([tenant]) => read(tenant));
}

const renderPage = async (
  byRealm: Record<string, FormDefinitionRecord[]> = { 'alpha-realm': [definition()] },
  { session = userSession, failing = [] as string[] } = {},
) => {
  givenReads(byRealm, failing);
  const view = render(<FormStatistics session={session} />);
  await waitFor(() => expect(view.container.querySelector('goa-skeleton')).toBeNull());
  await waitFor(() => expect(screen.queryByText(/Still loading form definitions/)).toBeNull());
  return view;
};

const search = (container: HTMLElement, value: string) =>
  act(() => {
    fireEvent(
      container.querySelector('goa-input') as Element,
      new CustomEvent('_change', { detail: { name: 'search', value } }),
    );
  });

describe('FormStatistics', () => {
  let open: jest.SpyInstance;

  beforeEach(() => {
    jest.clearAllMocks();
    global.fetch = jest.fn() as unknown as typeof fetch;
    open = jest.spyOn(window, 'open').mockImplementation(() => null);
    jest.mocked(useReaderTenants).mockReturnValue(readerTenants());
    jest.mocked(useApi).mockImplementation(((url: string | null) => (url ? tenantListing : idle)) as typeof useApi);
    jest.mocked(useLinks).mockReturnValue({
      environment: 'adsp-dev',
      tenantAdminUrl: 'https://tmw.example',
      subscriberAppUrl: null,
      formAdminUrl: 'https://form-admin.example',
      formAppUrl: 'https://form.example',
      groups: [],
    });
  });

  afterEach(() => open.mockRestore());

  describe('reading', () => {
    test('reads each tenant where the user holds the form-admin role, with their own token', async () => {
      await renderPage({ 'alpha-realm': [definition()], 'beta-realm': [betaDefinition()] });

      expect(useReaderTenants).toHaveBeenCalledWith('urn:ads:platform:form-service:form-admin', true);
      expect(fetchTenantFormDefinitions).toHaveBeenCalledWith([alpha]);
      expect(fetchTenantFormDefinitions).toHaveBeenCalledWith([beta]);
      expect(fetchWorkspaceFormDefinitions).not.toHaveBeenCalled();
      expect(global.fetch).not.toHaveBeenCalled();
    });

    test('reads a platform operator the same way, from their own tenants only', async () => {
      await renderPage(undefined, { session: operatorSession });

      expect(useReaderTenants).toHaveBeenCalledWith('urn:ads:platform:form-service:form-admin', true);
      expect(fetchTenantFormDefinitions).toHaveBeenCalled();
      expect(fetchWorkspaceFormDefinitions).not.toHaveBeenCalled();
    });

    test('reads every active tenant one by one through the workspace service for a platform admin', async () => {
      jest.mocked(useReaderTenants).mockReturnValue(readerTenants({ tenants: [], connected: [] }));

      await renderPage({ 'alpha-realm': [definition()], 'beta-realm': [betaDefinition()] }, { session: adminSession });

      expect(useReaderTenants).toHaveBeenCalledWith('urn:ads:platform:form-service:form-admin', false);
      expect(useApi).toHaveBeenCalledWith('/api/tenants?pageSize=1000');
      expect(jest.mocked(fetchWorkspaceFormDefinitions).mock.calls.map(([tenant]) => tenant.realm)).toEqual([
        'alpha-realm',
        'beta-realm',
      ]);
      expect(fetchTenantFormDefinitions).not.toHaveBeenCalled();
      expect(rowTexts()).toHaveLength(2);
    });

    test('shows why the tenants of a platform admin could not be listed', async () => {
      jest.mocked(useApi).mockReturnValue({ ...idle, error: 'The service is temporarily unavailable.' });

      render(<FormStatistics session={adminSession} />);

      expect(screen.getByText('The service is temporarily unavailable.')).toBeTruthy();
    });

    test('shows why a platform admin cannot be shown the definitions', async () => {
      jest.mocked(fetchWorkspaceFormDefinitions).mockRejectedValue(new Error('Platform admin role required.'));

      render(<FormStatistics session={adminSession} />);

      await waitFor(() => expect(screen.getByText('Platform admin role required.')).toBeTruthy());
    });

    test('explains the missing role when the user holds form-admin in no tenant', () => {
      jest.mocked(useReaderTenants).mockReturnValue(readerTenants({ tenants: [], connected: [], missingRole: true }));

      render(<FormStatistics session={userSession} />);

      expect(screen.getByText("You don't have access to Form Statistics")).toBeTruthy();
      expect(fetchTenantFormDefinitions).not.toHaveBeenCalled();
    });

    test('waits for the tenant connections before reading', () => {
      jest.mocked(useReaderTenants).mockReturnValue(readerTenants({ connected: [], loading: true }));

      render(<FormStatistics session={userSession} />);

      expect(fetchTenantFormDefinitions).not.toHaveBeenCalled();
    });
  });

  describe('progressive loading', () => {
    test('shows the tenants already read while a slow tenant is still loading', async () => {
      let finishSlow: (batch: FormDefinitionBatch) => void = () => undefined;
      jest
        .mocked(fetchTenantFormDefinitions)
        .mockImplementation(([tenant]) =>
          tenant.realm === 'alpha-realm'
            ? new Promise<FormDefinitionBatch>((resolve) => (finishSlow = resolve))
            : Promise.resolve({ definitions: [betaDefinition()], failures: [] }),
        );

      render(<FormStatistics session={userSession} />);

      await waitFor(() => expect(rowTexts()).toEqual([['Permit', 'Beta', '12']]));
      expect(screen.getByText(/Still loading form definitions for 1 tenant/)).toBeTruthy();

      await act(async () => finishSlow({ definitions: [definition()], failures: [] }));

      await waitFor(() => expect(rowTexts()).toHaveLength(2));
      expect(screen.queryByText(/Still loading form definitions/)).toBeNull();
    });

    test('does not say there are no definitions while tenants are still loading', async () => {
      jest.mocked(fetchTenantFormDefinitions).mockImplementation(([tenant]) =>
        tenant.realm === 'alpha-realm'
          ? Promise.resolve({ definitions: [], failures: [] })
          : new Promise<FormDefinitionBatch>(() => undefined),
      );

      render(<FormStatistics session={userSession} />);

      await waitFor(() => expect(screen.getByText(/Still loading form definitions for 1 tenant/)).toBeTruthy());
      expect(screen.queryByText('No form definitions found')).toBeNull();
    });
  });

  describe('the table', () => {
    test('lists each definition with its tenant and submission count, by tenant and name', async () => {
      await renderPage({
        'beta-realm': [betaDefinition({ submissionCount: 1500 })],
        'alpha-realm': [definition({ id: 'b', name: 'Beta form' }), definition({ id: 'a', name: 'Alpha form' })],
      });

      expect(rowTexts()).toEqual([
        ['Alpha form', 'Alpha', '12'],
        ['Beta form', 'Alpha', '12'],
        ['Permit', 'Beta', (1500).toLocaleString()],
      ]);
    });

    test('shows the description in its own column', async () => {
      await renderPage({
        'alpha-realm': [definition({ description: 'This is to review the AUW form statistics' }), betaDefinition()],
      });

      const descriptions = Array.from(document.querySelectorAll('tbody tr')).map((row) => cellsOf(row)[1].textContent);
      expect(descriptions).toEqual(['This is to review the AUW form statistics', '']);
    });

    test('shows when each definition was last updated', async () => {
      await renderPage({
        'alpha-realm': [definition({ lastUpdated: '2026-11-18T16:20:00.000Z' })],
        'beta-realm': [betaDefinition({ lastUpdated: null })],
      });

      const dates = Array.from(document.querySelectorAll('tbody tr')).map((row) => cellsOf(row)[4].textContent);
      expect(dates).toEqual([
        new Date('2026-11-18T16:20:00.000Z').toLocaleDateString('en-CA', {
          year: 'numeric',
          month: 'short',
          day: 'numeric',
        }),
        '–',
      ]);
    });

    test('shows who can fill in each form', async () => {
      const { container } = await renderPage({
        'alpha-realm': [
          definition({ id: 'a', name: 'A', access: 'anonymous' }),
          definition({ id: 'b', name: 'B', access: 'restricted' }),
          definition({ id: 'c', name: 'C', access: 'signed-in' }),
        ],
      });

      const access = Array.from(container.querySelectorAll('tbody tr')).map((row) =>
        cellsOf(row)[5].querySelector('goa-badge')?.getAttribute('content'),
      );
      expect(access).toEqual(['Anonymous', 'Restricted', 'Sign-in']);
    });

    test('shows a dash when the submission count is not available', async () => {
      await renderPage({ 'alpha-realm': [definition({ submissionCount: null })] });

      expect(document.querySelectorAll('tbody td')[3].textContent).toBe('–');
    });

    test('lists the columns of a definition', async () => {
      await renderPage();

      expect(Array.from(document.querySelectorAll('th')).map((th) => th.textContent)).toEqual([
        'Form Definition',
        'Description',
        'Tenant',
        'Submissions',
        'Last updated',
        'Access',
        'Actions',
      ]);
    });

    test('says when the tenants have no definitions', async () => {
      await renderPage({});

      expect(screen.getByText('No form definitions found')).toBeTruthy();
    });

    test('summarises the definitions, submissions and tenants in badges', async () => {
      const { container } = await renderPage({
        'alpha-realm': [definition(), definition({ id: 'licence', submissionCount: 8 })],
        'beta-realm': [betaDefinition({ submissionCount: 1000 })],
      });

      expect(badges(container)).toEqual([
        '3 form definitions',
        `${(1020).toLocaleString()} submissions`,
        '2 tenants with forms',
      ]);
    });

    test('shows no submission total when some counts are not available', async () => {
      const { container } = await renderPage({
        'alpha-realm': [definition(), definition({ id: 'permit', submissionCount: null })],
      });

      expect(badges(container)).toEqual(['2 form definitions', '1 tenant with forms']);
    });

    test('shows no summary when there are no definitions', async () => {
      const { container } = await renderPage({});

      expect(badges(container)).toEqual([]);
    });
  });

  describe('failures', () => {
    test('names the tenants that could not be read, and still lists the rest', async () => {
      await renderPage({ 'alpha-realm': [definition()] }, { failing: ['beta-realm'] });

      expect(screen.getByText(/Couldn't load form definitions for Beta\./)).toBeTruthy();
      expect(rowTexts()).toHaveLength(1);
    });

    test('names the first few tenants that could not be read and counts the rest', async () => {
      const tenants = ['A', 'B', 'C', 'D', 'E', 'F', 'G'].map((name) => ({
        id: `urn:${name}`,
        name,
        realm: name,
        roles: [],
      }));
      jest.mocked(useReaderTenants).mockReturnValue(readerTenants({ tenants, connected: tenants }));

      await renderPage({}, { failing: tenants.map((t) => t.realm) });

      expect(screen.getByText(/Couldn't load form definitions for A, B, C, D, E and 2 more\./)).toBeTruthy();
    });
  });

  describe('links', () => {
    test('groups the links to Tenant Management, the form app and the Form Admin app in one popover', async () => {
      const { container } = await renderPage();

      expect(container.querySelectorAll('tbody goa-popover')).toHaveLength(1);
      expect(menuActions(container)).toEqual(['Tenant Management', 'Form App', 'Form Admin']);
    });

    test('opens the popover from an icon button named after the definition', async () => {
      const { container } = await renderPage();

      const trigger = container.querySelector('tbody goa-popover goa-icon-button');
      expect(trigger?.getAttribute('icon')).toBe('ellipsis-vertical');
      expect(trigger?.getAttribute('arialabel')).toBe('Open Intake in another app');
    });

    test('shows the links as blue primary buttons with an icon for each app', async () => {
      const { container } = await renderPage();

      const buttons = Array.from(container.querySelectorAll('tbody goa-popover goa-button'));
      expect(buttons.map((button) => button.getAttribute('type'))).toEqual(['primary', 'primary', 'primary']);
      expect(buttons.map((button) => button.getAttribute('leadingicon'))).toEqual([
        'business',
        'document-text',
        'shield-checkmark',
      ]);
    });

    test('opens the chosen link by realm in a new tab', async () => {
      const { container } = await renderPage();

      chooseAction(container, 'Tenant Management');
      chooseAction(container, 'Form App');
      chooseAction(container, 'Form Admin');

      expect(open.mock.calls.map(([href]) => href)).toEqual([
        'https://tmw.example/admin/services/form?realm=alpha-realm',
        'https://form.example/alpha-realm/intake',
        'https://form-admin.example/alpha-realm/definitions/intake',
      ]);
      expect(open).toHaveBeenCalledWith(expect.any(String), '_blank', 'noopener,noreferrer');
    });

    test('leaves out the links to apps the directory does not list', async () => {
      jest.mocked(useLinks).mockReturnValue({
        environment: null,
        tenantAdminUrl: null,
        subscriberAppUrl: null,
        formAdminUrl: 'https://form-admin.example',
        formAppUrl: null,
        groups: [],
      });

      const { container } = await renderPage();

      expect(menuActions(container)).toEqual(['Form Admin']);
    });

    test('shows no menu when no app is listed in the directory', async () => {
      jest.mocked(useLinks).mockReturnValue({
        environment: null,
        tenantAdminUrl: null,
        subscriberAppUrl: null,
        formAdminUrl: null,
        formAppUrl: null,
        groups: [],
      });

      const { container } = await renderPage();

      expect(container.querySelectorAll('tbody goa-popover')).toHaveLength(0);
    });

    test('encodes the realm and definition ID in the links', async () => {
      const { container } = await renderPage({
        'alpha-realm': [definition({ id: 'a b', tenantRealm: 'r/1', access: 'anonymous' })],
      });

      chooseAction(container, 'Form App');

      expect(open).toHaveBeenCalledWith('https://form.example/r%2F1/a%20b', '_blank', 'noopener,noreferrer');
    });
  });

  describe('links per role', () => {
    const gamma = { id: 'urn:t4', name: 'Gamma', realm: 'gamma-realm', roles: [FORM_APPLICANT] };
    const gammaDefinition = (overrides: Partial<FormDefinitionRecord> = {}) =>
      definition({ id: 'claim', name: 'Claim', tenantName: 'Gamma', tenantRealm: 'gamma-realm', ...overrides });

    const asMemberOf = (...tenants: (typeof alpha)[]) =>
      jest.mocked(useReaderTenants).mockReturnValue(readerTenants({ tenants, connected: tenants }));

    const asAdminWithRolesIn = (roles: string[] | null) => {
      const listing = { ...idle, data: { tenants: [{ ...alpha, roles, status: 'active' }] } };
      jest.mocked(useApi).mockImplementation(((url: string | null) => (url ? listing : idle)) as typeof useApi);
      jest.mocked(useReaderTenants).mockReturnValue(readerTenants({ tenants: [], connected: [] }));
    };

    test('offers every link to a tenant admin who is also a form admin', async () => {
      const { container } = await renderPage();

      expect(menuActions(container)).toEqual(['Tenant Management', 'Form App', 'Form Admin']);
    });

    test('leaves out Tenant Management when the user is not a tenant admin there', async () => {
      const { container } = await renderPage({ 'beta-realm': [betaDefinition()] });

      expect(menuActions(container)).toEqual(['Form App', 'Form Admin']);
    });

    test('offers a platform operator Tenant Management without a tenant role', async () => {
      asMemberOf(beta);

      const { container } = await renderPage({ 'beta-realm': [betaDefinition()] }, { session: operatorSession });

      expect(menuActions(container)).toEqual(['Tenant Management', 'Form App', 'Form Admin']);
    });

    test('offers a platform admin every link, in any tenant', async () => {
      asAdminWithRolesIn(null);

      const { container } = await renderPage(undefined, { session: adminSession });

      expect(menuActions(container)).toEqual(['Tenant Management', 'Form App', 'Form Admin']);
    });

    test('offers an operator the Form App for a form anyone can fill in, but not Form Admin', async () => {
      asMemberOf(gamma);

      const { container } = await renderPage(
        { 'gamma-realm': [gammaDefinition({ access: 'anonymous' })] },
        { session: operatorSession },
      );

      expect(menuActions(container)).toEqual(['Tenant Management', 'Form App']);
    });

    test('offers the Form App to a user holding one of the applicant roles of the form', async () => {
      asMemberOf(gamma);

      const { container } = await renderPage({
        'gamma-realm': [gammaDefinition({ access: 'restricted', applicantRoles: [FORM_APPLICANT] })],
      });

      expect(menuActions(container)).toEqual(['Form App']);
    });

    test('shows no links to a user who holds none of the applicant roles of the form', async () => {
      asMemberOf(gamma);

      const { container } = await renderPage({
        'gamma-realm': [gammaDefinition({ access: 'restricted', applicantRoles: ['intake-clerk'] })],
      });

      expect(container.querySelectorAll('tbody goa-popover')).toHaveLength(0);
    });
  });

  describe('filtering', () => {
    const both = { 'alpha-realm': [definition()], 'beta-realm': [betaDefinition()] };

    test('filters by form or tenant name', async () => {
      const { container } = await renderPage(both);

      search(container, 'beta');

      expect(rowTexts()).toEqual([['Permit', 'Beta', '12']]);
    });

    test('filters by one tenant', async () => {
      const { container } = await renderPage(both);

      act(() => {
        fireEvent(
          container.querySelector('goa-dropdown') as Element,
          new CustomEvent('_change', { detail: { name: 'tenant', value: 'beta-realm' } }),
        );
      });

      expect(rowTexts()).toEqual([['Permit', 'Beta', '12']]);
    });

    test('offers each tenant with definitions in the tenant filter, by name', async () => {
      const { container } = await renderPage({
        'beta-realm': [betaDefinition()],
        'alpha-realm': [definition(), definition({ id: 'licence' })],
      });

      const options = Array.from(container.querySelectorAll('goa-dropdown-item')).map((item) => [
        item.getAttribute('value'),
        item.getAttribute('label'),
      ]);
      expect(options).toEqual([
        ['all', 'All tenants'],
        ['alpha-realm', 'Alpha'],
        ['beta-realm', 'Beta'],
      ]);
    });

    test('says when a search matches nothing', async () => {
      const { container } = await renderPage();

      search(container, 'zzz');

      expect(screen.getByText('No form definitions match "zzz"')).toBeTruthy();
    });
  });

  describe('paging', () => {
    const many = Array.from({ length: 30 }, (_, i) =>
      definition({ id: `form-${i}`, name: `Form ${String(i).padStart(2, '0')}` }),
    );
    const goToPage = (container: HTMLElement, pageNumber: number) =>
      act(() => {
        fireEvent(
          container.querySelector('goa-pagination') as Element,
          new CustomEvent('_change', { detail: { page: pageNumber } }),
        );
      });

    test('shows 25 definitions at a time', async () => {
      const { container } = await renderPage({ 'alpha-realm': many });

      expect(rowTexts()).toHaveLength(25);
      expect(container.querySelector('goa-pagination')?.getAttribute('itemcount')).toBe('30');
    });

    test('puts the paging above the table, beside the badges, and below it', async () => {
      const { container } = await renderPage({ 'alpha-realm': many });

      const top = container.querySelector('.form-statistics__summary goa-pagination');
      const bottom = container.querySelector('.form-statistics__table ~ goa-pagination');
      expect(top).not.toBeNull();
      expect(bottom).not.toBeNull();
      expect(container.querySelectorAll('goa-pagination')).toHaveLength(2);
    });

    test('shows the rest on the next page', async () => {
      const { container } = await renderPage({ 'alpha-realm': many });

      goToPage(container, 2);

      expect(rowTexts().map(([name]) => name)).toEqual([
        'Form 25',
        'Form 26',
        'Form 27',
        'Form 28',
        'Form 29',
      ]);
    });

    test('goes back to the first page when the filter changes', async () => {
      const { container } = await renderPage({ 'alpha-realm': many });
      goToPage(container, 2);

      search(container, 'form');

      expect(rowTexts()).toHaveLength(25);
    });

    test('has no paging for a short list', async () => {
      const { container } = await renderPage();

      expect(container.querySelector('goa-pagination')).toBeNull();
    });
  });
});
