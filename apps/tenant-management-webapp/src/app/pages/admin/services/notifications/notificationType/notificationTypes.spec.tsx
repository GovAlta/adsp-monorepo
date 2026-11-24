import React from 'react';
import { Provider } from 'react-redux';
import configureStore from 'redux-mock-store';
import { fireEvent, render, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { MemoryRouter, Route, Routes } from 'react-router-dom';

import { NotificationTypes } from './notificationTypes';
import { DELETE_NOTIFICATION_TYPE, UPDATE_NOTIFICATION_TYPE } from '@store/notification/actions';

jest.mock('@lib/dynamicPlaceHolder', () => ({
  dynamicGeneratePayload: jest.fn(),
}));
jest.mock('../previewEditor/TemplateEditor', () => ({
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  TemplateEditor: ({ saveAndReset, resetToSavedAction, previewVisible, onTogglePreview, modelOpen, serviceName }: any) => (
    <div data-testid="template-editor-mock" data-open={String(!!modelOpen)} data-event={serviceName}>
      <div data-testid="templated-editor-title" />
      <div data-testid="templated-editor-subtitle" />
      <span data-testid="preview-visible-state">{String(previewVisible)}</span>
      <button data-testid="preview-toggle-mock" onClick={onTogglePreview}>
        Toggle preview
      </button>
      <goa-button testId="template-form-close" onClick={() => resetToSavedAction?.()}>
        Cancel
      </goa-button>
      <goa-button testId="template-form-save" onClick={() => saveAndReset?.()}>
        Save
      </goa-button>
    </div>
  ),
}));

describe('NotificationTypes Page', () => {
  const mockStore = configureStore([]);

  const store = mockStore({
    notification: {
      notificationTypes: {
        notificationId: {
          name: 'Child care subsidy application',
          description: 'Lorem ipsum dolor sit amet',
          channels: ['email', 'bot'],
          sortedChannels: ['email', 'bot'],
          events: [
            {
              namespace: 'file-service',
              name: 'file-uploaded',
              templates: {
                email: {
                  subject: 'hi',
                  title: 'title loaded',
                  subtitle: 'subtitle',
                  body: 'this is a triumph',
                },
                bot: {
                  subject: 'hello',
                  body: 'huge success',
                },
              },
            },
          ],
          subscriberRoles: ['application-reviewer', 'anonymousRead'],
          id: 'notificationId',
          publicSubscribe: false,
        },
        anotherNotificationId: {
          name: 'Some other subsidy application',
          description: 'Lorem ipsum dolor sit amet',
          channels: ['email', 'bot'],
          sortedChannels: ['email', 'bot'],
          events: [
            {
              namespace: 'file-service',
              name: 'file-deleted',
              templates: {
                email: {
                  subject: 'diggles',
                  title: 'title2',
                  subtitle: 'subtitle2',
                  body: 'Lorem ipsum dolorLorem ipsum dolorLorem ipsum dolorLorem ipsum dolor',
                },
                bot: {
                  subject: '',
                  body: '',
                },
              },
            },
          ],
          subscriberRoles: [],
          id: 'anotherNotificationId',
          publicSubscribe: false,
          manageSubscribe: true,
        },
        eventAddressNotificationId: {
          name: 'Event address notification',
          description: 'Uses recipient from event payload',
          channels: ['email'],
          sortedChannels: ['email'],
          events: [],
          subscriberRoles: [],
          id: 'eventAddressNotificationId',
          publicSubscribe: false,
          manageSubscribe: false,
          addressPath: '/payload/email',
          bccPath: '/payload/bcc',
          ccPath: '/payload/cc',
          attachmentPath: '/payload/attachments',
        },
        configuredAddressNotificationId: {
          name: 'Configured address notification',
          description: 'Uses a configured recipient',
          channels: ['email'],
          sortedChannels: ['email'],
          events: [],
          subscriberRoles: [],
          id: 'configuredAddressNotificationId',
          publicSubscribe: false,
          manageSubscribe: false,
          address: 'alerts@gov.ab.ca',
        },
      },
      core: {
        superCoreNotificationStuff: {
          name: 'Some other subsidy application',
          description: 'Lorem ipsum dolor sit amet',
          events: [
            {
              namespace: 'file-service',
              name: 'file-deleted',
              templates: {
                email: { subject: 'sdd', body: 'sds', title: 'title3', subtitle: 'subtitle3' },
              },
            },
          ],
          subscriberRoles: [],
          channels: ['email'],
          sortedChannels: ['email'],
          id: 'superCoreNotificationStuff',
          publicSubscribe: false,
          manageSubscribe: true,
        },
      },
    },
    event: {
      definitions: {
        'foo:bar': {
          namespace: 'foo',
          name: 'bar',
          description: 'foobar',
          isCore: false,
          payloadSchema: {},
        },
      },
    },
    user: { jwt: { token: '' } },
    session: {
      realm: 'core',
      loadingStates: [{ name: 'tenant/notification-service/notificationConfig/fetch', state: 'completed' }],
    },
    tenant: {
      realmRoles: [
        {
          id: '5ef67c57',
          name: 'uma_authorization',
          description: 'role_uma_authorization',
          composite: false,
          clientRole: false,
          containerId: '4cc89eed',
        },
        {
          id: 'c85d9bdd',
          name: 'offline_access',
          description: 'role_offline-access',
          composite: false,
          clientRole: false,
          containerId: '4cc89eed',
        },
      ],
    },
    config: {
      featureFlags: {
        NotificationTypeListView: true,
      },
      serviceUrls: {
        subscriberWebApp: 'https://subscription',
      },
    },
    subscription: {
      subscribers: {
        subscriberId: {
          id: 'subscriberId',
          addressAs: 'Lana Test',
          description: 'Test user',
          channels: [{ channel: 'email', address: 'lana.test@gov.ab.ca' }],
        },
      },
      subscriptions: {},
      typeSubscriptionSearch: {
        notificationId: {
          results: ['subscriberId'],
          next: null,
        },
      },
      subscriberSearch: {
        results: [],
        next: null,
      },
      subscriptionCreation: {
        state: 'idle',
      },
    },
  });

  const renderNotificationTypes = (route = '/') =>
    render(
      <Provider store={store}>
        <MemoryRouter initialEntries={[route]}>
          <Routes>
            <Route path="/" element={<NotificationTypes />} />
            <Route path="/types/:typeId" element={<NotificationTypes />} />
          </Routes>
        </MemoryRouter>
      </Provider>,
    );

  it('renders', () => {
    const { baseElement } = renderNotificationTypes();
    const addDefButton = baseElement.querySelector("goa-button[testId='add-notification']");
    const notificationTypeTable = baseElement.querySelector("goa-table[testId='notification-types-table']");
    expect(addDefButton).not.toBeNull();
    expect(notificationTypeTable).not.toBeNull();
  });

  it('filters notification types by name, type id, and description', () => {
    const { baseElement, queryByText } = renderNotificationTypes();

    const search = baseElement.querySelector("goa-input[testId='notification-type-search']");
    fireEvent(
      search,
      new CustomEvent('_keyPress', {
        detail: { value: 'anotherNotificationId', key: 'Enter' },
      }),
    );

    expect(queryByText('Some other subsidy application')).toBeTruthy();
    expect(queryByText('Child care subsidy application')).toBeFalsy();
  });

  it('opens notification type detail when a notification type is selected', () => {
    const { baseElement, getByText } = renderNotificationTypes();

    fireEvent.click(getByText('Child care subsidy application'));

    expect(baseElement.querySelector("goa-button[testId='back-to-notification-types']")).not.toBeNull();
    expect(getByText('Events')).toBeTruthy();
  });

  it('shows subscribed recipients section for subscriber notification types', () => {
    const { getByText, queryByText } = renderNotificationTypes('/types/notificationId');

    expect(getByText('Recipient Strategy:')).toBeTruthy();
    expect(getByText('Subscribers')).toBeTruthy();
    expect(getByText('Subscriber roles:')).toBeTruthy();
    expect(getByText('application-reviewer')).toBeTruthy();
    expect(queryByText('anonymousRead')).toBeFalsy();
    expect(getByText('Subscribed recipients')).toBeTruthy();
    expect(getByText('Description')).toBeTruthy();
    expect(getByText('Test user')).toBeTruthy();
    expect(getByText('Showing 1-1 of 1 recipients')).toBeTruthy();
  });

  it('shows configured recipient details without subscribed recipients section', () => {
    const { getByText, queryByText } = renderNotificationTypes('/types/configuredAddressNotificationId');

    expect(getByText('Strategy: Configured')).toBeTruthy();
    expect(getByText('alerts@gov.ab.ca')).toBeTruthy();
    expect(queryByText('Subscribed recipients')).toBeFalsy();
  });

  it('shows triggering event path without subscribed recipients section', () => {
    const { getByText, queryByText } = renderNotificationTypes('/types/eventAddressNotificationId');

    expect(getByText('Strategy: From triggering event')).toBeTruthy();
    expect(getByText('Contact:')).toBeTruthy();
    expect(getByText('/payload/email')).toBeTruthy();
    expect(getByText('Bcc:')).toBeTruthy();
    expect(getByText('/payload/bcc')).toBeTruthy();
    expect(getByText('Cc:')).toBeTruthy();
    expect(getByText('/payload/cc')).toBeTruthy();
    expect(getByText('Attachment:')).toBeTruthy();
    expect(getByText('/payload/attachments')).toBeTruthy();
    expect(queryByText('Subscribed recipients')).toBeFalsy();
  });

  it('returns to the notification types list from detail', () => {
    const { baseElement } = renderNotificationTypes('/types/notificationId');

    const backButton = baseElement.querySelector("goa-button[testId='back-to-notification-types']");
    fireEvent(backButton, new CustomEvent('_click'));

    expect(baseElement.querySelector("goa-table[testId='notification-types-table']")).not.toBeNull();
    expect(baseElement.querySelector("goa-button[testId='back-to-notification-types']")).toBeNull();
  });

  it('allows for the NotificationTypes to be added', async () => {
    const { baseElement } = renderNotificationTypes();
    const addDefButton = baseElement.querySelector("goa-button[testId='add-notification']");
    fireEvent.click(addDefButton);
    const dialog = baseElement.querySelector("goa-modal[testId='notification-types-form']");
    await waitFor(() => {
      expect(dialog).not.toBeNull();
    });
  });

  it('deletes a notification type', async () => {
    const { baseElement } = renderNotificationTypes('/types/notificationId');

    const deleteBtn = baseElement.querySelector("goa-button[testId='delete-notification-type']");
    fireEvent(deleteBtn, new CustomEvent('_click'));
    const confirmation = baseElement.querySelector('goa-modal');
    const actionContent = confirmation.querySelector("[slot='actions']");
    const deleteConfirm = actionContent.querySelector("[testid='delete-confirm']");
    expect(confirmation).not.toBeNull();

    fireEvent(deleteConfirm, new CustomEvent('_click'));
    const actions = store.getActions();

    const deleteAction = actions.find((action) => action.type === DELETE_NOTIFICATION_TYPE);
    expect(deleteAction).toBeTruthy();
    expect(baseElement.querySelector("goa-table[testId='notification-types-table']")).not.toBeNull();
    expect(baseElement.querySelector("goa-button[testId='back-to-notification-types']")).toBeNull();
  });

  it('cancels deleting a notification type', async () => {
    const { baseElement } = renderNotificationTypes('/types/notificationId');

    const deleteBtn = baseElement.querySelector("goa-button[testId='delete-notification-type']");
    fireEvent(deleteBtn, new CustomEvent('_click'));
    const confirmation = baseElement.querySelector('goa-modal');
    const actionContent = confirmation.querySelector("[slot='actions']");
    await waitFor(() => {
      expect(actionContent.querySelector("[testid='delete-cancel']")).toBeVisible();
    });
  });

  it('edits the notification types', async () => {
    const { baseElement } = renderNotificationTypes('/types/notificationId');
    const editBtn = baseElement.querySelector("goa-button[testId='edit-notification-type']");
    await waitFor(() => {
      fireEvent.click(editBtn);
    });

    // fields
    const name = baseElement.querySelector("goa-input[testId='form-name']");
    const description = baseElement.querySelector("goa-textarea[testId='form-description']");
    const cancelBtn = baseElement.querySelector("goa-button[testId='form-cancel']");
    const saveBtn = baseElement.querySelector("goa-button[testId='form-save']");

    expect(name).not.toBeNull();
    expect(description).not.toBeNull();
    expect(cancelBtn).not.toBeNull();
    expect(saveBtn).not.toBeNull();
    // fill
    fireEvent(
      description,
      new CustomEvent('_change', {
        detail: { value: 'the updated description' },
      }),
    );
    fireEvent(
      name,
      new CustomEvent('_change', {
        detail: { value: 'the updated name' },
      }),
    );

    fireEvent(saveBtn, new CustomEvent('_click'));
    const actions = store.getActions();

    const saveAction = actions.find((action) => action.type === UPDATE_NOTIFICATION_TYPE);

    expect(saveAction).toBeTruthy();
  });

  it('cancels editing the notification type', async () => {
    const { baseElement } = renderNotificationTypes('/types/notificationId');

    await waitFor(() => {
      const editBtn = baseElement.querySelector("goa-button[testId='edit-notification-type']");
      fireEvent.click(editBtn);
    });

    const cancelButton = baseElement.querySelector("goa-button[testId='form-cancel']");
    fireEvent.click(cancelButton);

    await waitFor(() => {
      const form = baseElement.querySelector("goa-modal[testId='notification-types-form']");
      expect(form).not.toBeNull();
    });
  });

  it('switches from a configured recipient strategy to subscribers without reverting', async () => {
    const { baseElement, queryByText } = renderNotificationTypes('/types/configuredAddressNotificationId');

    expect(queryByText('Strategy: Configured')).toBeTruthy();

    fireEvent(
      baseElement.querySelector("goa-button[testId='edit-notification-type']"),
      new CustomEvent('_click'),
    );

    await waitFor(() => {
      expect(baseElement.querySelector("goa-input[testId='address-notification-modal-input']")).not.toBeNull();
    });
    expect(baseElement.querySelector("goa-form-item[label='Select Notification Channels']")).toBeNull();

    fireEvent(
      baseElement.querySelector("goa-radio-group[testId='select-type-notification-radio-group']"),
      new CustomEvent('_change', { detail: { value: 'SUBSCRIBERS' } }),
    );

    await waitFor(() => {
      expect(baseElement.querySelector("goa-input[testId='address-notification-modal-input']")).toBeNull();
    });
    expect(baseElement.querySelector("goa-form-item[label='Select Notification Channels']")).not.toBeNull();

    // Editing an unrelated field used to re-derive the strategy from the stale
    // address value and silently revert the radio selection back to Configured.
    fireEvent(
      baseElement.querySelector("goa-textarea[testId='form-description']"),
      new CustomEvent('_change', { detail: { value: 'updated description' } }),
    );

    expect(baseElement.querySelector("goa-input[testId='address-notification-modal-input']")).toBeNull();
    expect(baseElement.querySelector("goa-form-item[label='Select Notification Channels']")).not.toBeNull();

    fireEvent(baseElement.querySelector("goa-button[testId='form-save']"), new CustomEvent('_click'));

    await waitFor(() => {
      const saveAction = store.getActions().find((action) => action.type === UPDATE_NOTIFICATION_TYPE);
      expect(saveAction).toBeTruthy();
    });

    const saveAction = store.getActions().find((action) => action.type === UPDATE_NOTIFICATION_TYPE);
    expect(saveAction.payload.address).toBeNull();
    expect(saveAction.payload.addressPath).toBeNull();
  });

  it('disables save for the configured recipient strategy until a contact address is entered', async () => {
    const { baseElement } = renderNotificationTypes('/types/notificationId');

    fireEvent(
      baseElement.querySelector("goa-button[testId='edit-notification-type']"),
      new CustomEvent('_click'),
    );

    await waitFor(() => {
      expect(
        baseElement.querySelector("goa-radio-group[testId='select-type-notification-radio-group']"),
      ).not.toBeNull();
    });

    fireEvent(
      baseElement.querySelector("goa-radio-group[testId='select-type-notification-radio-group']"),
      new CustomEvent('_change', { detail: { value: 'CONTACT' } }),
    );

    await waitFor(() => {
      expect(baseElement.querySelector("goa-input[testId='address-notification-modal-input']")).not.toBeNull();
    });

    // No contact address has been entered, so saving should remain blocked.
    expect(baseElement.querySelector("goa-button[testId='form-save']").getAttribute('disabled')).toBe('true');

    fireEvent(
      baseElement.querySelector("goa-input[testId='address-notification-modal-input']"),
      new CustomEvent('_change', { detail: { value: 'alerts@gov.ab.ca' } }),
    );

    await waitFor(() => {
      expect(baseElement.querySelector("goa-button[testId='form-save']").getAttribute('disabled')).toBeNull();
    });

    fireEvent(
      baseElement.querySelector("goa-input[testId='address-notification-modal-input']"),
      new CustomEvent('_change', { detail: { value: '' } }),
    );

    await waitFor(() => {
      expect(baseElement.querySelector("goa-button[testId='form-save']").getAttribute('disabled')).toBe('true');
    });
  });

  it('creates a new notification type', async () => {
    const { baseElement } = renderNotificationTypes();
    const addBtn = baseElement.querySelector("goa-button[testId='add-notification']");
    fireEvent.click(addBtn);

    // fields
    const name = baseElement.querySelector("goa-input[testId='form-name']");
    const description = baseElement.querySelector("goa-textarea[testId='form-description']");
    const cancelBtn = baseElement.querySelector("goa-button[testId='form-cancel']");
    const saveBtn = baseElement.querySelector("goa-button[testId='form-save']");

    expect(name).toBeTruthy();
    expect(description).toBeTruthy();
    expect(cancelBtn).toBeTruthy();
    expect(saveBtn).toBeTruthy();

    // fill

    fireEvent(
      description,
      new CustomEvent('_change', {
        detail: { value: 'description' },
      }),
    );
    fireEvent.click(saveBtn);

    const actions = store.getActions();

    const saveAction = actions.find((action) => action.type === UPDATE_NOTIFICATION_TYPE);

    expect(saveAction).toBeTruthy();
  });

  it('add an event', async () => {
    const { baseElement } = renderNotificationTypes('/types/notificationId');
    const addBtn = baseElement.querySelector("goa-button[testId='add-event']");
    await waitFor(() => {
      fireEvent.click(addBtn);
    });

    // fields
    const eventDropDown = baseElement.querySelector('goa-dropdown');
    const cancelBtn = baseElement.querySelector("goa-button[testId='event-form-cancel']");
    const saveBtn = baseElement.querySelector("goa-button[testId='event-form-save']");

    expect(eventDropDown).toBeTruthy();
    expect(cancelBtn).toBeTruthy();
    expect(saveBtn).toBeTruthy();

    // fill
    fireEvent.click(baseElement.querySelector('goa-dropdown'));
    const el = baseElement.querySelector('goa-dropdown');
    fireEvent(
      el,
      new CustomEvent('_change', {
        detail: { name: 'foo:bar', value: 'foo:bar' },
      }),
    );

    fireEvent.click(saveBtn);

    const actions = store.getActions();

    const saveAction = actions.find((action) => action.type === UPDATE_NOTIFICATION_TYPE);
    expect(saveAction).toBeTruthy();
  });

  it('edit an event', async () => {
    const { getAllByTestId, baseElement } = renderNotificationTypes('/types/notificationId');
    const editBtn = getAllByTestId('edit-event')[0];
    await waitFor(() => {
      fireEvent.click(editBtn);
    });

    // fields
    const cancelBtn = baseElement.querySelector("goa-button[testId='template-form-close']");
    const saveBtn = baseElement.querySelector("goa-button[testId='template-form-save']");

    expect(cancelBtn).toBeTruthy();
    expect(saveBtn).toBeTruthy();

    // fill

    fireEvent.click(saveBtn);

    const actions = store.getActions();
    const saveAction = actions.find((action) => action.type === UPDATE_NOTIFICATION_TYPE);
    expect(saveAction).toBeTruthy();
  });

  it("opens an event's templates when linked to them", async () => {
    // Act
    const { getByTestId } = renderNotificationTypes(
      '/types/notificationId?template=notificationId%3Afile-service%3Afile-uploaded',
    );

    // Assert
    await waitFor(() => expect(getByTestId('template-editor-mock')).toHaveAttribute('data-open', 'true'));
    expect(getByTestId('template-editor-mock')).toHaveAttribute('data-event', 'file-service:file-uploaded');
  });

  it('opens no templates for a link to an event the type does not have', () => {
    // Act
    const { getByTestId } = renderNotificationTypes('/types/notificationId?template=notificationId%3Afile-service%3Agone');

    // Assert
    expect(getByTestId('template-editor-mock')).toHaveAttribute('data-open', 'false');
  });

  it('shows preview on open and lets the editor toggle it', async () => {
    const { getAllByTestId, getByTestId } = renderNotificationTypes('/types/notificationId');
    fireEvent.click(getAllByTestId('edit-event')[0]);
    await waitFor(() => expect(getByTestId('preview-visible-state')).toHaveTextContent('true'));

    fireEvent.click(getByTestId('preview-toggle-mock'));
    expect(getByTestId('preview-visible-state')).toHaveTextContent('false');
  });

  it('edit notification type should have title and subtitle field', async () => {
    const { getAllByTestId, queryByTestId } = renderNotificationTypes('/types/notificationId');
    const editBtn = getAllByTestId('edit-event')[0];
    await waitFor(() => {
      fireEvent.click(editBtn);
    });

    const titleField = queryByTestId('templated-editor-title');
    const subtitleField = queryByTestId('templated-editor-subtitle');
    expect(titleField).toBeTruthy();
    expect(subtitleField).toBeTruthy();
  });

  it('deletes an event', async () => {
    const { baseElement } = renderNotificationTypes('/types/notificationId');
    const deleteBtn = baseElement.querySelectorAll("goa-icon-button[testId='delete-event']")[0];

    fireEvent(deleteBtn, new CustomEvent('_click'));
    const confirmation = baseElement.querySelector('goa-modal');
    const actionContent = confirmation.querySelector("[slot='actions']");
    const deleteConfirm = actionContent.querySelector("[testid='delete-confirm']");
    expect(confirmation).not.toBeNull();

    fireEvent(deleteConfirm, new CustomEvent('_click'));

    const actions = store.getActions();
    const deleteAction = actions.find((action) => action.type === UPDATE_NOTIFICATION_TYPE);
    expect(deleteAction).toBeTruthy();
  });
});
