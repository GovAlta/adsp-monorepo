import { Then, When } from '@badeball/cypress-cucumber-preprocessor';
import { DateTime } from 'luxon';
import commonlib from '../common/common-library';
import common from '../common/common.page';
import tenantAdminPage from '../tenant-admin/tenant-admin.page';
import SharePointPage from './sharepoint.page';

const commonObj = new common();
const tenantAdminObj = new tenantAdminPage();
const sharePointPage = new SharePointPage();

// Made-up values: the service stores a connection's secret without checking it with Microsoft.
const THROWAWAY_CONNECTION = {
  entraTenantId: '11111111-1111-4111-8111-111111111111',
  clientId: '22222222-2222-4222-8222-222222222222',
  siteId: 'contoso.sharepoint.com,5a58bb09-1fba-41c1-8125-69da264370a0,9f2ec1da-0be4-4a74-9254-973f0add78fd',
};

// Audit entries and events are recorded without waiting for the request, and the submission PDF of a form is pushed
// only after it has been generated, so they can take a while to show up.
const LOG_ENTRY_ATTEMPTS = 10;
const LOG_ENTRY_RETRY_WAIT_MS = 3000;
const FORM_SERVICE_ACTOR = 'service-account-urn:ads:platform:form-service';

// The replacement of the <$ph> placeholder is shared by all the steps of a scenario.
let placeholderReplacement = '';
const connectionIds: Record<string, string> = {};

function resolveName(name: string) {
  return commonlib.stringReplacement(name, placeholderReplacement);
}

function connectionIdOf(name: string) {
  const connectionName = resolveName(name);
  expect(connectionIds, `connection ID of ${connectionName}`).to.have.property(connectionName);
  return connectionIds[connectionName];
}

function typeIntoField(field: Cypress.Chainable, value: string, delay = 200) {
  field.shadow().find('input').clear().type(value, { force: true, delay });
}

function searchAuditLogAgain() {
  tenantAdminObj.auditLogFiltersBtn().shadow().find('button').click({ force: true });
  tenantAdminObj.auditLogSearchBtn().shadow().find('button').should('be.enabled').click({ force: true });
}

function searchEventLogAgain() {
  tenantAdminObj.eventLogFiltersBtn().shadow().find('button').click({ force: true });
  tenantAdminObj.eventLogSearchBtn().shadow().find('button').should('be.enabled').click({ force: true });
  tenantAdminObj.eventLogFiltersCloseBtn().shadow().find('button').click({ force: true });
}

function viewAuditLogEntry(
  action: string,
  resource: string,
  userName: string,
  { exactlyOne }: { exactlyOne: boolean },
  attempt = 1
) {
  tenantAdminObj.auditLogContent().then(($content) => {
    const entries = $content.find('[data-testid="audit-events-table"] tbody tr').filter((_, row) => {
      const text = row.innerText;
      return text.includes(action) && text.includes(userName) && text.includes(resource);
    });
    if (entries.length === 0 && attempt < LOG_ENTRY_ATTEMPTS) {
      cy.wait(LOG_ENTRY_RETRY_WAIT_MS);
      searchAuditLogAgain();
      cy.wait(LOG_ENTRY_RETRY_WAIT_MS); // Wait for the search to complete
      viewAuditLogEntry(action, resource, userName, { exactlyOne }, attempt + 1);
    } else if (exactlyOne) {
      expect(entries.length, `"${action}" audit log entries of ${resource} by ${userName}`).to.equal(1);
    } else {
      expect(entries.length, `"${action}" audit log entries of ${resource} by ${userName}`).to.be.greaterThan(0);
    }
  });
}

function viewEventLogEntry(
  eventName: string,
  isExpected: (payload: Record<string, unknown>) => boolean,
  description: string,
  check: (payloads: Record<string, unknown>[]) => void,
  attempt = 1
) {
  cy.get('main').then(($content) => {
    const events = $content.find('td[headers="name"]').filter((_, cell) => cell.innerText.trim() === eventName);
    if (events.length === 0 && attempt < LOG_ENTRY_ATTEMPTS) {
      cy.wait(LOG_ENTRY_RETRY_WAIT_MS);
      searchEventLogAgain();
      cy.wait(LOG_ENTRY_RETRY_WAIT_MS); // Wait for the search to complete
      viewEventLogEntry(eventName, isExpected, description, check, attempt + 1);
    } else {
      expect(events.length, `"${eventName}" events`).to.be.greaterThan(0);
      tenantAdminObj.eventToggleDetailsIcons().each(($icon) => {
        cy.wrap($icon).shadow().find('button').click({ force: true });
      });
      tenantAdminObj.eventDetails().then(($details) => {
        const payloads = [...$details].map((details) => JSON.parse(details.innerText)).filter(isExpected);
        check(payloads);
        expect(payloads.length, `"${eventName}" events of ${description}`).to.be.greaterThan(0);
      });
    }
  });
}

When('the user opens the SharePoint service', function () {
  sharePointPage.menuItem().scrollIntoView().should('be.visible').click();
});

Then('the user views the SharePoint overview', function () {
  sharePointPage.title().should('be.visible').and('have.text', 'SharePoint service');
  sharePointPage.overview().should('be.visible').and('contain', 'The SharePoint service pushes data');
});

Then('the user views the SharePoint connections page', function () {
  sharePointPage.connections().should('be.visible').and('contain', 'A connection is how ADSP signs in');
  sharePointPage.addConnectionButton().should('be.visible');
});

Then('the user views the SharePoint destinations page', function () {
  sharePointPage.destinations().should('be.visible').and('contain', 'A destination is where data lands');
  sharePointPage.addDestinationButton().should('be.visible');
});

When(
  'the user adds a SharePoint connection named {string} with throwaway values and the client secret {string}',
  function (name: string, clientSecret: string) {
    placeholderReplacement = '-' + DateTime.now().toFormat('MMddHHmmss');
    const connectionName = resolveName(name);

    sharePointPage.addConnectionButton().shadow().find('button').click({ force: true });
    typeIntoField(sharePointPage.connectionNameField(), connectionName);
    // The connection ID is generated from the name.
    sharePointPage
      .connectionIdField()
      .invoke('attr', 'value')
      .should('not.be.empty')
      .then((connectionId) => {
        connectionIds[connectionName] = String(connectionId);
      });
    // The IDs are long, so they are typed faster.
    typeIntoField(sharePointPage.connectionEntraTenantIdField(), THROWAWAY_CONNECTION.entraTenantId, 50);
    typeIntoField(sharePointPage.connectionClientIdField(), THROWAWAY_CONNECTION.clientId, 50);
    typeIntoField(sharePointPage.connectionSiteIdField(), THROWAWAY_CONNECTION.siteId, 50);
    typeIntoField(sharePointPage.connectionClientSecretField(), clientSecret);
    sharePointPage.connectionSaveButton().shadow().find('button').should('be.enabled').click({ force: true });
    // The modal is removed from the page once it is closed.
    sharePointPage.connectionModal().should('not.exist');
  }
);

Then('the user {string} SharePoint connection {string}', function (viewOrNot: string, name: string) {
  expect(viewOrNot).to.be.oneOf(['views', 'should not view']);
  const connectionName = resolveName(name);
  if (viewOrNot === 'views') {
    sharePointPage.connectionNameCell(connectionName).should('be.visible');
  } else {
    sharePointPage.connectionTable().should('not.contain', connectionName);
  }
});

When('the user opens the Edit connection dialog for SharePoint connection {string}', function (name: string) {
  sharePointPage.connectionEditIcon(connectionIdOf(name)).shadow().find('button').click({ force: true });
  sharePointPage.connectionModal().should('have.attr', 'open');
  sharePointPage.connectionModal().should('have.attr', 'heading', 'Edit connection');
});

Then('the user views the Client secret field as empty in the Edit connection dialog', function () {
  sharePointPage.connectionClientSecretField().shadow().find('input').should('have.value', '');
});

Then(
  'the user views the Client secret help text starting with {string} in the Edit connection dialog',
  function (helpText: string) {
    // The help text appears once the status of the secret is loaded.
    sharePointPage.connectionClientSecretFormItem().should(($formItem) => {
      const text = $formItem.attr('helptext') ?? '';
      expect(text.startsWith(helpText), `Client secret help text "${text}"`).to.equal(true);
    });
  }
);

When('the user clicks Cancel button in the Edit connection dialog', function () {
  sharePointPage.connectionCancelButton().shadow().find('button').click({ force: true });
  sharePointPage.connectionModal().should('not.exist');
});

When('the user deletes SharePoint connection {string}', function (name: string) {
  sharePointPage.connectionDeleteIcon(connectionIdOf(name)).shadow().find('button').click({ force: true });
});

Then('the user views delete confirmation modal for SharePoint connection {string}', function (name: string) {
  commonObj.deleteConfirmationModalTitle().invoke('text').should('eq', 'Delete connection');
  commonObj.deleteConfirmationModalContent().invoke('text').should('contain', resolveName(name));
});

Then(
  'the user views the {string} entry in the audit log for SharePoint connection {string} with the signed-in user as the actor',
  function (action: string, name: string) {
    tenantAdminObj
      .signedInUserName()
      .invoke('text')
      .then((userName) => {
        viewAuditLogEntry(action, `sharepoint-connection/${connectionIdOf(name)}`, userName.trim(), {
          exactlyOne: true,
        });
      });
  }
);

// A destination is verified and set up more than once in a run, so at least one entry is expected.
Then(
  'the user views the {string} entry in the audit log for SharePoint destination {string} with the signed-in user as the actor',
  function (action: string, destinationId: string) {
    tenantAdminObj
      .signedInUserName()
      .invoke('text')
      .then((userName) => {
        viewAuditLogEntry(action, `sharepoint-destination/${destinationId}`, userName.trim(), { exactlyOne: false });
      });
  }
);

// Pushes from a submitted form are recorded under the Form Service's service account.
Then(
  'the user views the {string} entry in the audit log for SharePoint destination {string} with the form service as the actor',
  function (action: string, destinationId: string) {
    viewAuditLogEntry(action, `sharepoint-destination/${destinationId}`, FORM_SERVICE_ACTOR, { exactlyOne: false });
  }
);

When(
  'the user opens the Edit destination dialog for SharePoint destination {string}',
  function (destinationId: string) {
    sharePointPage.destinationEditIcon(destinationId).shadow().find('button').click({ force: true });
    sharePointPage.destinationModal().should('have.attr', 'open');
    sharePointPage.destinationModal().should('have.attr', 'heading', 'Edit destination');
  }
);

// Choosing "Library by name" and typing the name clears any saved library ID, and no Check means it is not filled in
// again from the site. Verify then finds the library by name, which enables Setup.
When(
  'the user sets the document library of the destination to {string} and types {string} without clicking Check',
  function (libraryChoice: string, libraryName: string) {
    expect(libraryChoice).to.equal('Library by name');
    sharePointPage.destinationLibraryChoice('name').click({ force: true });
    sharePointPage.destinationLibraryChoiceGroup().should('have.attr', 'value', 'name');
    typeIntoField(sharePointPage.destinationLibraryNameField(), libraryName);
    sharePointPage.destinationLibraryNameField().should('have.attr', 'value', libraryName);
  }
);

When('the user clicks Save button in the Edit destination dialog', function () {
  sharePointPage.destinationSaveButton().shadow().find('button').should('be.enabled').click({ force: true });
  sharePointPage.destinationModal().should('not.exist');
});

Then('the user views the Verify setup dialog for SharePoint destination {string}', function (destinationId: string) {
  sharePointPage.verifySetupModal().should('have.attr', 'heading').and('contain', destinationId);
});

Then(
  'the user views Setup required lists and columns button as {string} in the Verify setup dialog',
  function (state: string) {
    expect(state).to.be.oneOf(['enabled', 'disabled']);
    // The button stays disabled while Verify is running, so the check retries until the result is in.
    sharePointPage.verifySetupRunButton().should(($button) => {
      const disabled = $button.attr('disabled') === 'true';
      expect(disabled, 'Setup required lists and columns button disabled').to.equal(state === 'disabled');
    });
  }
);

When('the user clicks Setup required lists and columns button in the Verify setup dialog', function () {
  sharePointPage.verifySetupRunButton().shadow().find('button').should('be.enabled').click({ force: true });
});

Then('the user views the Verify setup dialog showing {string}', function (text: string) {
  sharePointPage.verifySetupModal().should('contain.text', text);
});

When('the user clicks Close button in the Verify setup dialog', function () {
  sharePointPage.verifySetupCloseButton().shadow().find('button').click({ force: true });
  sharePointPage.verifySetupModal().should('not.exist');
});

When('the user opens the Verify setup dialog for SharePoint destination {string}', function (destinationId: string) {
  sharePointPage.destinationVerifyIcon(destinationId).shadow().find('button').click({ force: true });
  sharePointPage.verifySetupModal().should('have.attr', 'open');
});

// The Test dialog starts with sample data built from the destination's mappings.
When(
  'the user runs the test of SharePoint destination {string} with the sample test data',
  function (destinationId: string) {
    sharePointPage.destinationTestIcon(destinationId).shadow().find('button').click({ force: true });
    sharePointPage.testDestinationModal().should('have.attr', 'open');
    sharePointPage.testDestinationRunButton().shadow().find('button').click({ force: true });
  }
);

Then('the user views the {string} result in the Test dialog', function (heading: string) {
  sharePointPage.testDestinationResult(heading).should('exist');
});

When('the user clicks Close button in the Test dialog', function () {
  sharePointPage.testDestinationCloseButton().shadow().find('button').click({ force: true });
  sharePointPage.testDestinationModal().should('not.exist');
});

Then(
  'the user views the {string} event in the event log for SharePoint connection {string} with the signed-in user as the actor',
  function (eventName: string, name: string) {
    tenantAdminObj
      .signedInUserName()
      .invoke('text')
      .then((userName) => {
        const connectionId = connectionIdOf(name);
        viewEventLogEntry(
          eventName,
          (payload) => payload.connectionId === connectionId,
          connectionId,
          (payloads) => {
            expect(payloads.length, `"${eventName}" events of ${connectionId}`).to.equal(1);
            const actor = (payloads[0].updatedBy ?? payloads[0].deletedBy) as { name: string };
            expect(actor.name, `user of the "${eventName}" event`).to.equal(userName.trim());
          }
        );
      });
  }
);

Then(
  'the user views the {string} event in the event log for SharePoint destination {string}',
  function (eventName: string, destinationId: string) {
    viewEventLogEntry(
      eventName,
      (payload) => payload.destinationId === destinationId,
      destinationId,
      () => undefined
    );
  }
);

// The ID of the form is kept for the rest of the scenario, as the audit entries of a form are found by it.
When('the user notes the ID of the form draft', function () {
  cy.url().then((url) => {
    const formId = url.match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i);
    expect(formId, 'form ID in the URL').to.be.not.null;
    cy.wrap(formId?.[0]).as('formId');
  });
});

Then('the user views the {string} entry in the audit log for the form draft', function (action: string) {
  cy.get<string>('@formId').then((formId) => {
    viewAuditLogEntry(action, `form/${formId}`, '', { exactlyOne: false });
  });
});
