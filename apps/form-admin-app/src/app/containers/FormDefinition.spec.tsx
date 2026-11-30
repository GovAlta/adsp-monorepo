import { fireEvent, render } from '@testing-library/react';
import { Provider } from 'react-redux';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import configureStore from 'redux-mock-store';
import { FormDefinition } from './FormDefinition';

jest.mock('../state', () => {
  const actual = jest.requireActual('../state');
  return {
    ...actual,
    selectDefinition: jest.fn((payload) => ({ type: 'form/select-definition', payload })),
    connectStream: jest.fn((payload) => ({ type: 'comment/connect-stream', payload })),
  };
});

jest.mock('./Responses', () => ({ Responses: () => <div data-testid="responses" /> }));
jest.mock('./ResponseDetails', () => ({ ResponseDetails: () => <div data-testid="response-details" /> }));
jest.mock('./FormDefinitionOverview', () => ({ FormDefinitionOverview: () => <div data-testid="configuration" /> }));
jest.mock('./AccessRequests', () => ({ AccessRequests: () => <div data-testid="access-requests" /> }));
jest.mock('./AccessRequestDetails', () => ({ AccessRequestDetails: () => <div data-testid="access-request" /> }));

const mockNavigate = jest.fn();
jest.mock('react-router-dom', () => ({
  ...jest.requireActual('react-router-dom'),
  useNavigate: () => mockNavigate,
}));

const mockStore = configureStore();
const definitionId = 'affordability';

const state = {
  form: {
    busy: { initializing: false, loading: false, findPdf: false, executing: false, exporting: false },
    definitions: {
      [definitionId]: { id: definitionId, name: 'Affordability Example', submissionRecords: true },
    },
    selectedDefinition: definitionId,
  },
};

const renderDefinition = (path: string, store = mockStore(state)) =>
  render(
    <Provider store={store}>
      <MemoryRouter initialEntries={[`/definitions/${definitionId}${path}`]}>
        <Routes>
          <Route path="/definitions/:definitionId/*" element={<FormDefinition />} />
        </Routes>
      </MemoryRouter>
    </Provider>,
  );

const supportTopicState = {
  form: {
    ...state.form,
    definitions: { [definitionId]: { ...state.form.definitions[definitionId], supportTopic: true } },
  },
};

describe('FormDefinition', () => {
  it('should connect to live messages on a response opened directly', () => {
    const store = mockStore(supportTopicState);
    renderDefinition('/responses/form-1', store);

    expect(store.getActions()).toContainEqual({
      type: 'comment/connect-stream',
      payload: { stream: 'form-questions-updates', typeId: 'form-questions' },
    });
  });

  it('should not connect to live messages for a definition without a support topic', () => {
    const store = mockStore(state);
    renderDefinition('/responses/form-1', store);

    expect(store.getActions().map(({ type }) => type)).not.toContain('comment/connect-stream');
  });

  it('should show the name of the selected definition in the page header', () => {
    const { getByTestId } = renderDefinition('/responses');

    expect(getByTestId('definition-heading').textContent).toBe('Form Definition: Affordability Example');
  });

  it('should show the responses list by default', () => {
    const { getByTestId } = renderDefinition('');

    expect(getByTestId('responses')).toBeTruthy();
  });

  it('should show the response details for a selected response', () => {
    const { getByTestId } = renderDefinition('/responses/form-1');

    expect(getByTestId('response-details')).toBeTruthy();
  });

  it('should show the configuration page for the configuration route', () => {
    const { getByTestId } = renderDefinition('/configuration');

    expect(getByTestId('configuration')).toBeTruthy();
  });

  it('should redirect the previous overview route to configuration', () => {
    const { getByTestId } = renderDefinition('/overview');

    expect(getByTestId('configuration')).toBeTruthy();
  });

  it('should redirect the previous forms route to responses', () => {
    const { getByTestId } = renderDefinition('/forms');

    expect(getByTestId('responses')).toBeTruthy();
  });

  it('should redirect a previous form link to the response details', () => {
    const { getByTestId } = renderDefinition('/forms/form-1');

    expect(getByTestId('response-details')).toBeTruthy();
  });

  it('should redirect the previous submissions route to responses', () => {
    const { getByTestId } = renderDefinition('/submissions');

    expect(getByTestId('responses')).toBeTruthy();
  });

  describe('access requests', () => {
    const accessRequestState = {
      form: {
        ...state.form,
        definitions: {
          [definitionId]: { ...state.form.definitions[definitionId], registration: { enabled: true } },
        },
      },
    };
    const tabs = (baseElement: HTMLElement) => baseElement.querySelector("goa-tabs[testId='definition-tabs']");

    beforeEach(() => mockNavigate.mockReset());

    it('should show the responses and access requests tabs, with responses selected by default', () => {
      const { baseElement, getByTestId } = renderDefinition('', mockStore(accessRequestState));

      expect(tabs(baseElement).getAttribute('initialtab')).toBe('1');
      expect(Array.from(baseElement.querySelectorAll('goa-tab')).map((tab) => tab.getAttribute('heading'))).toEqual([
        'Responses',
        'Access requests',
      ]);
      expect(getByTestId('responses')).toBeTruthy();
    });

    it('should show the access requests and the selected request', () => {
      const store = mockStore(accessRequestState);

      expect(renderDefinition('/access-requests', store).getByTestId('access-requests')).toBeTruthy();
      expect(renderDefinition('/access-requests/request-1', store).getByTestId('access-request')).toBeTruthy();
    });

    it('should select the access requests tab on its page and switch pages from the tabs', () => {
      const { baseElement } = renderDefinition('/access-requests', mockStore(accessRequestState));

      expect(tabs(baseElement).getAttribute('initialtab')).toBe('2');
      fireEvent(tabs(baseElement), new CustomEvent('_change', { detail: { tab: 1 } }));

      expect(mockNavigate).toHaveBeenCalledWith(`/definitions/${definitionId}/responses`);
    });

    it('should not show tabs on the configuration page', () => {
      const { baseElement } = renderDefinition('/configuration', mockStore(accessRequestState));

      expect(tabs(baseElement)).toBeNull();
    });

    it('should not redirect while the previous definition is still selected', () => {
      const store = mockStore({
        form: {
          ...accessRequestState.form,
          definitions: { other: { id: 'other', name: 'Other' } },
          selectedDefinition: 'other',
        },
      });
      const { queryByTestId } = renderDefinition('/access-requests', store);

      expect(queryByTestId('definition-heading')).toBeNull();
      expect(queryByTestId('responses')).toBeNull();
    });

    it('should keep the layout without tabs or access requests for a form that does not accept them', () => {
      const { baseElement, getByTestId } = renderDefinition('/access-requests');

      expect(tabs(baseElement)).toBeNull();
      expect(getByTestId('responses')).toBeTruthy();
    });
  });
});
