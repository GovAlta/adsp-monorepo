import React from 'react';
import '@testing-library/jest-dom';
import { fireEvent, render, waitFor } from '@testing-library/react';
import { Provider } from 'react-redux';
import configureStore from 'redux-mock-store';
import thunk from 'redux-thunk';
import { updateQueueSettings } from '@store/agentJobs/actions';
import { QueueSettings } from '@store/agentJobs/model';
import { SUCCESS_NOTIFICATION } from '@store/notifications/actions';
import { fromSettingsDraft, hasNumbers, QueueSettingsForm, toSettingsDraft } from './queueSettingsForm';

jest.mock('@store/agentJobs/actions', () => ({
  updateQueueSettings: jest.fn(),
}));

const mockStore = configureStore([thunk]);

const settings: QueueSettings = {
  paused: false,
  quietHours: { start: '19:00', end: '07:00' },
  autoQueueTokens: 25000,
  autoQueuePages: 4,
  autoQueueCharacters: 8000,
  backgroundShare: { day: 0.3, quiet: 0.9 },
  maxWaitingPerUser: 5,
  retentionDays: 14,
};

function renderForm() {
  const store = mockStore({});
  const rendered = render(
    <Provider store={store}>
      <QueueSettingsForm settings={settings} />
    </Provider>,
  );
  return { ...rendered, store };
}

function typeInto(container: HTMLElement, name: string, value: string) {
  fireEvent(
    container.querySelector(`goa-input[testid="agent-queue-${name}"]`) as Element,
    new CustomEvent('_change', { detail: { name, value } }),
  );
}

function save(container: HTMLElement) {
  fireEvent(
    container.querySelector('goa-button[testid="agent-queue-settings-save"]') as Element,
    new CustomEvent('_click'),
  );
}

beforeEach(() => {
  (updateQueueSettings as jest.Mock)
    .mockReset()
    .mockImplementation((update) => () => Promise.resolve({ ...settings, ...update }));
});

describe('toSettingsDraft', () => {
  it('shows the background shares as percentages', () => {
    // Act
    const draft = toSettingsDraft(settings);

    // Assert
    expect([draft.dayShare, draft.quietShare]).toEqual(['30', '90']);
  });
});

describe('fromSettingsDraft', () => {
  it('gives back the settings agent-service keeps, shares as fractions', () => {
    // Act
    const saved = fromSettingsDraft(toSettingsDraft(settings));

    // Assert
    expect(saved).toEqual({ ...settings, paused: undefined });
  });
});

describe('hasNumbers', () => {
  it('is false when a number field is left blank', () => {
    // Act
    const valid = hasNumbers({ ...toSettingsDraft(settings), autoQueuePages: ' ' });

    // Assert
    expect(valid).toBe(false);
  });
});

describe('QueueSettingsForm', () => {
  it('saves the settings as typed', async () => {
    // Arrange
    const { container } = renderForm();
    typeInto(container, 'dayShare', '25');

    // Act
    save(container);

    // Assert
    await waitFor(() =>
      expect(updateQueueSettings).toHaveBeenCalledWith(
        expect.objectContaining({ backgroundShare: { day: 0.25, quiet: 0.9 } }),
      ),
    );
  });

  it('tells the user the settings were saved', async () => {
    // Arrange
    const { container, store } = renderForm();

    // Act
    save(container);

    // Assert
    await waitFor(() => expect(store.getActions().map(({ type }) => type)).toContain(SUCCESS_NOTIFICATION));
  });

  it("shows agent-service's reason for refusing the settings", async () => {
    // Arrange
    (updateQueueSettings as jest.Mock).mockReturnValue(() =>
      Promise.reject(new Error('Background share must be between 0 and 1.')),
    );
    const { container } = renderForm();

    // Act
    save(container);

    // Assert
    await waitFor(() =>
      expect(container.querySelector('goa-callout[testid="agent-queue-settings-error"]')).toHaveTextContent(
        'Background share must be between 0 and 1.',
      ),
    );
  });

  it("doesn't send settings with a blank number", () => {
    // Arrange
    const { container } = renderForm();
    typeInto(container, 'retentionDays', '');

    // Act
    save(container);

    // Assert
    expect(container.querySelector('goa-callout[testid="agent-queue-settings-error"]')).toHaveTextContent(
      'Enter a number in every field.',
    );
  });
});
