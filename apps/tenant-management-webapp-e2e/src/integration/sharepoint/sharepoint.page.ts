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
}

export default SharePointPage;
