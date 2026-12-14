import React from 'react';
import { Provider } from 'react-redux';
import configureStore from 'redux-mock-store';
import thunk from 'redux-thunk';
import { fireEvent, render, waitFor } from '@testing-library/react';

import { KeycloakApi } from '@store/config/models';

import AccessPage from './access';
import { useCoreSession } from './permissionCatalogue/useCoreSession';

jest.mock('./permissionCatalogue/useCoreSession', () => ({ useCoreSession: jest.fn() }));
const useCoreSessionMock = useCoreSession as jest.Mock;

jest.mock('@store/agent/actions', () => ({
  answerFromAccessGuide: (threadId: string, topic: string, context: Record<string, unknown>, content: unknown) => ({
    type: 'agent/ANSWER_FROM_ACCESS_GUIDE',
    threadId,
    topic,
    context,
    content,
  }),
  clearThread: (threadId: string) => ({ type: 'agent/CLEAR_THREAD', threadId }),
  connectAgent: () => ({ type: 'agent/CONNECT_AGENT' }),
  disconnectAgent: () => ({ type: 'agent/DISCONNECT_AGENT' }),
  resetThread: (threadId: string) => ({ type: 'agent/RESET_THREAD', threadId }),
  getAccessScope: () => async () => ({
    status: 'available',
    message: 'You can inspect the mock-realm realm in Development (read-only).',
    environment: { id: 'dev', label: 'Development', host: 'https://access.adsp-dev.gov.ab.ca', readOnly: true },
    realm: { id: 'mock-realm', kind: 'tenant' },
    readOnly: true,
  }),
  messageAgent: (threadId: string, context: Record<string, unknown>, content: unknown) => ({
    type: 'agent/MESSAGE_AGENT',
    threadId,
    context,
    content,
  }),
  startThread: (agent: string, threadId: string) => ({ type: 'agent/START_THREAD', agent, threadId }),
}));

describe('Access Page', () => {
  const mockKeycloak: KeycloakApi = {
    realm: 'mock-realm',
    clientId: '99',
    url: 'https://foo.bar',
  };

  const mockStore = configureStore([thunk]);

  beforeEach(() => {
    useCoreSessionMock.mockReturnValue({ session: null, checked: true, client: {} });
  });

  // jsdom has no scrollIntoView; the agent chat auto-scrolls after a delay that slow runners can reach.
  beforeAll(() => {
    Element.prototype.scrollIntoView = jest.fn();
  });

  const users = [
    { id: '1', enabled: true, emailVerified: true },
    { id: '2', enabled: true, emailVerified: true },
    { id: '3', enabled: false, emailVerified: false },
  ];

  const roles = {
    '1': { id: '1', name: 'file-service-admin', userIds: ['1', '2', '3'] },
    '2': { id: '2', name: 'admin', userIds: ['1', '2'] },
    '3': { id: '3', name: 'create-realm', userIds: ['1', '3', '4', '5'] },
    '4': { id: '4', name: 'something important', userIds: ['1', '3', '4', '5', '7'] },
    '5': { id: '5', name: 'security', userIds: ['1'] },
    '6': { id: '6', name: 'networking', userIds: ['2'] },
  };

  describe('Application registrations tab', () => {
    const renderPage = () =>
      render(
        <Provider
          store={mockStore({
            config: { keycloakApi: mockKeycloak, tenantApi: { host: 'foo' }, serviceUrls: {} },
            access: { users: {}, metrics: {}, roles: {} },
            user: { jwt: { token: '' } },
            session: { realm: 'acme', indicator: { show: false } },
          })}
        >
          <AccessPage />
        </Provider>,
      );
    const tabLabels = () =>
      Array.from(document.querySelectorAll('[role="tab"], .goa-tab, [data-testid]')).map((el) => el.textContent);

    it('shows the tab to a core admin who is not a tenant admin', () => {
      useCoreSessionMock.mockReturnValue({ session: { token: 't', roles: ['adsp-admin'] }, checked: true, client: {} });
      renderPage();
      expect(document.body.textContent).toContain('Application registrations');
    });

    it('hides the tab from a user who is neither a tenant admin nor a core admin', () => {
      renderPage();
      expect(document.body.textContent).not.toContain('Application registrations');
    });
  });

  it('binds the store user and role data', async () => {
    const store = mockStore({
      config: {
        keycloakApi: mockKeycloak,
        tenantApi: { host: 'foo' },
        serviceUrls: { tenantManagementWebApp: 'http://localhost' },
      },
      access: { users: {}, metrics: { users: 3, activeUsers: 2 }, roles },
      user: { jwt: { token: '' } },
      session: {
        realm: 'core',
        indicator: {
          show: false,
          message: 'loading',
        },
      },
    });

    render(
      <Provider store={store}>
        <AccessPage />
      </Provider>,
    );

    await waitFor(() => {
      const userCount = document.getElementById('user-count').innerHTML;
      expect(userCount).toBe(`${users.length}`);
      const roleCount = document.getElementById('role-count').innerHTML;
      expect(roleCount).toBe(`${Object.values(roles).length}`);
      const activeUserCount = document.getElementById('active-user-count').innerHTML;
      expect(activeUserCount).toBe('2');

      const roleInfoRows = document.querySelectorAll('#role-information tbody tr');
      expect(roleInfoRows.length).toBe(5);
    });
  });

  it('uses the keycloak realm within the store config', async () => {
    const store = mockStore({
      config: {
        keycloakApi: mockKeycloak,
        tenantApi: { host: 'foo' },
        serviceUrls: { tenantManagementWebApp: 'http://localhost' },
      },
      access: { users: {}, metrics: { users: 3, activeUsers: 2 }, roles },
      user: { jwt: { token: '' } },
      session: {
        realm: 'core',
        indicator: {
          show: false,
          message: 'loading',
        },
      },
    });

    const { queryByText } = render(
      <Provider store={store}>
        <AccessPage />
      </Provider>,
    );

    await waitFor(() => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const state: any = store.getState();

      const link = queryByText('Keycloak admin portal');
      expect(link).not.toBeNull();
      expect(link.getAttribute('href')).toEqual(`${mockKeycloak.url}/admin/${state.session.realm}/console`);
    });
  });

  it('connects the AI agent from its own tab and disconnects when leaving it', async () => {
    const store = mockStore({
      config: {
        keycloakApi: mockKeycloak,
        tenantApi: { host: 'foo' },
        serviceUrls: { tenantManagementWebApp: 'http://localhost' },
        featureFlags: { AccessServiceAI: true },
      },
      access: { users: {}, metrics: { users: 3, activeUsers: 2 }, roles },
      user: { jwt: { token: '' } },
      agent: {
        connected: false,
        threads: {},
        threadMessages: {},
        messages: {},
      },
      session: {
        realm: 'core',
        indicator: {
          show: false,
          message: 'loading',
        },
      },
    });

    const { getByTestId, queryByTestId } = render(
      <Provider store={store}>
        <AccessPage />
      </Provider>,
    );

    expect(queryByTestId('access-service-agent-chat')).toBeNull();
    fireEvent.click(getByTestId('access-ai-agent-tab-btn'));

    expect(getByTestId('access-service-agent-chat')).toBeTruthy();
    expect(store.getActions()).toEqual(
      expect.arrayContaining([
        { type: 'agent/CONNECT_AGENT' },
        expect.objectContaining({ type: 'agent/START_THREAD', agent: 'AccessServiceAgent' }),
      ]),
    );
    await waitFor(() => expect(getByTestId('access-scope-banner').getAttribute('data-status')).toBe('available'));
    expect(getByTestId('access-scope-realm').textContent).toBe('mock-realm');

    const sidePanel = getByTestId('access-agent-side-panel');
    expect(sidePanel.contains(getByTestId('access-scope-banner'))).toBe(true);
    expect(sidePanel.querySelector('#topic-select')).not.toBeNull();
    expect(sidePanel.querySelector('goa-details[heading="About the AI agent"]')).not.toBeNull();
    expect(sidePanel.contains(getByTestId('access-service-agent-chat'))).toBe(false);

    fireEvent.click(getByTestId('tab-btn-0'));

    expect(queryByTestId('access-service-agent-chat')).toBeNull();
    expect(store.getActions()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ type: 'agent/CLEAR_THREAD' }),
        { type: 'agent/DISCONNECT_AGENT' },
      ]),
    );
  });

  it('sends predefined questions in the current conversation instead of starting a new one', async () => {
    const store = mockStore({
      config: {
        keycloakApi: mockKeycloak,
        tenantApi: { host: 'foo' },
        serviceUrls: { tenantManagementWebApp: 'http://localhost' },
        featureFlags: { AccessServiceAI: true },
      },
      access: { users: {}, metrics: { users: 3, activeUsers: 2 }, roles },
      user: { jwt: { token: '' } },
      agent: {
        connected: true,
        threads: {},
        threadMessages: {},
        messages: {},
      },
      session: {
        realm: 'core',
        indicator: {
          show: false,
          message: 'loading',
        },
      },
    });

    const { getByTestId, getByText, container } = render(
      <Provider store={store}>
        <AccessPage />
      </Provider>,
    );

    fireEvent.click(getByTestId('access-ai-agent-tab-btn'));
    await waitFor(() => expect(getByTestId('access-scope-banner').getAttribute('data-status')).toBe('available'));
    fireEvent.change(container.querySelector('#topic-select'), { target: { value: 'environment-realm' } });
    fireEvent.click(getByText('My Realms'));
    fireEvent.click(getByText('Realm Details'));

    const actions = store.getActions();
    const startedThreads = actions.filter(({ type }) => type === 'agent/START_THREAD');
    const messages = actions.filter(({ type }) => type === 'agent/MESSAGE_AGENT');

    expect(startedThreads).toHaveLength(1);
    expect(messages).toHaveLength(2);
    expect(messages.map(({ threadId }) => threadId)).toEqual([startedThreads[0].threadId, startedThreads[0].threadId]);
    expect(messages[0]).toMatchObject({
      context: {
        agentContext: { context: 'environment-realm', subtopic: 'my-realms', agent: 'AccessServiceAgent' },
      },
      content: [{ type: 'text', text: 'Which realms can I inspect in this environment?' }],
    });
  });

  describe('Guide questions', () => {
    type RecordedAction = { type: string; threadId?: string };

    async function askGuideQuestion() {
      const store = mockStore({
        config: {
          keycloakApi: mockKeycloak,
          tenantApi: { host: 'foo' },
          serviceUrls: { tenantManagementWebApp: 'http://localhost' },
          featureFlags: { AccessServiceAI: true },
        },
        access: { users: {}, metrics: { users: 3, activeUsers: 2 }, roles },
        user: { jwt: { token: '' } },
        agent: { connected: true, threads: {}, threadMessages: {}, messages: {} },
        session: { realm: 'core', indicator: { show: false, message: 'loading' } },
      });
      const { getByTestId, getByText, container } = render(
        <Provider store={store}>
          <AccessPage />
        </Provider>,
      );
      fireEvent.click(getByTestId('access-ai-agent-tab-btn'));
      await waitFor(() => expect(getByTestId('access-scope-banner').getAttribute('data-status')).toBe('available'));
      fireEvent.change(container.querySelector('#topic-select') as Element, { target: { value: 'tokens' } });
      fireEvent.click(getByText('Token Expiry'));
      return store.getActions() as RecordedAction[];
    }

    it('answers a guide question from the Access Service guide in the current conversation', async () => {
      // Act
      const actions = await askGuideQuestion();

      // Assert
      const startedThread = actions.find(({ type }) => type === 'agent/START_THREAD');
      expect(actions).toContainEqual({
        type: 'agent/ANSWER_FROM_ACCESS_GUIDE',
        threadId: startedThread?.threadId,
        topic: 'token-expiry',
        context: { agentContext: { context: 'tokens', subtopic: 'token-expiry', agent: 'AccessServiceAgent' } },
        content: [{ type: 'text', text: 'Why is my token expiring too quickly? How do I adjust token lifetimes?' }],
      });
    });

    it('does not message the agent for a question the guide answers', async () => {
      // Act
      const actions = await askGuideQuestion();

      // Assert
      expect(actions).not.toContainEqual(expect.objectContaining({ type: 'agent/MESSAGE_AGENT' }));
    });
  });

  describe('New chat', () => {
    type RecordedAction = { type: string; threadId?: string };

    function createConversation(
      threadId: string,
      questionCount: number,
      replyStreaming: boolean,
      replyInterrupted: boolean,
      usage?: Record<string, unknown>,
    ) {
      const messageIds: string[] = [];
      const messages: Record<string, unknown> = {};
      for (let index = 1; index <= questionCount; index++) {
        const last = index === questionCount;
        messageIds.push(`question-${index}`, `reply-${index}`);
        messages[`question-${index}`] = {
          id: `question-${index}`,
          threadId,
          from: 'user',
          content: [{ type: 'text', text: `Question ${index}` }],
        };
        messages[`reply-${index}`] = {
          id: `reply-${index}`,
          threadId,
          from: 'agent',
          content: last ? 'Earlier answer' : `Answer ${index}`,
          streaming: last && replyStreaming,
          ...(last && replyInterrupted ? { interrupted: true } : {}),
          ...(last && usage ? { usage } : {}),
          toolCalls: [],
        };
      }
      return { threadMessages: { [threadId]: messageIds }, messages };
    }

    // Puts finished questions and replies in the first thread the page starts. The state is derived from the actions
    // recorded so far and cached per action count, so the store returns the same snapshot until something is dispatched.
    function createChatStore({
      replyStreaming = false,
      replyInterrupted = false,
      questionCount = 1,
      conversationStatus = undefined as Record<string, unknown> | undefined,
      usage = undefined as Record<string, unknown> | undefined,
    } = {}) {
      let cached: { actionCount: number; state: unknown } | undefined;
      return mockStore((actions: RecordedAction[]) => {
        if (cached?.actionCount === actions.length) {
          return cached.state;
        }

        const firstThreadId = actions.find(({ type }) => type === 'agent/START_THREAD')?.threadId;
        const conversation = firstThreadId
          ? createConversation(firstThreadId, questionCount, replyStreaming, replyInterrupted, usage)
          : { threadMessages: {}, messages: {} };
        const state = {
          config: {
            keycloakApi: mockKeycloak,
            tenantApi: { host: 'foo' },
            serviceUrls: { tenantManagementWebApp: 'http://localhost' },
            featureFlags: { AccessServiceAI: true },
          },
          access: { users: {}, metrics: { users: 3, activeUsers: 2 }, roles },
          user: { jwt: { token: '' } },
          agent: {
            connected: true,
            threads: {},
            ...conversation,
            conversationStatus: firstThreadId && conversationStatus ? { [firstThreadId]: conversationStatus } : {},
          },
          session: { realm: 'core', indicator: { show: false, message: 'loading' } },
        };
        cached = { actionCount: actions.length, state };
        return state;
      });
    }

    function click(container: HTMLElement, testId: string) {
      fireEvent(container.querySelector(`[testid="${testId}"]`) as Element, new CustomEvent('_click'));
    }

    async function openAgentTab(store: ReturnType<typeof createChatStore>) {
      const rendered = render(
        <Provider store={store}>
          <AccessPage />
        </Provider>,
      );
      fireEvent.click(rendered.getByTestId('access-ai-agent-tab-btn'));
      await waitFor(() => expect(rendered.getByText('Earlier answer')).toBeTruthy());
      return rendered;
    }

    it('resets the old thread, starts a new one and clears the chat', async () => {
      const store = createChatStore();
      const { container, queryByText } = await openAgentTab(store);
      const firstThreadId = (store.getActions() as RecordedAction[]).find(
        ({ type }) => type === 'agent/START_THREAD',
      )?.threadId;

      click(container, 'access-agent-new-chat');
      click(container, 'access-agent-new-chat-confirm');

      const actions = store.getActions() as RecordedAction[];
      expect(actions).toContainEqual({ type: 'agent/RESET_THREAD', threadId: firstThreadId });
      const startedThreads = actions
        .filter(({ type }) => type === 'agent/START_THREAD')
        .map(({ threadId }) => threadId);
      expect(startedThreads).toHaveLength(2);
      expect(startedThreads[1]).not.toBe(firstThreadId);
      await waitFor(() => expect(queryByText('Earlier answer')).toBeNull());
      expect(container.querySelector('goa-button[testid="access-agent-new-chat"]')?.getAttribute('disabled')).toBe(
        'true',
      );
    });

    it('warns that the reply in progress will be discarded', async () => {
      const { container } = await openAgentTab(createChatStore({ replyStreaming: true }));

      click(container, 'access-agent-new-chat');

      expect(container.querySelector('goa-modal')?.textContent).toContain('The reply in progress will be discarded.');
    });

    it('does not warn about a reply in progress when the reply was cut off by a reconnect', async () => {
      const { container } = await openAgentTab(createChatStore({ replyInterrupted: true }));

      click(container, 'access-agent-new-chat');

      expect(container.querySelector('goa-modal')?.textContent).not.toContain(
        'The reply in progress will be discarded.',
      );
    });

    it('gives an information notice once earlier messages are summarised', async () => {
      const store = createChatStore({
        conversationStatus: {
          contextTokens: 14000,
          contextWindowTokens: 256000,
          state: 'notice',
          reason: 'summarised',
        },
      });

      const { container } = await openAgentTab(store);

      const callout = container.querySelector('[testid="access-agent-conversation-status"]');
      expect(callout?.getAttribute('heading')).toBe('Earlier messages summarised');
      expect(callout?.getAttribute('type')).toBe('information');
      expect(callout?.textContent).toContain('Details from early in the chat may be missed.');
    });

    it('warns once the conversation is close to the assistant’s limit', async () => {
      const store = createChatStore({
        conversationStatus: {
          contextTokens: 180200,
          contextWindowTokens: 256000,
          state: 'warning',
          reason: 'near-context-limit',
        },
      });

      const { container } = await openAgentTab(store);

      const callout = container.querySelector('[testid="access-agent-conversation-status"]');
      expect(callout?.getAttribute('heading')).toBe('Close to the assistant’s limit');
      expect(callout?.getAttribute('type')).toBe('important');
    });

    it('says nothing about the conversation while agent-service reports it is fine', async () => {
      const store = createChatStore({
        questionCount: 12,
        conversationStatus: { contextTokens: 31000, contextWindowTokens: 256000, state: 'ok' },
      });

      const { container } = await openAgentTab(store);

      expect(container.querySelector('[testid="access-agent-conversation-status"]')).toBeNull();
    });

    it('shows how much of the context window the conversation takes up', async () => {
      const usage = {
        contextTokens: 36000,
        contextWindowTokens: 256000,
        totalTokens: 111000,
        outputTokens: 1400,
        modelCalls: 3,
      };
      const store = createChatStore({
        usage,
        conversationStatus: { contextTokens: 36000, contextWindowTokens: 256000, state: 'ok' },
      });

      const { getByTestId } = await openAgentTab(store);

      expect(getByTestId('access-agent-conversation-meter').textContent).toContain('36k of 256k tokens');
      expect(getByTestId('access-agent-conversation-meter').textContent).toContain(
        'Last answer: about 111k tokens across 3 model calls',
      );
    });

    it('shows what each finished answer used', async () => {
      const usage = {
        contextTokens: 36000,
        contextWindowTokens: 256000,
        totalTokens: 111000,
        outputTokens: 1400,
        modelCalls: 3,
      };

      const { getByTestId } = await openAgentTab(createChatStore({ usage }));

      expect(getByTestId('agent-message-usage').textContent).toBe('About 111k tokens · 3 model calls');
    });

    it('does nothing until the user confirms', async () => {
      const store = createChatStore();
      const { container, getByText } = await openAgentTab(store);

      click(container, 'access-agent-new-chat');
      click(container, 'access-agent-new-chat-cancel');

      expect(store.getActions()).not.toContainEqual(expect.objectContaining({ type: 'agent/RESET_THREAD' }));
      expect(getByText('Earlier answer')).toBeTruthy();
    });

    describe('predefined questions after agent-service reports on the conversation', () => {
      const CONTEXT = { contextTokens: 61000, contextWindowTokens: 256000 };
      const LONG_CONVERSATION = { ...CONTEXT, state: 'notice', reason: 'long-conversation' };
      const NEAR_LIMIT = { ...CONTEXT, state: 'warning', reason: 'near-context-limit' };
      const FINE = { ...CONTEXT, state: 'ok' };

      async function askPredefinedQuestion(conversationStatus: Record<string, unknown>, topic: string, label: string) {
        const store = createChatStore({ conversationStatus });
        const { container, getByText } = await openAgentTab(store);
        const firstThreadId = (store.getActions() as RecordedAction[]).find(
          ({ type }) => type === 'agent/START_THREAD',
        )?.threadId;

        fireEvent.change(container.querySelector('#topic-select') as Element, { target: { value: topic } });
        fireEvent.click(getByText(label));

        const actions = store.getActions() as RecordedAction[];
        const askedIndex = actions.findIndex(({ type }) =>
          ['agent/MESSAGE_AGENT', 'agent/ANSWER_FROM_ACCESS_GUIDE'].includes(type),
        );
        return {
          firstThreadId,
          actions,
          asked: actions[askedIndex],
          actionsBeforeAsking: actions.slice(0, askedIndex),
        };
      }

      it.each([
        ['a long-conversation notice', LONG_CONVERSATION],
        ['a near-limit warning', NEAR_LIMIT],
      ])('asks a predefined question in a new chat after %s', async (_description, conversationStatus) => {
        // Act
        const { firstThreadId, asked } = await askPredefinedQuestion(
          conversationStatus,
          'environment-realm',
          'My Realms',
        );

        // Assert
        expect(asked.threadId).not.toBe(firstThreadId);
      });

      it('resets the long conversation when a predefined question starts a new chat', async () => {
        // Act
        const { firstThreadId, actions } = await askPredefinedQuestion(
          LONG_CONVERSATION,
          'environment-realm',
          'My Realms',
        );

        // Assert
        expect(actions).toContainEqual({ type: 'agent/RESET_THREAD', threadId: firstThreadId });
      });

      it('starts the new thread before the predefined question is sent to it', async () => {
        // Act
        const { asked, actionsBeforeAsking } = await askPredefinedQuestion(
          LONG_CONVERSATION,
          'environment-realm',
          'My Realms',
        );

        // Assert
        expect(actionsBeforeAsking).toContainEqual({
          type: 'agent/START_THREAD',
          agent: 'AccessServiceAgent',
          threadId: asked.threadId,
        });
      });

      it('answers a guide question in a new chat after a long-conversation notice', async () => {
        // Act
        const { firstThreadId, asked } = await askPredefinedQuestion(LONG_CONVERSATION, 'tokens', 'Token Expiry');

        // Assert
        expect(asked).toMatchObject({ type: 'agent/ANSWER_FROM_ACCESS_GUIDE', topic: 'token-expiry' });
        expect(asked.threadId).not.toBe(firstThreadId);
      });

      it('continues the conversation for a predefined question while agent-service reports it is fine', async () => {
        // Act
        const { firstThreadId, asked } = await askPredefinedQuestion(FINE, 'environment-realm', 'My Realms');

        // Assert
        expect(asked.threadId).toBe(firstThreadId);
      });

      it('does not reset the conversation for a predefined question while agent-service reports it is fine', async () => {
        // Act
        const { actions } = await askPredefinedQuestion(FINE, 'environment-realm', 'My Realms');

        // Assert
        expect(actions).not.toContainEqual(expect.objectContaining({ type: 'agent/RESET_THREAD' }));
      });
    });
  });

  it('hides the AI agent tab by default when AccessServiceAI is not enabled', () => {
    const store = mockStore({
      config: {
        keycloakApi: mockKeycloak,
        tenantApi: { host: 'foo' },
        serviceUrls: { tenantManagementWebApp: 'http://localhost' },
      },
      access: { users: {}, metrics: { users: 3, activeUsers: 2 }, roles },
      user: { jwt: { token: '' } },
      agent: {
        connected: false,
        threads: {},
        threadMessages: {},
        messages: {},
      },
      session: {
        realm: 'core',
        indicator: {
          show: false,
          message: 'loading',
        },
      },
    });

    const { queryByTestId } = render(
      <Provider store={store}>
        <AccessPage />
      </Provider>,
    );

    expect(queryByTestId('access-ai-agent-tab-btn')).toBeNull();
    expect(queryByTestId('access-service-agent-chat')).toBeNull();
  });

  describe('Application registrations tab', () => {
    const renderPage = (resourceAccess?: Record<string, { roles: string[] }>) =>
      render(
        <Provider
          store={mockStore({
            config: { keycloakApi: mockKeycloak, tenantApi: { host: 'foo' }, serviceUrls: {}, featureFlags: {} },
            access: { users: {}, metrics: {}, roles: {} },
            user: { jwt: { token: '' } },
            session: { realm: 'mock-realm', indicator: { show: false }, resourceAccess },
            tenant: { realm: 'mock-realm' },
          })}
        >
          <AccessPage />
        </Provider>,
      );

    it('is shown for a user with the tenant-admin role of the tenant service', () => {
      const { queryByTestId } = renderPage({ 'urn:ads:platform:tenant-service': { roles: ['tenant-admin'] } });

      expect(queryByTestId('application-registrations-tab-btn')).not.toBeNull();
    });

    it('is hidden for a user without the tenant-admin role', () => {
      const { queryByTestId } = renderPage({ 'urn:ads:platform:file-service': { roles: ['tenant-admin'] } });

      expect(queryByTestId('application-registrations-tab-btn')).toBeNull();
    });
  });

  describe('Permission Catalogue tab', () => {
    const renderPage = () =>
      render(
        <Provider
          store={mockStore({
            config: { keycloakApi: mockKeycloak, tenantApi: { host: 'foo' }, serviceUrls: {}, featureFlags: {} },
            access: { users: {}, metrics: {}, roles: {} },
            user: { jwt: { token: '' } },
            session: { realm: 'core', indicator: { show: false } },
            tenant: { realm: 'mock-realm' },
          })}
        >
          <AccessPage />
        </Provider>,
      );
    const session = (roles: string[]) => ({ token: 't', roles, userId: 'u', userName: 'U' });

    it('is shown for a core session with the adsp-admin role', () => {
      useCoreSessionMock.mockReturnValue({ session: session(['adsp-admin']), checked: true, client: {} });

      expect(renderPage().queryByTestId('permission-catalogue-tab-btn')).not.toBeNull();
    });

    it('is hidden without a core session', () => {
      expect(renderPage().queryByTestId('permission-catalogue-tab-btn')).toBeNull();
    });

    it('is hidden for a core session without the adsp-admin role', () => {
      useCoreSessionMock.mockReturnValue({ session: session(['offline_access']), checked: true, client: {} });

      expect(renderPage().queryByTestId('permission-catalogue-tab-btn')).toBeNull();
    });
  });
});
