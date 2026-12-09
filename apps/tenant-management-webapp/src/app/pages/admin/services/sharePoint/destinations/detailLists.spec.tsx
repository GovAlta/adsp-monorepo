import React from 'react';
import { Provider } from 'react-redux';
import configureStore from 'redux-mock-store';
import { act, render } from '@testing-library/react';
import '@testing-library/jest-dom';
import { SESSION_INIT } from '@store/session/models';
import {
  fetchSharepointForms,
  lookUpSharepointName,
  setUpSharepointDestination,
  SharepointListReport,
  SharepointVerifyReport,
  updateSharepointDestination,
  verifySharepointDestination,
} from '@store/sharePoint/actions';
import { DestinationModal } from './destinationModal';
import { DestinationsView } from './destinationsView';
import { TestDestinationModal } from './testDestinationModal';
import { describeColumnStatus, manualSteps, VerifySetupModal } from './verifySetupModal';

const connection = { id: 'hr-site', name: 'HR site', entraTenantId: 't', clientId: 'c', siteId: 's' };
const destination = {
  id: 'household',
  name: 'Household',
  connectionId: 'hr-site',
  listId: 'list-1',
  fieldMappings: [{ source: 'applicant.firstName', target: 'FirstName' }],
  idempotencyFields: ['_adsp.key'],
};
const formDefinition = {
  id: 'housing',
  name: 'Housing benefit',
  sharepointConfigurationId: 'household',
  dataSchema: {
    type: 'object',
    properties: {
      applicant: { type: 'object', properties: { firstName: { type: 'string', title: 'First name' } } },
      proof: { type: 'string', format: 'file-urn' },
      householdMembers: {
        type: 'array',
        title: 'Household members',
        items: { type: 'object', properties: { name: { type: 'string' } } },
      },
    },
  },
};

const storeWith = (sharepoint: Record<string, unknown> = {}) =>
  configureStore([])({
    sharepoint: {
      connections: { 'hr-site': connection },
      destinations: { household: destination },
      credentialStatus: {},
      testResults: {},
      verifyResults: {},
      forms: [formDefinition],
      ...sharepoint,
    },
    session: SESSION_INIT,
  });

const fire = (element: Element, detail: Record<string, unknown>) =>
  act(() => {
    element.dispatchEvent(new CustomEvent('_change', { detail: { name: element.getAttribute('name'), ...detail } }));
  });
const click = (root: HTMLElement, testId: string) =>
  act(() => {
    root.querySelector(`goa-button[testid="${testId}"]`).dispatchEvent(new CustomEvent('_click'));
  });

describe('DestinationModal with detail lists', () => {
  const renderModal = (store = storeWith(), destinationId: string | undefined = 'household', onSave = jest.fn()) => ({
    onSave,
    modal: render(
      <Provider store={store}>
        <DestinationModal destinationId={destinationId} onCancel={jest.fn()} onSave={onSave} />
      </Provider>,
    ).baseElement,
  });

  it('generates the mappings, a detail list ready to create and the folder link from a form', () => {
    const { modal, onSave } = renderModal();

    fire(modal.querySelector('[name="generate-form"]'), { value: 'housing' });
    click(modal, 'generate-mappings');
    click(modal, 'destination-modal-save');

    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({
        fieldMappings: [
          {
            source: 'applicant.firstName',
            target: 'ApplicantFirstName',
            displayName: 'First name',
            columnType: 'text',
          },
          { source: 'proof', target: 'Proof', displayName: 'Proof', columnType: 'hyperlink' },
        ],
        folderLinkField: 'AdspFilesFolder',
        detailLists: [
          {
            listName: 'Household members',
            dataPath: 'householdMembers',
            parentRefField: 'ParentItemId',
            fieldMappings: [{ source: 'name', target: 'Name', displayName: 'Name', columnType: 'text' }],
          },
        ],
        idempotencyFields: ['_adsp.key'],
      }),
    );
  });

  it('saves a trimmed document library ID or name, whichever is chosen', () => {
    const { modal, onSave } = renderModal();
    const choose = (value: string) =>
      fire(modal.querySelector('goa-radio-group[testid="destination-library-choice"]'), { value });

    choose('id');
    fire(modal.querySelector('[name="destination-library-id"]'), { value: ' library-1 ' });
    click(modal, 'destination-modal-save');
    choose('name');
    fire(modal.querySelector('[name="destination-library-name"]'), { value: ' Applicant documents ' });
    click(modal, 'destination-modal-save');

    expect(onSave.mock.calls[0][0]).toMatchObject({ documentFilesLibraryId: 'library-1' });
    expect(onSave.mock.calls[0][0]).not.toHaveProperty('documentFilesLibraryName');
    expect(onSave.mock.calls[1][0]).toMatchObject({ documentFilesLibraryName: 'Applicant documents' });
    expect(onSave.mock.calls[1][0]).not.toHaveProperty('documentFilesLibraryId');
  });

  it('keeps what was typed for each library option until the destination is saved', () => {
    const { modal, onSave } = renderModal();
    const choose = (value: string) =>
      fire(modal.querySelector('goa-radio-group[testid="destination-library-choice"]'), { value });

    choose('id');
    fire(modal.querySelector('[name="destination-library-id"]'), { value: 'library-1' });
    choose('name');
    fire(modal.querySelector('[name="destination-library-name"]'), { value: 'Applicant documents' });
    choose('id');
    expect(modal.querySelector('[name="destination-library-id"]').getAttribute('value')).toBe('library-1');
    choose('name');
    expect(modal.querySelector('[name="destination-library-name"]').getAttribute('value')).toBe('Applicant documents');
    click(modal, 'destination-modal-save');

    expect(onSave.mock.calls[0][0]).toMatchObject({ documentFilesLibraryName: 'Applicant documents' });
    expect(onSave.mock.calls[0][0]).not.toHaveProperty('documentFilesLibraryId');
  });

  it("adds the submission PDF's mapping, and turns on row updates it needs, for a form that generates a PDF", () => {
    const store = storeWith({
      destinations: { household: { ...destination, idempotencyFields: [] } },
      forms: [
        {
          ...formDefinition,
          submissionPdfTemplate: 'submitted-form',
          dataSchema: { type: 'object', properties: { amount: { type: 'number' } } },
        },
      ],
    });
    const { modal, onSave } = renderModal(store);

    fire(modal.querySelector('[name="generate-form"]'), { value: 'housing' });
    click(modal, 'generate-mappings');
    click(modal, 'destination-modal-save');

    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({
        fieldMappings: expect.arrayContaining([
          {
            source: '_adsp.submissionPdf',
            target: 'SubmissionPdf',
            displayName: 'Submission PDF',
            columnType: 'hyperlink',
          },
        ]),
        idempotencyFields: ['_adsp.key'],
      }),
    );
  });

  it('lists forms linked to the destination first', () => {
    const store = storeWith({
      forms: [{ ...formDefinition, id: 'aaa', name: 'Another form', sharepointConfigurationId: null }, formDefinition],
    });
    const labels = Array.from(
      renderModal(store).modal.querySelectorAll('goa-dropdown[name="generate-form"] goa-dropdown-item'),
    ).map((item) => item.getAttribute('label'));
    expect(labels).toEqual(['Housing benefit (linked)', 'Another form']);
  });

  it('has one dropdown to choose or search for a form', () => {
    const { modal } = renderModal();

    const dropdown = modal.querySelector('goa-dropdown[name="generate-form"]');
    expect(dropdown.getAttribute('filterable')).toBe('true');
    expect(dropdown.getAttribute('placeholder')).toBe('Choose or search for a form');
  });

  it('uses forms already loaded instead of loading them again', () => {
    const store = storeWith();
    renderModal(store);
    expect(store.getActions()).not.toContainEqual(fetchSharepointForms());
  });

  it('loads the forms when they are not loaded yet', () => {
    const store = storeWith({ forms: undefined });
    renderModal(store);
    expect(store.getActions()).toContainEqual(fetchSharepointForms());
  });

  it('shows that forms are loading until they arrive', () => {
    const dropdown = renderModal(storeWith({ forms: undefined })).modal.querySelector(
      'goa-dropdown[name="generate-form"]',
    );
    expect(dropdown.getAttribute('placeholder')).toBe('Loading forms…');
    expect(dropdown.getAttribute('disabled')).toBe('true');
  });

  it('adds a detail list, keeps "Update existing rows" on and saves only complete mappings', () => {
    const { modal, onSave } = renderModal();

    click(modal, 'detail-list-add');
    expect(modal.querySelector('goa-checkbox[name="destination-updates-rows"]').getAttribute('disabled')).toBe('true');
    fire(modal.querySelector('[name="detail-0-name"]'), { value: ' Pets ' });
    fire(modal.querySelector('[name="detail-0-data-path"]'), { value: 'pets' });
    fire(modal.querySelector('[name="detail-0-mapping-source-0"]'), { value: 'name' });
    fire(modal.querySelector('[name="detail-0-mapping-target-0"]'), { value: 'PetName' });
    fire(modal.querySelector('[name="detail-0-mapping-type-0"]'), { value: 'multilineText' });
    click(modal, 'detail-0-mapping-add');
    click(modal, 'destination-modal-save');

    expect(onSave.mock.calls[0][0].detailLists).toEqual([
      {
        listName: 'Pets',
        dataPath: 'pets',
        parentRefField: 'ParentItemId',
        fieldMappings: [{ source: 'name', target: 'PetName', columnType: 'multilineText' }],
      },
    ]);
  });

  it('shows a detail list problem and does not save', () => {
    const { modal, onSave } = renderModal();

    click(modal, 'detail-list-add');
    click(modal, 'destination-modal-save');

    expect(onSave).not.toHaveBeenCalled();
    expect(
      Array.from(modal.querySelectorAll('goa-form-item')).some(
        (item) => item.getAttribute('error') === 'Enter the list name of each detail list chosen by name.',
      ),
    ).toBe(true);
  });

  it('scrolls to the first field with an error', () => {
    const original = Element.prototype.scrollIntoView;
    const scrolled: Element[] = [];
    Element.prototype.scrollIntoView = function (this: Element) {
      scrolled.push(this);
    };
    try {
      const { modal } = renderModal();

      click(modal, 'detail-list-add');
      click(modal, 'destination-modal-save');

      expect(scrolled).toHaveLength(1);
      expect(scrolled[0].getAttribute('error')).toBe('Enter the list name of each detail list chosen by name.');
    } finally {
      Element.prototype.scrollIntoView = original;
    }
  });

  it('keeps an existing detail list ID when generating again', () => {
    const store = storeWith({
      destinations: {
        household: {
          ...destination,
          detailLists: [
            { listId: 'members-list', dataPath: 'householdMembers', parentRefField: 'ParentItemId', fieldMappings: [] },
          ],
        },
      },
    });
    const { modal, onSave } = renderModal(store);

    fire(modal.querySelector('[name="generate-form"]'), { value: 'housing' });
    click(modal, 'generate-mappings');
    click(modal, 'destination-modal-save');

    expect(onSave.mock.calls[0][0].detailLists[0].listId).toBe('members-list');
    expect(onSave.mock.calls[0][0].detailLists[0]).not.toHaveProperty('listName');
  });

  describe('a detail list by ID or by name', () => {
    const addPets = (modal: HTMLElement) => {
      click(modal, 'detail-list-add');
      fire(modal.querySelector('[name="detail-0-data-path"]'), { value: 'pets' });
      fire(modal.querySelector('[name="detail-0-mapping-source-0"]'), { value: 'name' });
      fire(modal.querySelector('[name="detail-0-mapping-target-0"]'), { value: 'PetName' });
    };
    const choose = (modal: HTMLElement, value: string) =>
      fire(modal.querySelector('goa-radio-group[testid="detail-0-list-choice"]'), { value });
    const errorOf = (modal: HTMLElement) =>
      Array.from(modal.querySelectorAll('goa-form-item'))
        .map((item) => item.getAttribute('error'))
        .find(Boolean);
    const found = (listId: string, status = 'found') =>
      storeWith({ nameLookups: { 'hr-site|list|Pets': { loading: false, status, listId } } });

    it('saves only the chosen ID or name', () => {
      const { modal, onSave } = renderModal();
      addPets(modal);

      choose(modal, 'id');
      expect(modal.querySelector('[name="detail-0-name"]')).toBeNull();
      fire(modal.querySelector('[name="detail-0-list-id"]'), { value: ' pets-list ' });
      click(modal, 'destination-modal-save');
      choose(modal, 'name');
      expect(modal.querySelector('[name="detail-0-list-id"]')).toBeNull();
      fire(modal.querySelector('[name="detail-0-name"]'), { value: ' Pets ' });
      click(modal, 'destination-modal-save');

      expect(onSave.mock.calls[0][0].detailLists[0]).toMatchObject({ listId: 'pets-list' });
      expect(onSave.mock.calls[0][0].detailLists[0]).not.toHaveProperty('listName');
      expect(onSave.mock.calls[1][0].detailLists[0]).toMatchObject({ listName: 'Pets' });
      expect(onSave.mock.calls[1][0].detailLists[0]).not.toHaveProperty('listId');
    });

    it('keeps what was typed for each option until the destination is saved', () => {
      const { modal, onSave } = renderModal();
      addPets(modal);

      fire(modal.querySelector('[name="detail-0-name"]'), { value: 'Pets' });
      choose(modal, 'id');
      fire(modal.querySelector('[name="detail-0-list-id"]'), { value: 'pets-list' });
      choose(modal, 'name');
      expect(modal.querySelector('[name="detail-0-name"]').getAttribute('value')).toBe('Pets');
      choose(modal, 'id');
      expect(modal.querySelector('[name="detail-0-list-id"]').getAttribute('value')).toBe('pets-list');
      click(modal, 'destination-modal-save');

      expect(onSave.mock.calls[0][0].detailLists[0]).toEqual({
        listId: 'pets-list',
        dataPath: 'pets',
        parentRefField: 'ParentItemId',
        fieldMappings: [{ source: 'name', target: 'PetName' }],
      });
    });

    it('asks for the ID of a list chosen by ID', () => {
      const { modal, onSave } = renderModal();
      addPets(modal);

      choose(modal, 'id');
      click(modal, 'destination-modal-save');

      expect(onSave).not.toHaveBeenCalled();
      expect(errorOf(modal)).toBe('Enter the SharePoint list ID of each detail list chosen by ID.');
    });

    it('refuses the main list as a detail list', () => {
      const { modal, onSave } = renderModal();
      addPets(modal);

      choose(modal, 'id');
      fire(modal.querySelector('[name="detail-0-list-id"]'), { value: 'list-1' });
      click(modal, 'destination-modal-save');

      expect(onSave).not.toHaveBeenCalled();
      expect(errorOf(modal)).toBe(
        'A detail list uses the same SharePoint list as the main list or another detail list.',
      );
    });

    it('says what is missing instead of checking an empty name', () => {
      const store = storeWith();
      const { modal } = renderModal(store);
      addPets(modal);

      click(modal, 'detail-0-name-check');

      expect(modal.querySelector('[data-testid="detail-0-name-check-result"]')).toHaveTextContent(
        'Enter a name first.',
      );
      expect(store.getActions().map(({ type }) => type)).not.toContain(lookUpSharepointName('', '', 'list').type);
    });

    it('checks the name on the site', () => {
      const store = storeWith();
      const { modal } = renderModal(store);
      addPets(modal);

      fire(modal.querySelector('[name="detail-0-name"]'), { value: 'Pets' });
      click(modal, 'detail-0-name-check');

      expect(store.getActions()).toContainEqual(lookUpSharepointName('hr-site', 'Pets', 'list'));
    });

    it('uses the ID of a list found with the name, and saves it with the name', () => {
      const { modal, onSave } = renderModal(found('pets-list'));
      addPets(modal);

      fire(modal.querySelector('[name="detail-0-name"]'), { value: 'Pets' });
      click(modal, 'destination-modal-save');

      expect(modal.querySelector('[data-testid="detail-0-name-check-result"]')).toHaveTextContent(
        "Found the list 'Pets' on the site. It will be used.",
      );
      expect(onSave.mock.calls[0][0].detailLists[0]).toMatchObject({ listName: 'Pets', listId: 'pets-list' });
    });

    it('does not use a list found with the name that the destination already uses', () => {
      const { modal, onSave } = renderModal(found('list-1'));
      addPets(modal);

      fire(modal.querySelector('[name="detail-0-name"]'), { value: 'Pets' });
      click(modal, 'destination-modal-save');

      expect(modal.querySelector('[data-testid="detail-0-name-check-result"]')).toHaveTextContent(
        "'Pets' is a list this destination already uses. Choose another name.",
      );
      expect(onSave.mock.calls[0][0].detailLists[0]).not.toHaveProperty('listId');
    });

    it.each([
      ['notFound', 'No list has this name yet. Verify setup will create it.'],
      ['wrongKind', "'Pets' is a document library, not a list. Choose another name."],
    ])('says what a %s check means', (status, text) => {
      const { modal } = renderModal(found(undefined, status));
      addPets(modal);

      fire(modal.querySelector('[name="detail-0-name"]'), { value: 'Pets' });

      expect(modal.querySelector('[data-testid="detail-0-name-check-result"]')).toHaveTextContent(text);
    });
  });
});

describe('VerifySetupModal', () => {
  const report: SharepointVerifyReport = {
    ready: false,
    lists: [
      {
        kind: 'main',
        listId: 'list-1',
        status: 'ok',
        columns: [
          {
            name: 'AdspItemKey',
            displayName: 'AdspItemKey',
            purpose: 'key',
            expectedType: 'text',
            status: 'notIndexed',
          },
          {
            name: 'FirstName',
            displayName: 'First name',
            purpose: 'mapped',
            expectedType: 'text',
            status: 'missing',
            matchingName: 'First_x0020_Name',
          },
          {
            name: 'Income',
            displayName: 'Income',
            purpose: 'mapped',
            expectedType: 'number',
            status: 'wrongType',
            actualType: 'text',
          },
        ],
      },
      {
        kind: 'detail',
        listName: 'Pets',
        dataPath: 'pets',
        status: 'notCreated',
        columns: [
          {
            name: 'ParentItemId',
            displayName: 'ParentItemId',
            purpose: 'parent',
            expectedType: 'text',
            status: 'missing',
          },
          { name: 'PetName', displayName: 'PetName', purpose: 'mapped', status: 'missing' },
        ],
      },
    ],
  };

  const renderVerify = (verifyResults: Record<string, unknown>) => {
    const store = storeWith({ verifyResults: { household: verifyResults } });
    const modal = render(
      <Provider store={store}>
        <VerifySetupModal destination={destination} onClose={jest.fn()} />
      </Provider>,
    ).baseElement;
    return { store, modal };
  };

  it('verifies the destination when it opens', () => {
    const store = storeWith();
    render(
      <Provider store={store}>
        <VerifySetupModal destination={destination} onClose={jest.fn()} />
      </Provider>,
    );
    expect(store.getActions()).toContainEqual(verifySharepointDestination('household'));
  });

  it('does not start another check while a save is already verifying', () => {
    const { store } = renderVerify({ loading: true });
    expect(store.getActions()).not.toContainEqual(verifySharepointDestination('household'));
  });

  it('shows each list and column with its status', () => {
    const { modal } = renderVerify({ loading: false, report });

    expect(modal.querySelector('[data-testid="verify-list-0"]')).toHaveTextContent('Main list');
    expect(modal.querySelector('[data-testid="verify-list-0"]')).toHaveTextContent('Not indexed');
    expect(modal.querySelector('[data-testid="verify-list-0"]')).toHaveTextContent("internal name 'First_x0020_Name'");
    expect(modal.querySelector('[data-testid="verify-list-0"]')).toHaveTextContent(
      'Wrong type: it is Text, the mapping needs Number',
    );
    expect(modal.querySelector('[data-testid="verify-list-1"]')).toHaveTextContent('Detail list: Pets');
    expect(modal.querySelector('[data-testid="verify-list-1"]')).toHaveTextContent('Not created yet.');
  });

  it('sets up the required lists and columns', () => {
    const { store, modal } = renderVerify({ loading: false, report });

    click(modal, 'verify-setup-run');

    expect(store.getActions()).toContainEqual(setUpSharepointDestination('household'));
  });

  it.each([
    ['ok', 'Ready'],
    ['notFound', 'Not found on the site. Check the document library ID.'],
    ['notADocumentLibrary', 'This is a list, not a document library. Use the ID of a document library.'],
  ])('shows the document library status %s', (status, text) => {
    const { modal } = renderVerify({
      loading: false,
      report: { ready: status === 'ok', lists: [], documentLibrary: { libraryId: 'library-1', status } },
    });

    const library = modal.querySelector('[data-testid="verify-document-library"]');
    expect(library).toHaveTextContent('Document library');
    expect(library).toHaveTextContent(text);
  });

  it.each([
    ['notFound', 'Not found on the site. Check the document library ID.'],
    ['notADocumentLibrary', 'This is a list, not a document library. Use the ID of a document library.'],
  ])('says at the top that the document library is %s', (status, text) => {
    const { modal } = renderVerify({
      loading: false,
      report: { ...report, ready: false, documentLibrary: { libraryId: 'library-1', status } },
    });

    expect(modal.querySelector('goa-callout[testid="verify-setup-library"]')).toHaveTextContent(text);
  });

  it('shows no document library warning when the library is ready', () => {
    const { modal } = renderVerify({
      loading: false,
      report: { ready: true, lists: [], documentLibrary: { libraryId: 'library-1', status: 'ok' } },
    });

    expect(modal.querySelector('goa-callout[testid="verify-setup-library"]')).toBeNull();
  });

  it('has nothing to set up when the destination is ready', () => {
    const { modal } = renderVerify({ loading: false, report: { ready: true, lists: [] } });

    expect(modal.querySelector('goa-button[testid="verify-setup-run"]').getAttribute('disabled')).toBe('true');
    expect(modal.querySelector('goa-callout[testid="verify-setup-ready"]')).toBeInTheDocument();
  });

  it('lists what the site owner must do when the app cannot change lists or columns', () => {
    const setup = { createdLists: [], createdColumns: [], indexedColumns: [], failures: [], permissionDenied: true };
    const { modal } = renderVerify({ loading: false, report, setup });

    const manual = modal.querySelector('goa-callout[testid="verify-setup-manual"]');
    expect(manual).toHaveTextContent('Index the AdspItemKey column of the main list.');
    expect(manual).toHaveTextContent("Create a list named 'Pets' with these columns");
  });

  describe('a detail list by name', () => {
    const withDetailStatus = (status: SharepointListReport['status'], listId?: string): SharepointVerifyReport => ({
      ...report,
      lists: [report.lists[0], { ...report.lists[1], status, ...(listId ? { listId } : {}) }],
    });

    it('shows a list found by its name and offers setup to save its ID', () => {
      const { modal } = renderVerify({ loading: false, report: withDetailStatus('found', 'existing') });

      expect(modal.querySelector('[data-testid="verify-list-1"]')).toHaveTextContent(
        'Found on the site. Setup will use it, add any missing columns and save its ID.',
      );
      expect(modal.querySelector('goa-button[testid="verify-setup-run"]').getAttribute('disabled')).not.toBe('true');
    });

    it.each([
      ['notAList', "A document library has this name, so it can't be a detail list. Choose another name."],
      ['inUse', 'This name is of a list the destination already uses, so their rows would replace each other.'],
    ] as const)('explains a name it refuses: %s', (status, text) => {
      const { modal } = renderVerify({ loading: false, report: withDetailStatus(status) });

      expect(modal.querySelector('[data-testid="verify-list-1"]')).toHaveTextContent(text);
    });

    it('leaves a refused list out of the steps for the site owner', () => {
      expect(manualSteps(withDetailStatus('notAList')).join(' ')).not.toContain('Pets');
    });

    it('says setup used the existing list, and why it refused others', () => {
      const setup = {
        createdLists: [],
        foundLists: [{ index: 0, dataPath: 'pets', listName: 'Pets', listId: 'existing' }],
        createdColumns: [],
        indexedColumns: [],
        failures: [
          { name: 'Documents', errorCode: 'not-a-list' },
          { name: 'Household', errorCode: 'list-in-use' },
        ],
        permissionDenied: false,
      };
      const { modal } = renderVerify({ loading: false, report, setup });

      const done = modal.querySelector('goa-callout[testid="verify-setup-done"]');
      expect(done).toHaveTextContent("Used the existing list 'Pets'.");
      expect(done).toHaveTextContent("Documents: A document library has this name, so it can't be a detail list.");
      expect(done).toHaveTextContent('Household: This name is of a list the destination already uses');
    });
  });

  it('scrolls back to the top when a setup finishes', () => {
    const original = Element.prototype.scrollIntoView;
    const scrollIntoView = jest.fn();
    Element.prototype.scrollIntoView = scrollIntoView;
    try {
      const { modal } = renderVerify({ loading: false, report });

      click(modal, 'verify-setup-run');

      expect(scrollIntoView).toHaveBeenCalledWith({ block: 'start' });
    } finally {
      Element.prototype.scrollIntoView = original;
    }
  });

  it('summarises a finished setup and its failures', () => {
    const setup = {
      createdLists: [{ index: 0, dataPath: 'pets', listName: 'Pets', listId: 'l2' }],
      createdColumns: [{ listId: 'l2', name: 'PetName' }],
      indexedColumns: [{ listId: 'list-1', name: 'AdspItemKey' }],
      failures: [{ listId: 'list-1', name: 'First Name', errorCode: 'invalid-column-name' }],
      permissionDenied: false,
    };
    const { modal } = renderVerify({ loading: false, report, setup });

    const done = modal.querySelector('goa-callout[testid="verify-setup-done"]');
    expect(done).toHaveTextContent('Created 1 lists and 1 columns, and indexed 1 columns.');
    expect(done).toHaveTextContent('First Name: SharePoint cannot use this column name.');
  });

  it('names column types SharePoint does not map to a column type', () => {
    const column = {
      name: 'Proof',
      displayName: 'Proof',
      purpose: 'mapped' as const,
      expectedType: 'hyperlink' as const,
    };
    expect(describeColumnStatus({ ...column, status: 'wrongType' as const, actualType: 'other' })).toBe(
      'Wrong type: it is a Lookup, Person or other special column, the mapping needs Hyperlink',
    );
    expect(
      describeColumnStatus({
        ...column,
        expectedType: 'number' as const,
        status: 'wrongType' as const,
        actualType: 'unknown',
      }),
    ).toBe('Wrong type: it is of a type SharePoint does not report, the mapping needs Number');
  });

  it('builds the manual steps from the report', () => {
    expect(manualSteps(report)).toEqual([
      'Add FirstName (Text) to the main list.',
      'Index the AdspItemKey column of the main list.',
      "Create a list named 'Pets' with these columns: ParentItemId (Text, indexed), PetName (Text). Then enter its ID on the destination.",
    ]);
  });

  describe('a named document library not created yet', () => {
    const libraryReport = {
      ready: false,
      lists: [],
      documentLibrary: { libraryName: 'Applicant documents', status: 'notCreated' as const },
    };

    it('shows the library by name, offers setup and adds no warning banner', () => {
      const { modal } = renderVerify({ loading: false, report: libraryReport });

      expect(modal.querySelector('[data-testid="verify-document-library"]')).toHaveTextContent('Applicant documents');
      expect(modal.querySelector('[data-testid="verify-document-library"]')).toHaveTextContent('Not created yet.');
      expect(modal.querySelector('goa-button[testid="verify-setup-run"]')).not.toHaveAttribute('disabled');
      expect(modal.querySelector('goa-callout[testid="verify-setup-library"]')).toBeNull();
    });

    it('asks the site owner to create the library when the app cannot', () => {
      expect(manualSteps(libraryReport)).toEqual([
        "Create a document library named 'Applicant documents'. Then enter its ID as the document library ID on the destination.",
      ]);
    });

    it('says setup created the library', () => {
      const setup = {
        createdLists: [],
        createdLibrary: { libraryName: 'Applicant documents', libraryId: 'new-library' },
        createdColumns: [],
        indexedColumns: [],
        failures: [],
        permissionDenied: false,
      };
      const { modal } = renderVerify({ loading: false, report: libraryReport, setup });

      expect(modal.querySelector('goa-callout[testid="verify-setup-done"]')).toHaveTextContent(
        "Created the document library 'Applicant documents'.",
      );
    });
  });

  describe('a document library found or refused by its name', () => {
    const named = (status: 'found' | 'notADocumentLibrary') => ({
      ready: false,
      lists: [],
      documentLibrary: {
        libraryName: 'Applicant documents',
        ...(status === 'found' ? { libraryId: 'existing-library' } : {}),
        status,
      },
    });

    it('shows a library found by its name and offers setup to save it', () => {
      const { modal } = renderVerify({ loading: false, report: named('found') });

      expect(modal.querySelector('[data-testid="verify-document-library"]')).toHaveTextContent(
        'Found on the site. Setup will use it and save its ID.',
      );
      expect(modal.querySelector('goa-button[testid="verify-setup-run"]')).not.toHaveAttribute('disabled');
      expect(modal.querySelector('goa-callout[testid="verify-setup-library"]')).toBeNull();
    });

    it('explains that a list has the name, in the section and at the top', () => {
      const { modal } = renderVerify({ loading: false, report: named('notADocumentLibrary') });
      const text = "A list has this name, so it can't be the document library. Choose another name.";

      expect(modal.querySelector('[data-testid="verify-document-library"]')).toHaveTextContent(text);
      expect(modal.querySelector('goa-callout[testid="verify-setup-library"]')).toHaveTextContent(text);
    });

    it('says setup used the existing library', () => {
      const setup = {
        createdLists: [],
        foundLibrary: { libraryName: 'Applicant documents', libraryId: 'existing-library' },
        createdColumns: [],
        indexedColumns: [],
        failures: [],
        permissionDenied: false,
      };
      const { modal } = renderVerify({ loading: false, report: named('found'), setup });

      expect(modal.querySelector('goa-callout[testid="verify-setup-done"]')).toHaveTextContent(
        "Used the existing document library 'Applicant documents'.",
      );
    });

    it('explains a setup that refused a list with the library name', () => {
      const setup = {
        createdLists: [],
        createdColumns: [],
        indexedColumns: [],
        failures: [{ name: 'Applicant documents', errorCode: 'not-a-document-library' }],
        permissionDenied: false,
      };
      const { modal } = renderVerify({ loading: false, report: named('notADocumentLibrary'), setup });

      expect(modal.querySelector('goa-callout[testid="verify-setup-done"]')).toHaveTextContent(
        "Applicant documents: A list has this name, so it can't be the document library. Choose another name.",
      );
    });
  });
});

describe('DestinationsView verify setup', () => {
  it('starts loading forms for Generate as soon as the destinations tab opens', () => {
    const store = storeWith();
    render(
      <Provider store={store}>
        <DestinationsView />
      </Provider>,
    );
    expect(store.getActions()).toContainEqual(fetchSharepointForms());
  });

  it('opens Verify setup from a destination row', () => {
    const store = storeWith();
    const { baseElement } = render(
      <Provider store={store}>
        <DestinationsView />
      </Provider>,
    );

    act(() => {
      baseElement.querySelector('[testid="destination-verify-household"]').dispatchEvent(new CustomEvent('_click'));
    });

    expect(baseElement.querySelector('goa-modal[testid="verify-setup-modal"]')).toBeInTheDocument();
  });

  it('saves a destination and then verifies it', () => {
    const store = storeWith();
    const { baseElement } = render(
      <Provider store={store}>
        <DestinationsView />
      </Provider>,
    );

    act(() => {
      baseElement.querySelector('[testid="destination-edit-household"]').dispatchEvent(new CustomEvent('_click'));
    });
    click(baseElement, 'destination-modal-save');

    expect(store.getActions()).toContainEqual(updateSharepointDestination({ ...destination, enabled: true }, true));
    expect(baseElement.querySelector('goa-modal[testid="verify-setup-modal"]')).toBeInTheDocument();
  });
});

describe('TestDestinationModal with detail lists', () => {
  const withDetail = {
    ...destination,
    detailLists: [
      {
        listId: 'pets-list',
        listName: 'Pets',
        dataPath: 'pets',
        parentRefField: 'ParentItemId',
        fieldMappings: [{ source: 'name', target: 'PetName' }],
      },
    ],
  };

  const renderTest = (result: Record<string, unknown>) => {
    const { baseElement } = render(
      <Provider store={configureStore([])({ sharepoint: { testResults: { household: result } } })}>
        <TestDestinationModal destination={withDetail} onClose={jest.fn()} />
      </Provider>,
    );
    click(baseElement, 'test-destination-run');
    return baseElement;
  };

  it('starts the test data with one item for each detail list', () => {
    const { baseElement } = render(
      <Provider store={configureStore([])({ sharepoint: { testResults: {} } })}>
        <TestDestinationModal destination={withDetail} onClose={jest.fn()} />
      </Provider>,
    );
    expect(JSON.parse(baseElement.querySelector('goa-textarea').getAttribute('value'))).toEqual({
      applicant: { firstName: '' },
      pets: [{ name: '' }],
      _adsp: { key: 'test-1' },
    });
  });

  it('says how many detail rows were written', () => {
    const modal = renderTest({
      ok: true,
      outcome: 'created',
      detailRows: [{ listId: 'pets-list', rowIds: ['1', '2'] }],
    });
    expect(modal.querySelector('goa-callout[type="success"]')).toHaveTextContent('Pets: 2 rows written.');
  });

  it('says what happened to each detail list that was not fully updated', () => {
    const modal = renderTest({
      ok: false,
      errorCode: 'graph:invalidRequest',
      detailFailures: [
        { listId: 'pets-list', indexes: [1] },
        { listId: 'pets-list', indexes: [], oldRowsLeft: 2 },
      ],
    });
    const callout = modal.querySelector('goa-callout[type="emergency"]');
    expect(callout).toHaveTextContent('The main row was written, but some detail lists were not fully updated.');
    expect(callout).toHaveTextContent('Pets: item 2 was not written, so the rows from before are kept.');
    expect(callout).toHaveTextContent('Pets: the new rows were written, but 2 old rows could not be removed.');
  });
});
