class TenantAdminPage {
  dashboardTitle() {
    return cy.xpath('//goa-microsite-header/following-sibling::goa-app-header');
  }

  dashboardServicesMenuCategory() {
    return cy.contains('Services');
  }

  keycloakLink() {
    return cy.contains('Keycloak admin');
  }

  keycloakLinkOpenIcon() {
    return cy.xpath('//a[contains(text(), "Keycloak admin")]/goa-icon-button[@testid="open-icon"]');
  }

  userCount() {
    return cy.get('#user-count');
  }

  roleCount() {
    return cy.get('#role-count');
  }

  activeUserCount() {
    return cy.get('#active-user-count');
  }

  roleTableBody() {
    return cy.get('tbody');
  }

  roleTableHead() {
    return cy.get('thead');
  }

  tenantName() {
    return cy.xpath('//goa-side-menu/parent::div/preceding-sibling::div');
  }

  releaseContactInfo() {
    return cy.xpath('//*[@data-testid="beta-release"]');
  }

  tenantAutoLoginUrl() {
    return cy.xpath('//div[@class="copy-url"]');
  }

  copyLoginLinkButton() {
    return cy.xpath('//goa-button[@leadingicon="link"]');
  }

  copyLoginLinkButtonMessage() {
    return cy.xpath('//goa-button[@leadingicon="link"]');
  }

  goaCardTitles() {
    return cy.xpath('//goa-grid//h2/a');
  }

  goaCardTexts() {
    return cy.xpath('//*[contains(@data-testid, "dashboard-card-description")]');
  }

  goaCardLink(text) {
    return cy.xpath(`//goa-grid//h2/a[contains(text(), "${text}")]`);
  }

  servicePageTitle(text) {
    return cy.xpath(`//h1[contains(text(), "${text}")]`);
  }

  roleInstructionParagragh() {
    return cy.xpath('(//h3[contains(text(), "Sharing tenant access")]/following-sibling::div//li[2])'); // 2nd paragraph with role instruction
  }

  hereLinkForManageUsers() {
    return cy.xpath(
      '(//h3[contains(text(), "Sharing tenant access")]/following-sibling::div//li[2]//a[text()="here"])'
    );
  }

  dashboardCallout() {
    return cy.xpath('//goa-callout');
  }

  dashboardCalloutContentEmail() {
    return cy.xpath('//goa-callout/p/a');
  }

  eventLogFiltersBtn() {
    return cy.get('goa-button[testid="event-log-filters-toggle"]');
  }

  eventLogFiltersPane() {
    return cy.get('goa-drawer[testid="event-log-filter-panel"]');
  }

  eventLogFiltersCloseBtn() {
    return cy.get('goa-button[testid="event-log-filter-close"]');
  }

  eventLogSearchBox() {
    return cy.get('input[name="searchBox"]');
  }

  eventLogNamespaceFilter() {
    return cy.get('goa-dropdown[name="event-log-namespace-filter"]').shadow().find('select');
  }

  eventLogNameFilter() {
    return cy.get('goa-dropdown[name="event-log-name-filter"]').shadow().find('select');
  }

  eventLogDateRangeFilter() {
    return cy.get('goa-dropdown[name="event-log-date-range-filter"]').shadow().find('select');
  }

  eventLogFromFilter() {
    return cy.get('goa-input[name="event-log-from-filter"]').shadow().find('input');
  }

  eventLogToFilter() {
    return cy.get('goa-input[name="event-log-to-filter"]').shadow().find('input');
  }

  eventLogMinTimeStamp() {
    return cy.get('input[name="timestampMin"]');
  }

  eventLogMaxTimeStamp() {
    return cy.get('input[name="timestampMax"]');
  }

  eventLogSearchBtn() {
    return cy.get('goa-button[testid="event-log-filter-search"]');
  }

  eventLogResetBtn() {
    return cy.get('goa-button[testid="event-log-filter-reset"]');
  }

  auditLogFiltersBtn() {
    return cy.get('goa-button[testid="audit-filters-toggle"]');
  }

  // The namespace and action filters are plain inputs until the audit catalog loads, then become dropdowns.
  auditLogNamespaceFilter() {
    return cy.get('goa-dropdown[name="audit-namespace"]');
  }

  auditLogActionFilter() {
    return cy.get('goa-dropdown[name="audit-action"]');
  }

  auditLogFromFilter() {
    return cy.get('goa-input[name="audit-from"]').shadow().find('input');
  }

  auditLogToFilter() {
    return cy.get('goa-input[name="audit-to"]').shadow().find('input');
  }

  auditLogSearchBtn() {
    return cy.get('goa-button[testid="audit-search"]');
  }

  auditLogContent() {
    return cy.get('main');
  }

  signedInUserName() {
    return cy.get('.desktop goa-button[testid="sign-out-btn"]').prev();
  }

  eventTableBody() {
    return cy.get('tbody');
  }

  eventTableShowDetailsBtn() {
    return cy.get('button:contains("Show details")');
  }

  eventLoadMoreBtn() {
    return cy.get('goa-button:contains("Load more")');
  }

  eventLogNextBtn() {
    return cy.get('goa-button[testid="event-log-pagination-next"]');
  }

  eventToggleDetailsIcons() {
    return cy.xpath('//*[@testid="toggle-details-visibility"]');
  }

  eventDetails() {
    return cy.xpath('//td[@class="event-details"]');
  }

  eventTableNameCells() {
    return cy.get('td[headers="name"]');
  }

  eventTableNameSpaceCells() {
    return cy.get('td[headers="namespace"]');
  }

  serviceRoleTableBody(tenantOrCore, serviceName) {
    return cy.xpath(
      `//*[contains(@data-testid,"${tenantOrCore}-service-role-id") and text()="${serviceName}"]/following-sibling::div//table[@data-testid="service-role-table"]/tbody`
    );
  }

  portraitModeMessage() {
    return cy.xpath('//h1[text()="Portrait mode is currently not supported"]');
  }
}
export default TenantAdminPage;
