import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { emptyCatalogue, SaveCatalogueResult, StoredCatalogue } from '@core-services/permission-catalogue';
import { formCatalogue } from '@core-services/permission-catalogue/testing';
import { TemporaryNotification } from '@abgov/ui-components-common';
import { CoreSessionExpiredError } from '@lib/coreSession';
import { Provider } from 'react-redux';
import configureStore from 'redux-mock-store';
import { CatalogueConflictError, CatalogueValidationError, PermissionCatalogueApi } from './permissionCatalogueApi';
import { PermissionCatalogueTab } from './PermissionCatalogueTab';

const goaElement = (testId: string) =>
  document.querySelector(`[testid="${testId}"], [data-testid="${testId}"]`) as Element;
const change = (testId: string, value: string) =>
  fireEvent(goaElement(testId), new CustomEvent('_change', { detail: { name: testId, value } }));
const rows = () => document.querySelectorAll('[data-testid^="permission-row-"]');
const click = (testId: string) => fireEvent(goaElement(testId), new CustomEvent('_click'));
const fieldError = (testId: string) => goaElement(testId).closest('goa-form-item')?.getAttribute('error');
const store = configureStore([])({ session: { indicator: { show: false } } });
const renderTab = (api: PermissionCatalogueApi, onSignIn?: () => void) =>
  render(
    <Provider store={store}>
      <PermissionCatalogueTab api={api} onSignIn={onSignIn} />
    </Provider>,
  );

const stored = (overrides: Partial<StoredCatalogue> = {}): StoredCatalogue => ({
  revision: 4,
  lastUpdated: '2026-12-10T16:20:00.123Z',
  activeRevision: 4,
  catalogue: formCatalogue(),
  ...overrides,
});

const createApi = (): jest.Mocked<PermissionCatalogueApi> => ({
  get: jest.fn().mockResolvedValue(stored()),
  save: jest.fn(),
});

describe('PermissionCatalogueTab', () => {
  it('shows a row for each permission', async () => {
    renderTab(createApi());

    await waitFor(() => expect(rows()).toHaveLength(23));
    expect(screen.getByTestId('permission-row-formSubmission.setDisposition').textContent).toContain(
      'POST /form/v1/forms/:formId/submissions/:submissionId',
    );
  });

  it('gives every group table the same column widths', async () => {
    renderTab(createApi());
    await waitFor(() => expect(rows()).toHaveLength(23));

    const widths = Array.from(document.querySelectorAll('table colgroup')).map((colgroup) =>
      Array.from(colgroup.querySelectorAll('col')).map((col) => (col as HTMLElement).style.width),
    );
    expect(widths).toHaveLength(5);
    expect(new Set(widths.map((value) => value.join(','))).size).toBe(1);
    expect(widths[0]).toHaveLength(5);
  });

  it('shows the row actions as labelled icon buttons', async () => {
    renderTab(createApi());
    await waitFor(() => expect(rows()).toHaveLength(23));

    expect(goaElement('permission-edit-form.read').tagName).toBe('GOA-ICON-BUTTON');
    expect(goaElement('permission-edit-form.read').getAttribute('arialabel')).toBe('Edit form.read');
    expect(goaElement('permission-delete-form.read').getAttribute('arialabel')).toBe('Delete form.read');
    expect(goaElement('group-edit-forms').getAttribute('arialabel')).toBe('Edit group Forms');
  });

  it('renders a notification control so save messages are shown', async () => {
    renderTab(createApi());
    await waitFor(() => expect(rows()).toHaveLength(23));

    expect(goaElement('permission-catalogue-notifications')).toBeTruthy();
  });

  it('filters the rows by the search', async () => {
    renderTab(createApi());
    await waitFor(() => expect(rows()).toHaveLength(23));

    change('permission-search', 'disposition');

    await waitFor(() => expect(rows()).toHaveLength(1));
  });

  it('filters the rows by service', async () => {
    const api = createApi();
    const catalogue = formCatalogue();
    catalogue.groups.push({ id: 'files', service: 'urn:ads:platform:file-service', name: 'Files' });
    catalogue.permissions.push({
      id: 'file.upload',
      name: 'Upload files',
      description: 'Upload new files.',
      service: 'urn:ads:platform:file-service',
      group: 'files',
      endpoints: [{ method: 'POST', path: '/file/v1/files' }],
    });
    api.get.mockResolvedValueOnce(stored({ catalogue }));
    renderTab(api);
    await waitFor(() => expect(rows()).toHaveLength(24));

    change('permission-service-filter', 'urn:ads:platform:file-service');

    await waitFor(() => expect(rows()).toHaveLength(1));
  });

  describe('group sections', () => {
    const groupSection = (id: string) => goaElement(`permission-group-urn:ads:platform:form-service-${id}`);
    const openGroups = () =>
      Array.from(document.querySelectorAll('goa-accordion[open="true"]')).map((element) =>
        element.getAttribute('heading'),
      );
    const toggle = (id: string, open: boolean) =>
      fireEvent(groupSection(id), new CustomEvent('_change', { detail: { open } }));

    it('shows each group as a collapsed section with its permission count', async () => {
      renderTab(createApi());
      await waitFor(() => expect(rows()).toHaveLength(23));

      const count = formCatalogue().permissions.filter(({ group }) => group === 'submissions').length;
      expect(groupSection('submissions').tagName).toBe('GOA-ACCORDION');
      expect(groupSection('submissions').getAttribute('heading')).toBe('Submissions');
      expect(groupSection('submissions').getAttribute('secondarytext')).toBe(`${count} permissions`);
      expect(openGroups()).toEqual([]);
    });

    it('keeps a group open after the admin opens it', async () => {
      renderTab(createApi());
      await waitFor(() => expect(rows()).toHaveLength(23));

      toggle('submissions', true);

      await waitFor(() => expect(openGroups()).toEqual(['Submissions']));
    });

    it('opens every group with Expand all, then closes them with Collapse all', async () => {
      renderTab(createApi());
      await waitFor(() => expect(rows()).toHaveLength(23));

      click('toggle-all-groups');
      await waitFor(() => expect(openGroups()).toHaveLength(5));
      expect(goaElement('toggle-all-groups').textContent).toBe('Collapse all');

      click('toggle-all-groups');
      await waitFor(() => expect(openGroups()).toEqual([]));
      expect(goaElement('toggle-all-groups').textContent).toBe('Expand all');
    });

    it('opens the groups that match a search', async () => {
      renderTab(createApi());
      await waitFor(() => expect(rows()).toHaveLength(23));

      change('permission-search', 'disposition');

      await waitFor(() => expect(openGroups()).toEqual(['Submissions']));
    });
  });

  it('says so when the catalogue is empty', async () => {
    const api = createApi();
    api.get.mockResolvedValueOnce(
      stored({ revision: null, lastUpdated: null, activeRevision: null, catalogue: emptyCatalogue() }),
    );

    renderTab(api);

    expect(await screen.findByText('No permissions yet.')).toBeTruthy();
  });

  it('shows the message of a failed load', async () => {
    const api = createApi();
    api.get.mockRejectedValueOnce(new Error('Configuration service is not available.'));

    renderTab(api);

    expect(await screen.findByText('Configuration service is not available.')).toBeTruthy();
  });

  describe('saving', () => {
    let show: jest.SpyInstance;
    const lastChange = { userId: 'u-1', userName: 'Jane Admin', at: '2026-12-10T16:20:00.000Z' };

    beforeEach(() => {
      show = jest.spyOn(TemporaryNotification, 'show').mockReturnValue('id');
    });

    afterEach(() => show.mockRestore());

    const openEdit = async (api: PermissionCatalogueApi, id: string) => {
      renderTab(api);
      await waitFor(() => expect(rows()).toHaveLength(23));
      click(`permission-edit-${id}`);
      await waitFor(() => expect(goaElement('permission-modal')).toBeTruthy());
    };

    it('shows the rule that a change breaks and does not save', async () => {
      const api = createApi();
      await openEdit(api, 'form.create');

      change('endpoint-method-0', 'GET');
      click('permission-save');

      await waitFor(() =>
        expect(fieldError('endpoint-method-0')).toBe(
          "Endpoint 1: GET /form/v1/forms on urn:ads:platform:form-service is in both 'form.read' and 'form.create'.",
        ),
      );
      expect(api.save).not.toHaveBeenCalled();
    });

    it('shows the required fields of a new permission on the fields', async () => {
      const api = createApi();
      renderTab(api);
      await waitFor(() => expect(rows()).toHaveLength(23));
      click('add-permission');
      await waitFor(() => expect(goaElement('permission-modal')).toBeTruthy());

      change('permission-id', 'form.archive');
      click('permission-save');

      await waitFor(() => expect(fieldError('permission-name')).toBe("'name' is required."));
      expect(fieldError('permission-id')).toBeNull();
      expect(fieldError('endpoint-path-0')).toBe("Endpoint 1: 'path' is required.");
      expect(goaElement('catalogue-save-error')).toBeNull();
      expect(api.save).not.toHaveBeenCalled();
    });

    it('shows the required fields of a new group on the fields', async () => {
      const api = createApi();
      renderTab(api);
      await waitFor(() => expect(rows()).toHaveLength(23));
      click('add-group');
      await waitFor(() => expect(goaElement('group-modal')).toBeTruthy());

      click('group-save');

      await waitFor(() => expect(fieldError('group-name')).toBe("'name' is required."));
      expect(fieldError('group-service')).toBe("'service' is required.");
      expect(goaElement('catalogue-save-error')).toBeNull();
    });

    it('saves with the loaded revision and without lastChange', async () => {
      const api = createApi();
      api.get.mockResolvedValue(stored({ catalogue: { ...formCatalogue(), lastChange } }));
      api.save.mockResolvedValueOnce({ revision: 5, lastUpdated: '2026-12-10T16:25:00.000Z', changed: true });
      await openEdit(api, 'form.read');

      change('permission-name', 'Read forms');
      click('permission-save');

      await waitFor(() => expect(api.save).toHaveBeenCalled());
      const request = api.save.mock.calls[0][0];
      expect(request.expectedRevision).toBe(4);
      expect(request.expectedLastUpdated).toBe('2026-12-10T16:20:00.123Z');
      expect(request.catalogue.lastChange).toBeUndefined();
      expect(request.catalogue.permissions[4].name).toBe('Read forms');
      await waitFor(() =>
        expect(show).toHaveBeenCalledWith('Permission catalogue saved.', expect.objectContaining({ type: 'success' })),
      );
    });

    it('opens the group of the saved permission, so the admin sees the change', async () => {
      const api = createApi();
      api.save.mockResolvedValueOnce({ revision: 5, lastUpdated: '2026-12-10T16:25:00.000Z', changed: true });
      await openEdit(api, 'form.read');

      change('permission-name', 'Read forms');
      click('permission-save');

      await waitFor(() => expect(api.save).toHaveBeenCalled());
      await waitFor(() =>
        expect(goaElement('permission-group-urn:ads:platform:form-service-forms').getAttribute('open')).toBe('true'),
      );
    });

    it('shows the conflict message and keeps the dialog open', async () => {
      const api = createApi();
      api.save.mockRejectedValueOnce(new CatalogueConflictError('Revision 4 is not the latest revision.'));
      await openEdit(api, 'form.read');

      change('permission-name', 'Read forms');
      click('permission-save');

      expect(
        await screen.findByText(
          'Another admin changed the catalogue. Your change was not saved. Reload to see the latest version.',
        ),
      ).toBeTruthy();
      expect(goaElement('permission-modal')).toBeTruthy();
    });

    it('asks the admin to sign in again when the core session expired', async () => {
      const api = createApi();
      const onSignIn = jest.fn();
      api.save.mockRejectedValueOnce(new CoreSessionExpiredError());
      renderTab(api, onSignIn);
      await waitFor(() => expect(rows()).toHaveLength(23));
      click('permission-edit-form.read');
      await waitFor(() => expect(goaElement('permission-modal')).toBeTruthy());

      change('permission-name', 'Read forms');
      click('permission-save');

      expect(await screen.findByText('Your ADSP admin session expired. Sign in again, then save.')).toBeTruthy();
      // GoabButton adds its click listener in an effect, which can run after the message shows.
      await waitFor(() => {
        click('catalogue-sign-in');
        expect(onSignIn).toHaveBeenCalled();
      });
    });

    it('asks for confirmation before a delete, and cancel makes no save', async () => {
      const api = createApi();
      renderTab(api);
      await waitFor(() => expect(rows()).toHaveLength(23));

      click('permission-delete-form.read');
      await waitFor(() => expect(goaElement('delete-confirmation')).toBeTruthy());
      click('delete-cancel');

      expect(api.save).not.toHaveBeenCalled();
    });

    it('saves the catalogue without the permission when the delete is confirmed', async () => {
      const api = createApi();
      api.save.mockResolvedValueOnce({ revision: 5, lastUpdated: '2026-12-10T16:25:00.000Z', changed: true });
      renderTab(api);
      await waitFor(() => expect(rows()).toHaveLength(23));

      click('permission-delete-form.read');
      await waitFor(() => expect(goaElement('delete-confirmation')).toBeTruthy());
      click('delete-confirm');

      await waitFor(() => expect(api.save).toHaveBeenCalled());
      expect(api.save.mock.calls[0][0].catalogue.permissions.map(({ id }) => id)).not.toContain('form.read');
    });

    it('keeps the delete dialog open and lists the registrations that grant the permission', async () => {
      const api = createApi();
      api.save.mockRejectedValueOnce(
        new CatalogueValidationError(
          'A registration grants a permission that this save deletes. Remove the permission from the registration first.',
          [{ path: 'permissions', message: 'The registration of my-app in Acme grants form.read.' }],
        ),
      );
      renderTab(api);
      await waitFor(() => expect(rows()).toHaveLength(23));

      click('permission-delete-form.read');
      await waitFor(() => expect(goaElement('delete-confirmation')).toBeTruthy());
      click('delete-confirm');

      expect(await screen.findByText('The registration of my-app in Acme grants form.read.')).toBeTruthy();
      expect(goaElement('delete-confirmation')).toBeTruthy();
    });

    it('keeps the delete dialog open on a conflict', async () => {
      const api = createApi();
      api.save.mockRejectedValueOnce(new CatalogueConflictError('conflict'));
      renderTab(api);
      await waitFor(() => expect(rows()).toHaveLength(23));

      click('permission-delete-form.read');
      await waitFor(() => expect(goaElement('delete-confirmation')).toBeTruthy());
      click('delete-confirm');

      expect(
        await screen.findByText(
          'Another admin changed the catalogue. Your change was not saved. Reload to see the latest version.',
        ),
      ).toBeTruthy();
      expect(goaElement('delete-confirmation')).toBeTruthy();
    });

    describe('while the save request is in flight', () => {
      let finishSave: (result: SaveCatalogueResult) => void;
      const holdSave = (api: jest.Mocked<PermissionCatalogueApi>) =>
        api.save.mockReturnValueOnce(new Promise((resolve) => (finishSave = resolve)));
      const saved: SaveCatalogueResult = { revision: 5, lastUpdated: '2026-12-10T16:25:00.000Z', changed: false };

      it('disables Save of the permission dialog', async () => {
        const api = createApi();
        holdSave(api);
        await openEdit(api, 'form.read');
        expect(goaElement('permission-save').hasAttribute('disabled')).toBe(false);

        click('permission-save');

        await waitFor(() => expect(goaElement('permission-save').getAttribute('disabled')).toBe('true'));
        finishSave(saved);
        await waitFor(() => expect(goaElement('permission-modal')).toBeNull());
      });

      it('disables Save of the group dialog', async () => {
        const api = createApi();
        holdSave(api);
        renderTab(api);
        await waitFor(() => expect(rows()).toHaveLength(23));
        click('group-edit-forms');
        await waitFor(() => expect(goaElement('group-modal')).toBeTruthy());

        click('group-save');

        await waitFor(() => expect(goaElement('group-save').getAttribute('disabled')).toBe('true'));
        finishSave(saved);
        await waitFor(() => expect(goaElement('group-modal')).toBeNull());
      });

      it('disables Delete of the delete dialog', async () => {
        const api = createApi();
        holdSave(api);
        renderTab(api);
        await waitFor(() => expect(rows()).toHaveLength(23));
        click('permission-delete-form.read');
        await waitFor(() => expect(goaElement('delete-confirmation')).toBeTruthy());

        click('delete-confirm');

        await waitFor(() => expect(goaElement('delete-confirm').getAttribute('disabled')).toBe('true'));
        finishSave(saved);
        await waitFor(() => expect(goaElement('delete-confirmation')).toBeNull());
      });

      it('enables Save again when the save fails', async () => {
        const api = createApi();
        api.save.mockRejectedValueOnce(new CatalogueConflictError('conflict'));
        await openEdit(api, 'form.read');

        click('permission-save');

        await screen.findByText(
          'Another admin changed the catalogue. Your change was not saved. Reload to see the latest version.',
        );
        expect(goaElement('permission-save').hasAttribute('disabled')).toBe(false);
      });
    });
  });
});
