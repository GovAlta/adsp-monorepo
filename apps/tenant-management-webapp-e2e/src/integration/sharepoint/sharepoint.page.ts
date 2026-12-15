class SharePointPage {
  menuItem() {
    return cy.get('nav [data-testid="menu-sharepoint"]');
  }

  title() {
    return cy.get('[data-testid="sharepoint-title"]');
  }

  overview() {
    return cy.get('[data-testid="sharepoint-overview-tab"]');
  }

  connections() {
    return cy.get('[data-testid="sharepoint-connections-tab"]');
  }

  destinations() {
    return cy.get('[data-testid="sharepoint-destinations-tab"]');
  }

  addConnectionButton() {
    return cy.get('[data-testid="sharepoint-connections-tab"] [testid="add-connection-btn"]');
  }

  addDestinationButton() {
    return cy.get('[data-testid="sharepoint-destinations-tab"] [testid="add-destination-btn"]');
  }

  connectionTable() {
    return cy.get('[data-testid="connection-table"]');
  }

  connectionNameCell(connectionName: string) {
    return this.connectionTable().contains('td', connectionName);
  }

  connectionEditIcon(connectionId: string) {
    return cy.get(`goa-icon-button[testid="connection-edit-${connectionId}"]`);
  }

  connectionDeleteIcon(connectionId: string) {
    return cy.get(`goa-icon-button[testid="connection-delete-${connectionId}"]`);
  }

  // The same modal is used to add and to edit a connection.
  connectionModal() {
    return cy.get('goa-modal[testid="add-connection-modal"]');
  }

  connectionNameField() {
    return cy.get('goa-input[testid="connection-name"]');
  }

  connectionIdField() {
    return cy.get('goa-input[name="connection-id"]');
  }

  connectionEntraTenantIdField() {
    return cy.get('goa-input[testid="entra-tenant-id"]');
  }

  connectionClientIdField() {
    return cy.get('goa-input[testid="client-id"]');
  }

  connectionSiteIdField() {
    return cy.get('goa-input[testid="site-id"]');
  }

  connectionClientSecretField() {
    return cy.get('goa-input[testid="client-secret"]');
  }

  // The "A secret is set..." text is the help text of the form item around the client secret field.
  connectionClientSecretFormItem() {
    return this.connectionClientSecretField().closest('goa-form-item');
  }

  connectionSaveButton() {
    return cy.get('goa-button[testid="connection-modal-save"]');
  }

  connectionCancelButton() {
    return cy.get('goa-button[testid="connection-modal-cancel"]');
  }

  destinationTable() {
    return cy.get('[data-testid="destination-table"]');
  }

  destinationEditIcon(destinationId: string) {
    return cy.get(`goa-icon-button[testid="destination-edit-${destinationId}"]`);
  }

  destinationVerifyIcon(destinationId: string) {
    return cy.get(`goa-icon-button[testid="destination-verify-${destinationId}"]`);
  }

  destinationTestIcon(destinationId: string) {
    return cy.get(`goa-icon-button[testid="destination-test-${destinationId}"]`);
  }

  destinationModal() {
    return cy.get('goa-modal[testid="destination-modal"]');
  }

  destinationLibraryChoiceGroup() {
    return cy.get('goa-radio-group[testid="destination-library-choice"]');
  }

  destinationLibraryChoice(choice: string) {
    return cy.get(`goa-radio-group[testid="destination-library-choice"] goa-radio-item[value="${choice}"]`);
  }

  destinationLibraryNameField() {
    return cy.get('goa-input[testid="destination-library-name"]');
  }

  destinationSaveButton() {
    return cy.get('goa-button[testid="destination-modal-save"]');
  }

  verifySetupModal() {
    return cy.get('goa-modal[testid="verify-setup-modal"]');
  }

  verifySetupRunButton() {
    return cy.get('goa-button[testid="verify-setup-run"]');
  }

  verifySetupCloseButton() {
    return cy.get('goa-button[testid="verify-setup-close"]');
  }

  testDestinationModal() {
    return cy.get('goa-modal[testid="test-destination-modal"]');
  }

  testDestinationRunButton() {
    return cy.get('goa-button[testid="test-destination-run"]');
  }

  testDestinationCloseButton() {
    return cy.get('goa-button[testid="test-destination-close"]');
  }

  testDestinationResult(heading: string) {
    return cy.get(`goa-modal[testid="test-destination-modal"] goa-callout[heading="${heading}"]`);
  }
}

export default SharePointPage;
