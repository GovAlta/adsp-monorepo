class FormsPage {
  formAppOverviewHeader() {
    return cy.xpath('//h1[text()="Form"]//ancestor::div[@id="root"]//main//h2[text()="Overview"]');
  }

  loginButton() {
    return cy.get('#kc-login');
  }

  usernameEmailField() {
    return cy.get('[name=username]');
  }

  passwordField() {
    return cy.get('[name=password]');
  }

  formLandingPageSubtitle() {
    return cy.xpath('//h1/following-sibling::div');
  }

  formLandingPagePrimaryButton() {
    return cy.xpath('//goa-button[@type="primary"]');
  }

  formTextField(label) {
    return cy.xpath(`//goa-form-item[@label="${label}"]//goa-input[@type="text"]`);
  }

  formFormItem(label) {
    return cy.xpath(`//goa-form-item[@label="${label}"]`);
  }

  formTextAreaField(label) {
    return cy.xpath(`//goa-form-item[@label="${label}"]//goa-textarea`);
  }

  formNumericField(label) {
    return cy.xpath(`//goa-form-item[@label="${label}"]//goa-input[@type="number"]`);
  }

  formDateInput(label) {
    return cy.xpath(`//goa-form-item[@label="${label}"]//goa-input[@type="date"]`);
  }

  formTimeInput(label) {
    return cy.xpath(`//goa-form-item[@label="${label}"]//goa-input[@type="time"]`);
  }

  formDateTimeInput(label) {
    return cy.xpath(`//goa-form-item[@label="${label}"]//goa-input[@type="datetime-local"]`);
  }

  formDropdown(label) {
    return cy.xpath(`//goa-form-item[@label="${label}"]//goa-dropdown`);
  }

  formFileUploadButton(label) {
    return cy.xpath(
      `//goa-form-item[@label="${label}"]/following-sibling::div/goa-file-upload-input[@variant="button"]`
    );
  }

  formFileDragDropZone(label) {
    return cy.xpath(
      `//goa-form-item[@label="${label}"]/following-sibling::div/goa-file-upload-input[@variant="dragdrop"]`
    );
  }

  formNextButton() {
    return cy.xpath('//goa-button[@testid="next-button"]');
  }

  formCheckbox(label) {
    return cy.xpath(`//goa-checkbox[contains(normalize-space(.), "${label}")]`);
  }

  formCheckboxWithLabel(label) {
    return cy.xpath(`//goa-form-item[@label="${label}"]//goa-checkbox`);
  }

  formSocialInsuranceNumberField(label) {
    return cy.xpath(`//goa-form-item[@label="${label}"]//goa-input`);
  }

  formSummaryPageSubmitButton() {
    return cy.xpath('//goa-button[@type="primary" and text()="Submit"]');
  }

  formPageSubmitButton() {
    return cy.xpath('//goa-button[@type="primary" and text()="Submit"]');
  }

  formListWithDetailButton(label) {
    return cy.xpath(`//goa-button[contains(@testid, "object-array-toolbar") and text()="${label}"]`);
  }

  formListWithDetailButtonWithListLabel(label) {
    return cy.xpath(`//goa-button[contains(@testid, "object-array-toolbar") and contains(@testid, "${label}")]`);
  }

  formListWithDetailDependantTextField(label) {
    return cy.xpath(`//*[contains(@data-testid, "object-list-wrapper")]//goa-form-item[@label="${label}"]//goa-input`);
  }

  formListWithDetailDependantDateInput(label) {
    return cy.xpath(`//*[contains(@data-testid, "object-list-wrapper")]//goa-form-item[@label="${label}"]//goa-input`);
  }

  formListWithDetailContinueButton() {
    return cy.xpath('//*[contains(@data-testid, "object-list-wrapper")]//goa-button[@testid="next-list-button"]');
  }

  formSuccessCallout() {
    return cy.xpath('//goa-callout[@type="success"]');
  }

  formSummaryPageControlValues(pageName) {
    return cy.xpath(
      `//div[text()="${pageName}"]/parent::div/following-sibling::*//*[contains(@data-testid, "review-control")]`
    );
  }

  //pageName is case sensitive and arrayName is lower case
  formSummaryPageObjectListItems(pageName, arrayName) {
    return cy.xpath(
      `//div[text()="${pageName}"]/ancestor::div[contains(@class,"review-section")]/goa-table/table/tbody/tr/td[1]//div[contains(text(), "${arrayName}")]/ancestor::goa-table/table/tbody/tr/td/div[2]//div[contains(@data-testid, "objectList-")]`
    );
  }

  formSummaryPageSectionRows(pageName) {
    return cy.xpath(
      `//div[text()="${pageName}"]/ancestor::div[contains(@class,"review-section")]/goa-table/table/tbody/tr`
    );
  }

  formSummaryPageSectionRowLabel(pageName, label) {
    return cy.xpath(
      `//div[text()="${pageName}"]/ancestor::div[contains(@class,"review-section")]/goa-table/table/tbody/tr/td[1]//div[contains(text(), "${label}")]`
    );
  }

  formSummaryPageSectionSubsectionRowLabel(pageName, subsectionLabel, label) {
    return cy.xpath(
      `//div[text()="${pageName}"]/ancestor::div[contains(@class,"review-section")]/goa-table/table/tbody/tr/td//*[text()="${subsectionLabel}"]/ancestor::tbody//div[contains(text(), "${label}")]`
    );
  }

  formSummaryPageSectionRowValue(pageName, label) {
    return cy.xpath(
      `//div[text()="${pageName}"]/ancestor::div[contains(@class,"review-section")]/goa-table/table/tbody/tr/td[1]//div[contains(text(), "${label}")]/ancestor::td//div[contains(@data-testid,"review-value")]`
    );
  }

  formSummaryPageSectionSubsectionRowValueForNameControl(pageName, subsectionLabel, label) {
    return cy.xpath(
      `//div[text()="${pageName}"]/ancestor::div[contains(@class,"review-section")]/goa-table/table/tbody/tr/td//*[text()="${subsectionLabel}"]/ancestor::tbody//div[contains(text(), "${label}")]/ancestor::td//div[2]/div`
    );
  }

  formSummaryPageSectionSubsectionRowValueForAddressControl(pageName, subsectionLabel, label) {
    return cy.xpath(
      `//div[text()="${pageName}"]/ancestor::div[contains(@class,"review-section")]/goa-table/table/tbody/tr/td//*[text()="${subsectionLabel}"]/ancestor::tbody//div[contains(text(), "${label}")]/ancestor::td//div[2]`
    );
  }

  formSummaryPageSectionRowValueError(pageName, label) {
    return cy.xpath(
      `//div[text()="${pageName}"]/ancestor::div[contains(@class,"review-section")]/goa-table/table/tbody/tr/td[1]//div[contains(text(), "${label}")]/ancestor::td//div[contains(@data-testid,"review-value")]/following-sibling::goa-form-item[@error]`
    );
  }

  formSummaryPageValidationError(pageName, label) {
    return cy.xpath(
      `//div[text()="${pageName}"]/ancestor::div[contains(@class,"review-section")]//div[text()="${label}"]/ancestor::td//goa-form-item[@error]`
    );
  }

  formRadioGroup(question) {
    return cy.xpath(`//goa-form-item[@label="${question}"]//goa-radio-group`);
  }

  formSummaryPagePDFDownloadLinkIcon() {
    return cy.xpath(
      '//div[@class="link"]/div[text()="Download PDF copy"]/following-sibling::goa-icon-button[@icon="download"]'
    );
  }

  formNotAvailableCallout() {
    return cy.xpath('//goa-callout[contains(@heading,"Form not available")]');
  }

  ProcessingYourApplicationCallout() {
    return cy.xpath('//goa-callout[contains(@heading,"We\'re processing your application") and @type="success"]');
  }

  formTitle() {
    return cy.get('goa-text[size="heading-xl"]');
  }

  formApplicationProgressText() {
    return cy.xpath('//h3[text()="Application Progress"]/following-sibling::div[1]/div[1]');
  }

  formTaskLink(taskName) {
    return cy.xpath(`//a[@href and text()="${taskName}"]`);
  }

  formTaskStatus(taskName) {
    return cy.xpath(`//a[@href and text()="${taskName}"]/parent::td/following-sibling::td//goa-badge`);
  }

  formStepIndicator() {
    return cy.xpath('//h3[contains(text(),"Step")]');
  }

  formBackToOverviewLink(label) {
    return cy.xpath(`//button[@data-testid="back-to-tasks" and text()="${label}"]`);
  }

  formTaskListStepPageNextButton() {
    return cy.xpath('//goa-button[@testid="pages-save-continue-btn"]');
  }

  formTaskListAllLinks() {
    return cy.xpath('//tbody//a[@href]');
  }

  formSectionTitle(sectionTitle) {
    return cy.xpath(`//tbody/tr/td/goa-text [text()="${sectionTitle}"]`);
  }

  formFullNameFirstNameField(label) {
    return cy.xpath(
      `//h3[text()="${label}"]//following-sibling::goa-container//goa-form-item[@label="First name"]/goa-input`
    );
  }

  formFullNameMiddleNameField(label) {
    return cy.xpath(
      `//h3[text()="${label}"]//following-sibling::goa-container//goa-form-item[@label="Middle name"]/goa-input`
    );
  }

  formFullNameLastNameField(label) {
    return cy.xpath(
      `//h3[text()="${label}"]//following-sibling::goa-container//goa-form-item[@label="Last name"]/goa-input`
    );
  }

  formFullNameDobFirstNameField(label) {
    return cy.xpath(
      `//h3[text()="${label}"]//following-sibling::goa-container//goa-form-item[@label="First name"]/goa-input`
    );
  }

  formFullNameDobMiddleNameField(label) {
    return cy.xpath(
      `//h3[text()="${label}"]//following-sibling::goa-container//goa-form-item[@label="Middle name"]/goa-input`
    );
  }

  formFullNameDobLastNameField(label) {
    return cy.xpath(
      `//h3[text()="${label}"]//following-sibling::goa-container//goa-form-item[@label="Last name"]/goa-input`
    );
  }

  formFullNameDobDateOfBirthField(label) {
    return cy.xpath(
      `//h3[text()="${label}"]//following-sibling::goa-container//goa-form-item[@label="Date of birth"]/goa-input`
    );
  }

  formAlbertaPostalAddressStreetField(label) {
    return cy.xpath(
      `//h3[text()="${label}"]//following-sibling::goa-container//goa-form-item[@label="Street address or P.O. box"]//goa-input`
    );
  }

  formAlbertaPostalAddressCityField(label) {
    return cy.xpath(
      `//h3[text()="${label}"]//following-sibling::goa-container//goa-form-item[@label="City"]/goa-input`
    );
  }

  formAlbertaPostalAddressPostalCodeField(label) {
    return cy.xpath(
      `//h3[text()="${label}"]//following-sibling::goa-container//goa-form-item[@label="Postal code"]/goa-input`
    );
  }

  formCanadianPostalAddressStreetField(label) {
    return cy.xpath(
      `//h3[text()="${label}"]//following-sibling::goa-container//goa-form-item[@label="Street address or P.O. box"]//goa-input`
    );
  }

  formCanadianPostalAddressCityField(label) {
    return cy.xpath(
      `//h3[text()="${label}"]//following-sibling::goa-container//goa-form-item[@label="City"]/goa-input`
    );
  }

  formCanadianPostalAddressProvinceDropdown(label) {
    return cy.xpath(
      `//h3[text()="${label}"]//following-sibling::goa-container//goa-form-item[@label="Province"]//goa-dropdown`
    );
  }

  formCanadianPostalAddressPostalCodeField(label) {
    return cy.xpath(
      `//h3[text()="${label}"]//following-sibling::goa-container//goa-form-item[@label="Postal code"]/goa-input`
    );
  }

  formObjectListAddButton(label) {
    return cy.xpath(`//h3[text()="${label}"]/following-sibling::div//goa-button[contains(@testid,"${label}")]`);
  }

  formObjectListFormItem(label, rowNumber, fieldNumber) {
    return cy.xpath(
      `(//h3[text()="${label}"]/ancestor::div[contains(@data-testid,"object-list-wrapper")]//tbody/tr[${rowNumber}]//goa-form-item)[${fieldNumber}]`
    );
  }

  formListWithDetailFormItem(label, index) {
    return cy.xpath(
      `(//h3[text()="${label}"]/ancestor::div[contains(@data-testid,"object-list-wrapper")]//goa-form-item)[${index}]`
    );
  }

  formSummaryFieldChangeLink(pageName, label) {
    return cy.xpath(
      `//div[text()="${pageName}"]/ancestor::div[contains(@class,"review-section")]/goa-table/table/tbody/tr/td[1]//div[contains(text(), "${label}")]/ancestor::td//button[text()="Change"]`
    );
  }

  accessRequestHeading() {
    return cy.get('main h1');
  }

  accessRequestSubmitButton() {
    return cy.get('goa-button[testid="access-request-submit"]');
  }

  accessRequestCancelButton() {
    return cy.get('goa-button[testid="access-request-cancel"]');
  }

  accessRequestRestartButton() {
    return cy.get('goa-button[testid="access-request-restart"]');
  }

  accessRequestCallout(testId: string) {
    return cy.get(`goa-callout[testid="${testId}"]`);
  }

  appSignOutButton() {
    return cy.get('goa-button').filter((_index, button) => button.textContent?.trim() === 'Sign out');
  }

  formAdminTagFilter(timeout?: number) {
    return timeout === undefined ? cy.get('goa-dropdown[name="tag"]') : cy.get('goa-dropdown[name="tag"]', { timeout });
  }

  formAdminLoadDefinitionsButton() {
    return cy.get('goa-icon-button[testid="load-definitions"]');
  }

  formAdminDefinitionRow(definitionId: string) {
    return cy.xpath(`//table//tbody/tr[td[1][normalize-space(.)="${definitionId}"]]`);
  }

  formAdminSelectDefinitionButton(definitionId: string) {
    return this.formAdminDefinitionRow(definitionId).find('goa-button');
  }

  formAdminDefinitionHeading() {
    return cy.get('[data-testid="definition-heading"]');
  }

  formAdminAccessRequestsTab() {
    return cy.get('goa-tabs[testid="definition-tabs"]');
  }

  formAdminAccessRequestsForbiddenCallout() {
    return cy.get('goa-callout[testid="access-requests-forbidden"]');
  }

  formAdminAccessRequestStatusFilter() {
    return cy.get('goa-dropdown[testid="access-request-status"]');
  }

  formAdminAccessRequestRow(email: string) {
    return cy.xpath(`//goa-table[@testid="access-requests-table"]//tbody/tr[td[normalize-space(.)="${email}"]]`);
  }

  formAdminAccessRequestApplicant() {
    return cy.get('[data-testid="access-request-applicant"]');
  }

  formAdminAccessRequestStatus() {
    return cy.get('[data-testid="access-request-status-value"]');
  }

  formAdminAccessRequestReviewComment() {
    return cy.get('goa-textarea[testid="access-request-comment"]');
  }

  formAdminAccessRequestReviewCommentText() {
    return cy.get('[data-testid="access-request-review-comment"]');
  }

  formAdminAccessRequestReviewButton(decision: 'Approve' | 'Reject') {
    const testId = decision === 'Approve' ? 'access-request-approve' : 'access-request-reject';
    return cy.get(`goa-button[testid="${testId}"]`);
  }

  formAdminAccessRequestReviewConfirmButton() {
    return cy.get('goa-button[testid="access-request-review-confirm"]');
  }

  formAdminAccessRequestSubmittedOn() {
    return cy.xpath('//goa-form-item[@label="Submitted on"]');
  }

  tenantAdminEventLogMenuItem() {
    return cy.xpath('//nav//*[@data-testid="menu-eventLog"]');
  }

  eventLogFiltersToggle() {
    return cy.get('goa-button[testid="event-log-filters-toggle"]');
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

  eventLogSearchButton() {
    return cy.get('goa-button[testid="event-log-filter-search"]');
  }

  eventLogRows() {
    return cy.get('tbody').find('tr');
  }

  eventLogNotificationRows() {
    return this.eventLogRows().filter((_index, row) => {
      const namespace = row.querySelector('td[headers="namespace"]')?.textContent?.trim();
      const name = row.querySelector('td[headers="name"]')?.textContent?.trim();
      return namespace === 'notification-service' && name === 'notification-sent';
    });
  }

  eventLogDetailsToggle(row: JQuery<HTMLElement>) {
    return cy.wrap(row).find('goa-icon-button[testid="toggle-details-visibility"]');
  }

  eventLogDetails() {
    return cy.get('td.event-details');
  }

  formAdminDefinitionRows() {
    return cy.get('goa-table tbody tr');
  }

  formAdminMainContent() {
    return cy.get('main');
  }

  formAdminAccessRequestReviewedOn() {
    return cy.get('goa-form-item[label="Reviewed on"]');
  }

  accessRequestConsentCheckbox() {
    return cy.get('goa-checkbox[testid="declaration-checkbox-test-id"]');
  }
}

export default FormsPage;
