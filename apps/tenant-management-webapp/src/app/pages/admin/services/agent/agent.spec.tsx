import React from 'react';
import '@testing-library/jest-dom';
import { render, screen } from '@testing-library/react';
import { useDispatch } from 'react-redux';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { getKeyUsage } from '@store/agent/actions';
import { loadQueue } from '@store/agentJobs/actions';
import { Agent } from './agent';

jest.mock('react-redux', () => ({ useDispatch: jest.fn() }));
jest.mock('@store/agent/actions', () => ({ getKeyUsage: jest.fn() }));
jest.mock('@store/agentJobs/actions', () => ({ loadQueue: jest.fn() }));
jest.mock('@components/AsideLinks', () => () => null);
jest.mock('./overview', () => ({ AgentOverview: () => <div data-testid="overview-content" /> }));
jest.mock('./agents', () => ({ Agents: () => <div data-testid="agents-content" /> }));
jest.mock('./keyUsage', () => ({ KeyUsage: () => <div data-testid="usage-content" /> }));
jest.mock('./queue', () => ({ QueueTab: () => <div data-testid="queue-content" /> }));

const forbidden = () => () => Promise.reject(new Error('Request failed with status code 403'));

function renderPage(tab: string) {
  return render(
    <MemoryRouter initialEntries={[`/${tab}`]}>
      <Routes>
        <Route path="/:tab" element={<Agent />} />
      </Routes>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  (useDispatch as jest.Mock).mockReturnValue((thunk: () => unknown) => thunk());
  (getKeyUsage as jest.Mock).mockReturnValue(() => Promise.resolve({}));
  (loadQueue as jest.Mock).mockReturnValue(() => Promise.resolve({}));
});

describe('Agent', () => {
  it('opens the Queue tab for the platform team', async () => {
    // Act
    renderPage('queue');

    // Assert
    expect(await screen.findByTestId('queue-content')).toBeInTheDocument();
  });

  it('opens the Queue tab after Overview and Agents when the usage is refused', async () => {
    // Arrange
    (getKeyUsage as jest.Mock).mockReturnValue(forbidden());

    // Act
    renderPage('queue');

    // Assert
    expect(await screen.findByTestId('queue-content')).toBeInTheDocument();
  });

  it('opens the overview instead when agent-service refuses the queue', async () => {
    // Arrange
    (loadQueue as jest.Mock).mockReturnValue(forbidden());

    // Act
    renderPage('queue');

    // Assert
    expect(await screen.findByTestId('overview-content')).toBeInTheDocument();
  });

  it('hides the Queue tab when agent-service refuses the queue', async () => {
    // Arrange
    (loadQueue as jest.Mock).mockReturnValue(forbidden());

    // Act
    renderPage('overview');
    await screen.findByTestId('overview-content');

    // Assert
    expect(screen.queryByText('Queue')).toBeNull();
  });
});
