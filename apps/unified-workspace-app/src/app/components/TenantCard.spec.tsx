import { fireEvent, render, screen } from '@testing-library/react';
import type { TenantDetail } from '../types';
import { TenantCard } from './TenantCard';

const tenant: TenantDetail = {
  id: 'urn:ads:platform:tenant-service:v2:/tenants/health-link',
  name: 'Health Link Alberta',
  realm: 'health-link',
  status: 'active',
  roles: ['tenant:admin'],
  serviceCount: 6,
  openUrl: 'https://adsp-dev.gov.ab.ca/admin?realm=health-link',
  createdAt: '2023-03-15T00:00:00Z',
  services: [
    {
      serviceId: 'urn:ads:platform:form-service',
      name: 'Form Service',
      url: 'https://form-service.adsp-dev.gov.ab.ca',
    },
    {
      serviceId: 'urn:ads:platform:file-service',
      name: 'File Service',
      url: 'https://file-service.adsp-dev.gov.ab.ca',
    },
    {
      serviceId: 'urn:ads:platform:event-service',
      name: 'Event Service',
      url: 'https://event-service.adsp-dev.gov.ab.ca',
    },
    {
      serviceId: 'urn:ads:platform:status-service',
      name: 'Status Service',
      url: 'https://status-service.adsp-dev.gov.ab.ca',
    },
    { serviceId: 'urn:ads:platform:pdf-service', name: 'PDF Service', url: 'https://pdf-service.adsp-dev.gov.ab.ca' },
  ],
};

describe('TenantCard', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  test('shows the tenant name', () => {
    render(<TenantCard tenant={tenant} />);

    expect(screen.getByText('Health Link Alberta')).toBeTruthy();
  });

  test('shows the realm', () => {
    render(<TenantCard tenant={tenant} />);

    expect(screen.getByText('Realm: health-link')).toBeTruthy();
  });

  test('shows the tenant status as a success badge when active', () => {
    const { container } = render(<TenantCard tenant={tenant} />);

    const badges = Array.from(container.querySelectorAll('goa-badge'));

    expect(
      badges.some((badge) => badge.getAttribute('content') === 'active' && badge.getAttribute('type') === 'success'),
    ).toBe(true);
  });

  test('shows an inactive tenant as an archived badge', () => {
    const { container } = render(<TenantCard tenant={{ ...tenant, status: 'inactive' }} />);

    const badges = Array.from(container.querySelectorAll('goa-badge'));

    expect(
      badges.some((badge) => badge.getAttribute('content') === 'inactive' && badge.getAttribute('type') === 'archived'),
    ).toBe(true);
  });

  test('shows at most four services and counts the rest', () => {
    render(<TenantCard tenant={tenant} />);

    expect(screen.getByText('+1 more')).toBeTruthy();
  });

  test('hides the service list in compact mode', () => {
    render(<TenantCard tenant={tenant} compact />);

    expect(screen.queryByText('+1 more')).toBeNull();
  });

  test('opens the tenant in a new tab without an opener', () => {
    const open = jest.spyOn(window, 'open').mockReturnValue(null);
    render(<TenantCard tenant={tenant} />);

    fireEvent(screen.getByText('Open Tenant'), new CustomEvent('_click'));

    expect(open).toHaveBeenCalledWith(
      'https://adsp-dev.gov.ab.ca/admin?realm=health-link',
      '_blank',
      'noopener,noreferrer',
    );
  });
});
