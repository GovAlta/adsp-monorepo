import { render } from '@testing-library/react';
import { ServiceChip } from './ServiceChip';

describe('ServiceChip', () => {
  test('drops the Service suffix from the label', () => {
    const { container } = render(<ServiceChip serviceName="Notification Service" />);

    expect(container.querySelector('goa-badge')?.getAttribute('content')).toBe('Notification');
  });

  test.each([
    ['Form Service', 'information'],
    ['PDF Service', 'emergency'],
    ['Directory Service', 'archived'],
    ['Value Service', 'default'],
  ])('shows %s as a %s badge', (serviceName, type) => {
    const { container } = render(<ServiceChip serviceName={serviceName} />);

    expect(container.querySelector('goa-badge')?.getAttribute('type')).toBe(type);
  });

  test('does not render a link without a url', () => {
    const { container } = render(<ServiceChip serviceName="Form Service" />);

    expect(container.querySelector('a')).toBeNull();
  });

  test('links to the service in a new tab when a url is given', () => {
    const { container } = render(
      <ServiceChip serviceName="Form Service" url="https://form-service.adsp-dev.gov.ab.ca" />,
    );

    const link = container.querySelector('a') as HTMLAnchorElement;

    expect(link.getAttribute('href')).toBe('https://form-service.adsp-dev.gov.ab.ca');
    expect(link.getAttribute('rel')).toBe('noopener noreferrer');
  });
});
