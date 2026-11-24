import { render, fireEvent } from '@testing-library/react';
import '@testing-library/jest-dom';
import { Provider } from 'react-redux';
import { MemoryRouter } from 'react-router-dom';
import configureStore from 'redux-mock-store';
import Sidebar from './sidebar';
import { APP_SCROLL_CONTAINER_ID } from '@lib/scrollAppToTop';

const mockStore = configureStore([]);
const initialState = {
  tenant: { name: 'test-tenant' },
  // Task is off in defaultFeaturesVisible; the ticket's environment has it enabled.
  config: { featureFlags: { Task: true } },
  session: {
    authenticated: true,
    realm: 'test',
    resourceAccess: { 'urn:ads:platform:tenant-service': { roles: ['tenant-admin'] } },
  },
};

// jsdom has no layout, so a real element's scrollTop always reads back as 0.
// Back it with a stored value so the reset is actually observable.
const addScrollContainer = (startingScrollTop: number) => {
  const container = document.createElement('div');
  container.id = APP_SCROLL_CONTAINER_ID;
  let scrollTop = startingScrollTop;
  Object.defineProperty(container, 'scrollTop', {
    get: () => scrollTop,
    set: (value) => {
      scrollTop = value;
    },
    configurable: true,
  });
  document.body.appendChild(container);
  return container;
};

describe('Sidebar', () => {
  afterEach(() => {
    document.getElementById(APP_SCROLL_CONTAINER_ID)?.remove();
  });

  const renderSidebar = () =>
    render(
      <Provider store={mockStore(initialState)}>
        <MemoryRouter>
          <Sidebar type="desktop" />
        </MemoryRouter>
      </Provider>,
    );

  it.each([
    ['menu-task', 'a service'],
    ['menu-value', 'a second service'],
    ['menu-dashboard', 'the dashboard'],
    ['menu-eventLog', 'the event log'],
    ['menu-reports', 'reports'],
  ])('scrolls the app container back to the top when %s is clicked', (testId) => {
    const container = addScrollContainer(800);
    const { getByTestId } = renderSidebar();

    fireEvent.click(getByTestId(testId));

    expect(container.scrollTop).toBe(0);
  });

  it('links the reports menu item to the reports page', () => {
    const { getByTestId } = renderSidebar();

    expect(getByTestId('menu-reports')).toHaveAttribute('href', '/admin/reports');
  });

  it('does not throw when the scroll container is absent', () => {
    const { getByTestId } = renderSidebar();

    expect(() => fireEvent.click(getByTestId('menu-task'))).not.toThrow();
  });
  describe('AI requests link', () => {
    const renderWithQueue = (enabled: boolean, roles: string[] = []) =>
      render(
        <Provider
          store={mockStore({
            ...initialState,
            session: { ...initialState.session, resourceAccess: { 'urn:ads:platform:tenant-service': { roles } } },
            agentJobs: { summary: { enabled } },
          })}
        >
          <MemoryRouter>
            <Sidebar type="desktop" />
          </MemoryRouter>
        </Provider>,
      );

    it('links to the AI requests page for any signed-in user while the queue is on', () => {
      const { getByTestId } = renderWithQueue(true);

      expect(getByTestId('menu-ai-requests')).toHaveAttribute('href', '/admin/ai-requests');
    });

    it('has no link while the queue is off', () => {
      const { queryByTestId } = renderWithQueue(false, ['tenant-admin']);

      expect(queryByTestId('menu-ai-requests')).not.toBeInTheDocument();
    });
  });

  it('marks the reports menu item as alpha', () => {
    const { getByTestId } = renderSidebar();

    expect(getByTestId('menu-reports')).toHaveTextContent('Alpha');
  });

  it('names the service each beta badge belongs to', () => {
    const { getByTestId } = renderSidebar();

    expect(getByTestId('menu-task').querySelector('img')).toHaveAttribute('alt', 'Task beta');
  });

  describe('project planner link', () => {
    const renderWithPlanner = (projectPlannerWebApp?: string) =>
      render(
        <Provider
          store={mockStore({
            ...initialState,
            config: { featureFlags: { Task: true, 'Project Planner': true }, serviceUrls: { projectPlannerWebApp } },
          })}
        >
          <MemoryRouter>
            <Sidebar type="desktop" />
          </MemoryRouter>
        </Provider>,
      );

    it('opens the planner app in a new tab', () => {
      const { getByTestId } = renderWithPlanner('https://planner.example');

      const link = getByTestId('menu-project planner');
      expect(link).toHaveAttribute('href', 'https://planner.example');
      expect(link).toHaveAttribute('target', '_blank');
      expect(link).toHaveAttribute('rel', 'noopener noreferrer');
    });

    it('sits in name order among the services, with its beta badge', () => {
      const { getByTestId } = renderWithPlanner('https://planner.example');

      const link = getByTestId('menu-project planner');
      expect(link.previousElementSibling).toHaveAttribute('data-testid', 'menu-pdf');
      expect(link.nextElementSibling).toHaveAttribute('data-testid', 'menu-script');
      expect(link.querySelector('img')).toHaveAttribute('alt', 'Project Planner beta');
    });

    it('is left out when the planner app URL is unknown', () => {
      const { queryByTestId } = renderWithPlanner(undefined);

      expect(queryByTestId('menu-project planner')).toBeNull();
    });
  });
});
