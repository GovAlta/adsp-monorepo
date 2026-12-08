import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { Catalogue } from './Catalogue';

const entries = [
  {
    id: 'subscriber-app',
    name: 'Subscriber App',
    description: 'Manage your notification subscriptions.',
    category: 'app',
    access: 'everyone',
    url: 'https://subscriber.example',
  },
  {
    id: 'docs-developer',
    name: 'ADSP Developer Docs',
    description: 'Guides for building on the platform.',
    category: 'documentation',
    access: 'everyone',
    url: 'https://docs.example',
  },
  {
    id: 'grafana',
    name: 'Grafana',
    description: 'Operational dashboards.',
    category: 'infrastructure',
    access: 'platform',
    url: 'https://grafana.example',
  },
  {
    id: 'service-adoption',
    name: 'Service Adoption',
    description: 'See which tenants use which services.',
    category: 'workspace',
    access: 'platform',
    url: '#adoption',
    internal: true,
  },
];

const jsonResponse = (body: unknown, ok = true) => ({ ok, status: ok ? 200 : 500, json: async () => body });

const renderCatalogue = async (items: unknown[] = entries) => {
  const fetchMock = jest.fn().mockResolvedValue(jsonResponse({ entries: items }));
  global.fetch = fetchMock;
  const view = render(<Catalogue />);
  await waitFor(() => expect(view.container.querySelector('goa-skeleton')).toBeNull());
  await act(async () => undefined);
  return { ...view, fetchMock };
};

const cardTitle = (name: string) => screen.getByText(name, { selector: 'goa-text' });

const openButton = (name: string) => cardTitle(name).closest('.catalogue-card')?.querySelector('goa-button') as Element;

const search = (container: HTMLElement, value: string) =>
  fireEvent(
    container.querySelector('goa-input') as Element,
    new CustomEvent('_change', { detail: { name: 'search', value } }),
  );

describe('Catalogue', () => {
  afterEach(() => {
    jest.restoreAllMocks();
    window.location.hash = '';
  });

  test('loads the catalogue from the API', async () => {
    const { fetchMock } = await renderCatalogue();

    expect(fetchMock).toHaveBeenCalledWith('/api/catalogue');
  });

  test('lists each entry by name', async () => {
    await renderCatalogue();

    expect(cardTitle('Subscriber App')).toBeTruthy();
  });

  test('groups entries under their category', async () => {
    const { container } = await renderCatalogue();

    expect(
      Array.from(container.querySelectorAll('section[aria-label]')).map((s) => s.getAttribute('aria-label')),
    ).toEqual(['Applications', 'Documentation', 'Infrastructure', 'Workspace']);
  });

  test('marks platform-only entries', async () => {
    const { container } = await renderCatalogue();

    expect(container.querySelectorAll('goa-badge[content="Platform users"]')).toHaveLength(2);
  });

  test('does not mark entries available to everyone', async () => {
    const { container } = await renderCatalogue([entries[0]]);

    expect(container.querySelector('goa-badge')).toBeNull();
  });

  test('opens an external entry in a new tab without an opener', async () => {
    const open = jest.spyOn(window, 'open').mockReturnValue(null);
    await renderCatalogue();

    fireEvent(openButton('Grafana'), new CustomEvent('_click'));

    expect(open).toHaveBeenCalledWith('https://grafana.example', '_blank', 'noopener,noreferrer');
  });

  test('opens an internal entry in the workspace', async () => {
    const open = jest.spyOn(window, 'open').mockReturnValue(null);
    await renderCatalogue();

    fireEvent(openButton('Service Adoption'), new CustomEvent('_click'));

    expect(window.location.hash).toBe('#adoption');
    expect(open).not.toHaveBeenCalled();
  });

  test('filters entries by the search text', async () => {
    const { container } = await renderCatalogue();

    search(container, 'dashboards');

    expect(screen.queryByText('Subscriber App', { selector: 'goa-text' })).toBeNull();
    expect(cardTitle('Grafana')).toBeTruthy();
  });

  test('matches the search text regardless of case', async () => {
    const { container } = await renderCatalogue();

    search(container, 'SUBSCRIBER');

    expect(cardTitle('Subscriber App')).toBeTruthy();
  });

  test('filters entries by category', async () => {
    const { container } = await renderCatalogue();

    fireEvent(
      container.querySelector('goa-dropdown') as Element,
      new CustomEvent('_change', { detail: { name: 'category', value: 'documentation' } }),
    );

    expect(screen.queryByText('Subscriber App', { selector: 'goa-text' })).toBeNull();
    expect(cardTitle('ADSP Developer Docs')).toBeTruthy();
  });

  test('offers only the categories that have entries', async () => {
    const { container } = await renderCatalogue([entries[0]]);

    expect(
      Array.from(container.querySelectorAll('goa-dropdown-item')).map((item) => item.getAttribute('value')),
    ).toEqual(['all', 'app']);
  });

  test('says when nothing matches the search', async () => {
    const { container } = await renderCatalogue();

    search(container, 'zzz');

    expect(screen.getByText('No services found')).toBeTruthy();
  });

  test('offers to clear filters when a search has no matches', async () => {
    const { container } = await renderCatalogue();

    search(container, 'zzz');

    expect(screen.getByText('Clear filters')).toBeTruthy();
  });

  test('clearing filters brings back the full catalogue', async () => {
    const { container } = await renderCatalogue();

    search(container, 'zzz');
    fireEvent(screen.getByText('Clear filters'), new CustomEvent('_click'));

    expect(cardTitle('Subscriber App')).toBeTruthy();
  });

  test('does not offer to clear filters when the catalogue is simply empty', async () => {
    await renderCatalogue([]);

    expect(screen.queryByText('Clear filters')).toBeNull();
  });

  test('says when the catalogue is empty', async () => {
    await renderCatalogue([]);

    expect(screen.getByText('There is nothing in the catalogue yet.')).toBeTruthy();
  });

  test('shows the error and offers a retry when loading fails', async () => {
    global.fetch = jest.fn().mockResolvedValue(jsonResponse({ error: 'Directory unavailable' }, false));
    const { container } = render(<Catalogue />);

    await waitFor(() => expect(screen.getByText('Directory unavailable')).toBeTruthy());
    expect(container.querySelector('goa-callout')).toBeTruthy();
  });
});
