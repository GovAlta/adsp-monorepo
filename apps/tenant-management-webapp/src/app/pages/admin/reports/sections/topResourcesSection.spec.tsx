import { render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import React from 'react';
import { Provider } from 'react-redux';
import configureStore from 'redux-mock-store';
import { agentReport } from '../registry/services/agentReport';
import { pdfReport } from '../registry/services/pdfReport';
import { TopResourcesSection } from './topResourcesSection';

const mockStore = configureStore([]);
const store = mockStore({
  serviceReports: {
    criteria: { serviceId: 'pdf', period: { preset: 'last30Days', from: '2026-08-12', to: '2026-09-10' } },
    sections: {},
  },
});

const topAgents = [
  { id: 'formGenerationAgent', label: 'formGenerationAgent', values: { tokens: 120400, calls: 212 } },
  { id: 'unattributed', label: 'unattributed', values: { tokens: 61940, calls: 200 } },
];

const renderAgentSection = (section: Record<string, unknown>) => {
  const agentStore = mockStore({
    serviceReports: {
      criteria: { serviceId: 'agent', period: { preset: 'last30Days', from: '2026-08-12', to: '2026-09-10' } },
      sections: { agent: { topResources: section } },
    },
  });
  return render(
    <Provider store={agentStore}>
      <TopResourcesSection descriptor={agentReport} />
    </Provider>
  );
};

describe('TopResourcesSection', () => {
  it('renders the top templates heading when status is idle', () => {
    render(
      <Provider store={store}>
        <TopResourcesSection descriptor={pdfReport} />
      </Provider>
    );

    expect(screen.getByText('Top Templates')).toBeInTheDocument();
  });

  it('falls back to Top resources when the descriptor has no noun', () => {
    render(
      <Provider store={store}>
        <TopResourcesSection descriptor={{ ...pdfReport, topResourcesLabel: undefined }} />
      </Provider>
    );

    expect(screen.getByText('Top resources')).toBeInTheDocument();
  });

  it('renders the top-resources section test id when status is idle', () => {
    const { container } = render(
      <Provider store={store}>
        <TopResourcesSection descriptor={pdfReport} />
      </Provider>
    );

    expect(container.querySelector('[testid="reports-section-top-resources"]')).toBeInTheDocument();
  });

  it('renders the placeholder when status is idle', () => {
    // Arrange
    const section = { status: 'idle', data: null };

    // Act
    renderAgentSection(section);

    // Assert
    expect(screen.getByTestId('reports-top-resources-placeholder')).toBeInTheDocument();
  });

  it('renders the top agents heading for the agent report', () => {
    // Arrange
    const section = { status: 'loaded', data: topAgents };

    // Act
    renderAgentSection(section);

    // Assert
    expect(screen.getByText('Top Agents')).toBeInTheDocument();
  });

  it('renders a name column followed by one column per descriptor column', () => {
    // Arrange
    const section = { status: 'loaded', data: topAgents };

    // Act
    const { container } = renderAgentSection(section);
    const headings = Array.from(container.querySelectorAll('goa-table th')).map((heading) => heading.textContent);

    // Assert
    expect(headings).toEqual(['Name', 'Tokens', 'Model calls']);
  });

  it('renders one row per resource in the order the gateway returned them', () => {
    // Arrange
    const section = { status: 'loaded', data: topAgents };

    // Act
    const { container } = renderAgentSection(section);
    const rowIds = Array.from(container.querySelectorAll('goa-table tbody tr')).map((row) =>
      row.getAttribute('data-testid')
    );

    // Assert
    expect(rowIds).toEqual(['reports-top-resource-formGenerationAgent', 'reports-top-resource-unattributed']);
  });

  it('renders the resource label and its values formatted like the summary cards', () => {
    // Arrange
    const section = { status: 'loaded', data: topAgents };

    // Act
    renderAgentSection(section);
    const cells = Array.from(screen.getByTestId('reports-top-resource-formGenerationAgent').querySelectorAll('td')).map(
      (cell) => cell.textContent
    );

    // Assert
    expect(cells).toEqual(['formGenerationAgent', '120400', '212']);
  });

  it('renders a dash for a value the resource does not have', () => {
    // Arrange
    const section = {
      status: 'loaded',
      data: [{ id: 'pdfGenerationAgent', label: 'pdfGenerationAgent', values: { tokens: 900 } }],
    };

    // Act
    renderAgentSection(section);
    const cells = Array.from(screen.getByTestId('reports-top-resource-pdfGenerationAgent').querySelectorAll('td')).map(
      (cell) => cell.textContent
    );

    // Assert
    expect(cells).toEqual(['pdfGenerationAgent', '900', '—']);
  });

  it('renders the empty-period message when the loaded list is empty', () => {
    // Arrange
    const section = { status: 'loaded', data: [] };

    // Act
    renderAgentSection(section);

    // Assert
    expect(screen.getByText('No data for the selected period')).toBeInTheDocument();
  });

  it('renders a skeleton while loading', () => {
    // Arrange
    const section = { status: 'loading', data: null };

    // Act
    const { container } = renderAgentSection(section);

    // Assert
    expect(
      container.querySelector('goa-skeleton[testid="reports-section-top-resources-skeleton"]')
    ).toBeInTheDocument();
  });

  it('renders an error callout when loading fails', () => {
    // Arrange
    const section = { status: 'error', data: null, error: 'Something went wrong. Try again.' };

    // Act
    const { container } = renderAgentSection(section);

    // Assert
    expect(container.querySelector('goa-callout[testid="reports-section-top-resources-error"]')).toBeInTheDocument();
  });

  it('renders no table when loading fails', () => {
    // Arrange
    const section = { status: 'error', data: null, error: 'Something went wrong. Try again.' };

    // Act
    const { container } = renderAgentSection(section);

    // Assert
    expect(container.querySelector('goa-table')).not.toBeInTheDocument();
  });
});
