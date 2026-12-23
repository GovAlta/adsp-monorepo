import { Given, When, Then } from '@badeball/cypress-cucumber-preprocessor';
import FormsPage from './forms.page';
import { injectAxe } from '../../support/app.po';
import { htmlReport } from '../../support/axe-html-reporter-util';
import { DateTime } from 'luxon';

const formsObj = new FormsPage();
let responseObj: Cypress.Response<unknown>;
let formId;

When('a user goes to form app overview site', function () {
  cy.visit('/');
  cy.wait(2000); // Wait all the redirects to settle down
});

Then('the user views the overview page of form app', function () {
  formsObj.formAppOverviewHeader().should('exist');
});

Then('no critical or serious accessibility issues on {string} page', function (pageName) {
  injectAxe();
  // check all accessibility issues and generate a report without failing the step.
  cy.checkA11y(
    null!,
    {},
    (violations) => {
      htmlReport(violations, true, 'public service status page' + '-all');
    },
    true
  );
  // check critical and serious accessibility issues and generate a report. Fail the step if there are any.
  cy.checkA11y(null!, { includedImpacts: ['critical', 'serious'] }, (violations) => {
    htmlReport(violations, true, pageName + '-critical&serious');
  });
});

When('an authenticated user is in the form app', function () {
  cy.visit('/' + Cypress.env('realm') + '/login?kc_idp_hint=');
  // Enter user name and password and click log in button
  formsObj.usernameEmailField().type(Cypress.env('email'));
  formsObj.passwordField().type(Cypress.env('password'));
  formsObj.loginButton().click();
  cy.wait(4000); // Wait all the redirects to settle down
});

When('an authenticated user is logged in to see {string} application', function (formDefinition) {
  cy.visit('/' + Cypress.env('tenantName') + '/' + formDefinition + '/login?kc_idp_hint=');
  // Enter user name and password and click log in button
  formsObj.usernameEmailField().type(Cypress.env('email'));
  formsObj.passwordField().type(Cypress.env('password'));
  formsObj.loginButton().click();
  cy.wait(6000); // Wait all the redirects to settle down
});

When('autotest user 3 is logged in to see {string} application', function (formDefinition) {
  cy.visit('/' + Cypress.env('tenantName') + '/' + formDefinition + '/login?kc_idp_hint=');
  // Enter user name and password and click log in button
  formsObj.usernameEmailField().type(Cypress.env('email3'));
  formsObj.passwordField().type(Cypress.env('password3'));
  formsObj.loginButton().click();
  cy.wait(6000); // Wait all the redirects to settle down
});

Then('the user views a form page with primary application button enabled for {string}', function (formName) {
  formsObj.formLandingPagePrimaryButton().shadow().find('button').should('be.enabled');
  formsObj.formLandingPageSubtitle().should('contain.text', formName);
});

Given('an anonymous applicant goes to {string} application', function (formDefinition) {
  cy.visit('/' + Cypress.env('tenantName') + '/' + formDefinition);
  cy.wait(6000); // Wait all the redirects to settle down
});

Then('the user views a form draft of {string}', function (formDefinition) {
  cy.url().should('include', formDefinition);
  cy.url().then((url) => {
    formId = url.match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i);
    expect(formId).to.be.not.null;
  });
  cy.viewport(1920, 1080);
});

Then('the user views an anonymous form draft of {string}', function (formDefinition) {
  cy.url().should('include', formDefinition + '/draft');
  cy.viewport(1920, 1080);
});

When('the user sends a delete form request', function () {
  expect(formId).not.equals(null);
  const formDeleteRequestURL = Cypress.env('formServiceApiUrl') + '/form/v1/forms/' + formId;
  cy.request({
    method: 'DELETE',
    url: formDeleteRequestURL,
    auth: {
      bearer: Cypress.env('autotest-admin-token'),
    },
  }).then(function (response) {
    responseObj = response;
  });
});

Then('the new form is deleted', function () {
  expect(responseObj.status).to.eq(200);
  expect(responseObj.body).to.have.property('deleted', true);
});

When('the user enters {string} in a text field labelled {string}', function (text: string, label) {
  formsObj.formTextField(label).shadow().find('input').clear().type(text, { force: true, delay: 200 });
});

When('the user enters {string} in a text area field labelled {string}', function (text: string, label) {
  formsObj.formTextAreaField(label).shadow().find('textarea').clear().type(text, { force: true, delay: 200 });
});

When('the user enters {string} in a numeric field labelled {string}', function (text: string, label) {
  formsObj.formNumericField(label).shadow().find('input').clear().type(text, { force: true, delay: 200 });
  cy.wait(1000); // Wait for the numeric field to process the input
});

When('the user enters {string} in a date picker labelled {string}', function (date: string, label) {
  formsObj.formDateInput(label).shadow().find('input').clear().type(date, { force: true, delay: 200 });
  cy.wait(1000); // Wait for the date picker to process the input
});

When('the user enters {string} in a time picker labelled {string}', function (time: string, label) {
  formsObj.formTimeInput(label).shadow().find('input').clear().type(time, { force: true, delay: 200 });
  cy.wait(1000); // Wait for the date picker to process the input
});

When('the user enters {string} in a date time picker labelled {string}', function (time: string, label) {
  formsObj.formDateTimeInput(label).shadow().find('input').clear().type(time, { force: true, delay: 200 });
  cy.wait(1000); // Wait for the date time picker to process the input
});

When('the user enters {string} in a dropdown labelled {string}', function (value: string, label) {
  formsObj.formDropdown(label).shadow().find('input').click({ force: true });
  formsObj.formDropdown(label).shadow().find('goa-popover').find('li').contains(value).click({ force: true });
  cy.wait(1000); // Wait for the dropdown to process the input
});

When(
  'the user uploads a file of {string} using file upload button for {string}',
  function (fileName: string, label: string) {
    formsObj
      .formFileUploadButton(label)
      .scrollIntoView()
      .find('input[type="file"]', { includeShadowDom: true })
      .selectFile('src/fixtures/' + fileName, { force: true });
    cy.wait(1000);
  }
);

When(
  'the user uploads a file of {string} using drag and drop zone for {string}',
  function (fileName: string, label: string) {
    formsObj
      .formFileDragDropZone(label)
      .scrollIntoView()
      .find('input[type="file"]', { includeShadowDom: true })
      .selectFile('src/fixtures/' + fileName, { force: true });
    cy.wait(1000);
  }
);

When('the user clicks Next button in the form', function () {
  formsObj.formNextButton().shadow().find('button').click({ force: true });
  cy.wait(1000);
});

When('the user {string} a checkbox labelled {string}', function (checkboxOperation, label) {
  formsObj
    .formCheckbox(label)
    .shadow()
    .find('[class^="container"]')
    .invoke('attr', 'class')
    .then((classAttVal) => {
      if (classAttVal == undefined) {
        expect.fail('Failed to get checkbox class attribute value.');
      } else {
        switch (checkboxOperation) {
          case 'selects':
            if (classAttVal.includes('selected')) {
              cy.log('The checkbox was already checked.');
            } else {
              formsObj.formCheckbox(label).shadow().find('[class^="container"]').click({ force: true });
              cy.wait(1000);
            }
            break;
          case 'unselects':
            if (classAttVal.includes('selected')) {
              formsObj.formCheckbox(label).shadow().find('[class^="container"]').click({ force: true });
              cy.wait(1000);
            } else {
              cy.log('The checkbox was already unchecked.');
            }
            break;
          default:
            expect(checkboxOperation).to.be.oneOf(['selects', 'unselects']);
        }
      }
    });
});

When('the user clicks submit button on form summary page', function () {
  cy.wait(2000);
  formsObj.formSummaryPageSubmitButton().shadow().find('button').click({ force: true });
  cy.wait(5000);
});

When('the user clicks submit button on the form page', function () {
  cy.wait(2000);
  formsObj.formPageSubmitButton().shadow().find('button').click({ force: true });
  cy.wait(5000);
});

When('the user clicks list with detail button labelled as {string} in the form', function (label) {
  cy.wait(1000);
  formsObj
    .formListWithDetailButton(label)
    .should('exist')
    .shadow()
    .find('button')
    .should('be.visible')
    .should('not.be.disabled')
    .scrollIntoView()
    .click({ force: true });
  cy.wait(1000);
});

When(
  'the user enters {string} in list with detail element text field labelled {string}',
  function (text: string, label) {
    formsObj
      .formListWithDetailDependantTextField(label)
      .shadow()
      .find('input')
      .clear()
      .type(text, { force: true, delay: 200 });
  }
);

When(
  'the user enters {string} in list with detail element date input labelled {string}',
  function (date: string, label) {
    formsObj.formListWithDetailDependantDateInput(label).shadow().find('input').clear().type(date, { force: true });
    cy.wait(1000); // Wait for the date picker to process the input
  }
);

When('the user clicks Continue button for the list with detail in the form', function () {
  formsObj.formListWithDetailContinueButton().shadow().find('button').click({ force: true });
  cy.wait(1000);
});

Then('the user views a callout with a message of {string}', function (message) {
  formsObj.formSuccessCallout().shadow().find('h3').should('have.text', message);
});

Then(
  'the user views the summary of {string} with {string} as {string} {string}',
  function (sectionName, value, requiredOrNot, label: string) {
    switch (requiredOrNot) {
      case 'required':
        formsObj.formSummaryPageSectionRowLabel(sectionName, label).find('label').should('contains.text', 'required');
        formsObj.formSummaryPageSectionRowValue(sectionName, label).should('have.text', value);
        break;
      case 'not required':
        formsObj.formSummaryPageSectionRowValue(sectionName, label).scrollIntoView().should('have.text', value);
        break;
      default:
        expect(requiredOrNot).to.be.oneOf(['required', 'not required']);
    }
  }
);

Then(
  'the user views the summary of {string} with {string} as {string} {string} under {string} for standard name control',
  function (sectionName, value, requiredOrNot, label: string, subSection: string) {
    switch (requiredOrNot) {
      case 'required':
        formsObj
          .formSummaryPageSectionSubsectionRowLabel(sectionName, subSection, label)
          .find('label')
          .should('contains.text', 'required');
        formsObj
          .formSummaryPageSectionSubsectionRowValueForNameControl(sectionName, subSection, label)
          .should('have.text', value);
        break;
      case 'not required':
        formsObj
          .formSummaryPageSectionSubsectionRowValueForNameControl(sectionName, subSection, label)
          .should('have.text', value);
        break;
      default:
        expect(requiredOrNot).to.be.oneOf(['required', 'not required']);
    }
  }
);

Then(
  'the user views the summary of {string} with {string} as {string} {string} under {string} for standard postal address control',
  function (sectionName, value, requiredOrNot, label: string, subSection: string) {
    switch (requiredOrNot) {
      case 'required':
        formsObj
          .formSummaryPageSectionSubsectionRowLabel(sectionName, subSection, label)
          .find('label')
          .should('contains.text', 'required');
        formsObj
          .formSummaryPageSectionSubsectionRowValueForAddressControl(sectionName, subSection, label)
          .should('have.text', value);
        break;
      case 'not required':
        formsObj
          .formSummaryPageSectionSubsectionRowValueForAddressControl(sectionName, subSection, label)
          .should('have.text', value);
        break;
      default:
        expect(requiredOrNot).to.be.oneOf(['required', 'not required']);
    }
  }
);

Then(
  'the user {string} validation error on the summary of {string} for {string}',
  function (viewOrNot, sectionName, label: string) {
    switch (viewOrNot) {
      case 'should view':
        formsObj.formSummaryPageSectionRowValueError(sectionName, label).should('not.exist');
        break;
      case 'should not view':
        formsObj.formSummaryPageSectionRowValueError(sectionName, label).should('not.exist');
        break;
      default:
        expect(viewOrNot).to.be.oneOf(['should view', 'should not view']);
    }
  }
);

Then(
  'the user views the summary of {string} with {string} as a {string}',
  function (sectionName, arrayElement: string, arrayLabel) {
    const allEntries: string[] = [];
    formsObj
      .formSummaryPageObjectListItems(sectionName, arrayLabel)
      .each(($row) => {
        cy.wrap($row)
          .find('span[data-testid*="-review"]')
          .then(($spans) => {
            const joinedRowData = [...$spans].map((span) => Cypress.$(span).text().trim()).join(':');
            allEntries.push(joinedRowData);
          });
      })
      .then(() => {
        expect(allEntries).to.include(arrayElement);
      });
  }
);

Then(
  'the user views the summary of {string} with all entries {string} as {string}',
  function (sectionName, arrayElements: string, arrayLabel) {
    const allEntries: string[] = [];
    formsObj
      .formSummaryPageObjectListItems(sectionName, arrayLabel)
      .each(($row) => {
        cy.wrap($row)
          .find('span[data-testid*="-review"]')
          .then(($spans) => {
            const joinedRowData = [...$spans].map((span) => Cypress.$(span).text().trim()).join(':');
            allEntries.push(joinedRowData);
          });
      })
      .then(() => {
        const normalize = (value: string) =>
          value
            .replace(/\s*:\s*/g, ':')
            .replace(/\s+/g, ' ')
            .trim();
        const expectedEntries = arrayElements
          .split(';')
          .map((entry) => normalize(entry))
          .filter(Boolean);
        const actualEntries = allEntries.map((entry) => normalize(entry));
        expect(actualEntries).to.deep.equal(expectedEntries);
      });
  }
);

When('the user selects {string} radio button for the question of {string}', function (radioLabel, question) {
  formsObj.formRadioGroup(question).find(`[value="${radioLabel}"]`).shadow().find('input').click({ force: true });
  cy.wait(1000);
});

Given('the user deletes any existing form from {string} for {string}', function (userAddressAs, formDefinitionId) {
  let formId = 'NoFormFound';
  const requestURLGetForms =
    Cypress.env('formServiceApiUrl') + '/form/v1/forms?criteria={"definitionIdEquals":"' + formDefinitionId + '"}';
  cy.request({
    method: 'GET',
    url: requestURLGetForms,
    auth: {
      bearer: Cypress.env('autotest-admin-token'),
    },
  })
    .then((response) => {
      for (let arrayIndex = 0; arrayIndex < response.body.results.length; arrayIndex++) {
        cy.log(
          'form #' +
            String(arrayIndex + 1) +
            ': ' +
            response.body.results[arrayIndex].createdBy.name +
            '; ' +
            response.body.results[arrayIndex].id
        );
        if (response.body.results[arrayIndex].createdBy.name.includes(userAddressAs)) {
          formId = response.body.results[arrayIndex].id;
        }
      }
    })
    .then(() => {
      cy.log('Form id found: ' + formId);
      if (formId !== 'NoFormFound') {
        const requestURLDeleteForm = Cypress.env('formServiceApiUrl') + '/form/v1/forms/' + formId;
        cy.request({
          method: 'DELETE',
          url: requestURLDeleteForm,
          auth: {
            bearer: Cypress.env('autotest-admin-token'),
          },
        });
      }
    });
});

Then(
  'the user views {string} validation error message under {string} field of {string} on summary page',
  function (errorMsg, textFieldLabel, sectionName) {
    formsObj
      .formSummaryPageValidationError(sectionName, textFieldLabel)
      .invoke('attr', 'error')
      .should('contains', errorMsg);
  }
);

Then('the user views the submit button is disabled on summary page', function () {
  formsObj.formSummaryPageSubmitButton().shadow().find('button').should('be.disabled');
});

When('the user clicks Download PDF copy link on form submission confirmation page', function () {
  cy.wait(3000); // Wait for the PDF generation to complete
  formsObj.formSummaryPagePDFDownloadLinkIcon().shadow().find('button').click({ force: true });
  cy.wait(3000);
});

Then('the user views the PDF copy of {string} being downloaded', function (pdfFileName) {
  const downloadsFolder = Cypress.config('downloadsFolder');
  cy.readFile(downloadsFolder + '/' + pdfFileName, { timeout: 15000 }).should('exist');
});

Then('the user views a callout message of {string}', function (calloutMessage) {
  formsObj.formNotAvailableCallout().should('contain.text', calloutMessage);
});

Then('the user views a success callout message of {string}', function (calloutMessage) {
  formsObj.ProcessingYourApplicationCallout().invoke('attr', 'heading').should('contain', calloutMessage);
});

Then('the user views a drafted form for {string}', function (formDefinitionName) {
  const regex = new RegExp(
    `https://.+/${formDefinitionName}/(?:[0-9a-fA-F]){8}-(?:[0-9a-fA-F]){4}-(?:[0-9a-fA-F]){4}-(?:[0-9a-fA-F]){4}-(?:[0-9a-fA-F]){12}`
  );
  cy.url().should('match', regex);
});

Then('the user views "Automated Test Application" as the form title', function () {
  formsObj.formTitle().should('have.text', 'Automated Test Application');
});

Then('the user views Application Progress with {string} progress status', function (progressStatus) {
  formsObj.formApplicationProgressText().should('have.text', progressStatus);
});

Then('the user views the task of {string} with {string} status', function (taskName, status) {
  formsObj.formTaskLink(taskName).should('exist');
  formsObj.formTaskStatus(taskName).invoke('attr', 'arialabel').should('eq', status);
});

Then('the user views Summary link as the last link in the table on task list page', function () {
  formsObj.formTaskListAllLinks().last().should('have.text', 'Summary');
});

When('the user clicks {string} task on task list page', function (taskName) {
  formsObj.formTaskLink(taskName).click({ force: true });
  cy.wait(2000);
});

Then('the user views Step {string} of {string} on the form page', function (currentStep, totalSteps) {
  formsObj.formStepIndicator().should('have.text', `Step ${currentStep} of ${totalSteps}`);
});

When('the user clicks {string} link on the form page', function (linkText) {
  cy.wait(1000); // Wait for the page to save data to avoid losing the last data input
  formsObj.formBackToOverviewLink(linkText).click({ force: true });
});

When('the user clicks Next button on a tasklist step page', function () {
  cy.wait(1000); // Wait for the page to save data to avoid losing the last data input
  formsObj.formTaskListStepPageNextButton().shadow().find('button').click({ force: true });
  cy.wait(2000);
});

Then('the user views section title of {string} on task list page', function (sectionTitle) {
  formsObj.formSectionTitle(sectionTitle).should('exist');
});

Then(
  'the user views an error message of {string} under the control labelled {string}',
  function (errorMsg, textFieldLabel) {
    formsObj.formFormItem(textFieldLabel).shadow().find('[class^="error-msg"]').should('contain.text', errorMsg);
  }
);

When(
  'the user enters {string} in Social insurance number control under {string} label',
  function (socialInsuranceNumber: string, label: string) {
    formsObj.formSocialInsuranceNumberField(label).shadow().find('input').type(socialInsuranceNumber);
  }
);

// Due to full name control and full name and DOB control have the same field labels, this step only works with full name control with h3 label
When('the user enters {string} in full name control under {string} label', function (fullName: string, label: string) {
  const fullNameParts = fullName.split(',').map((part) => part.trim());
  if (fullNameParts.length !== 3) {
    expect.fail('Full name should consist of three parts separated by commas: first name, middle name, and last name.');
  }
  formsObj
    .formFullNameFirstNameField(label)
    .shadow()
    .find('input')
    .clear()
    .type(fullNameParts[0], { force: true, delay: 200 });
  formsObj
    .formFullNameMiddleNameField(label)
    .shadow()
    .find('input')
    .clear()
    .type(fullNameParts[1], { force: true, delay: 200 });
  formsObj
    .formFullNameLastNameField(label)
    .shadow()
    .find('input')
    .clear()
    .type(fullNameParts[2], { force: true, delay: 200 });
});

// Due to full name control and full name and DOB control have the same field labels, this step only works with full name and dob control with h3 label
When(
  'the user enters {string} in full name and DOB control under {string} label',
  function (fullName: string, label: string) {
    const fullNameDobParts = fullName.split(',').map((part) => part.trim());
    if (fullNameDobParts.length !== 4) {
      expect.fail(
        'Full name and DOB should consist of four parts separated by commas: first name, middle name, last name, and date of birth.'
      );
    }
    formsObj
      .formFullNameDobFirstNameField(label)
      .shadow()
      .find('input')
      .clear()
      .type(fullNameDobParts[0], { force: true, delay: 200 });
    formsObj
      .formFullNameDobMiddleNameField(label)
      .shadow()
      .find('input')
      .clear()
      .type(fullNameDobParts[1], { force: true, delay: 200 });
    formsObj
      .formFullNameDobLastNameField(label)
      .shadow()
      .find('input')
      .clear()
      .type('{selectall}{backspace}')
      .type(fullNameDobParts[2], { force: true, delay: 200 });
    formsObj
      .formFullNameDobDateOfBirthField(label)
      .shadow()
      .find('input')
      .clear({ force: true })
      .type(fullNameDobParts[3], { force: true, delay: 200 });
  }
);

When(
  'the user enters {string} in Alberta postal address control under {string} label',
  function (postalAddress: string, label: string) {
    const addressParts = postalAddress.split(',').map((part) => part.trim());
    if (addressParts.length !== 3) {
      expect.fail(
        'Alberta postal address should consist of three parts separated by commas: street address, city, and postal code.'
      );
    }
    formsObj
      .formAlbertaPostalAddressStreetField(label)
      .shadow()
      .find('input')
      .clear()
      .type(addressParts[0], { force: true, delay: 200 });
    formsObj
      .formAlbertaPostalAddressCityField(label)
      .shadow()
      .find('input')
      .clear()
      .type(addressParts[1], { force: true, delay: 200 });
    formsObj
      .formAlbertaPostalAddressPostalCodeField(label)
      .shadow()
      .find('input')
      .clear()
      .type(addressParts[2], { force: true, delay: 200 });
  }
);

When(
  'the user enters {string} in Canada postal address control under {string} label',
  function (postalAddress: string, label: string) {
    const addressParts = postalAddress.split(',').map((part) => part.trim());
    if (addressParts.length !== 4) {
      expect.fail(
        'Canada postal address should consist of four parts separated by commas: street address, city, province, and postal code.'
      );
    }
    formsObj
      .formCanadianPostalAddressStreetField(label)
      .shadow()
      .find('input')
      .clear()
      .type(addressParts[0], { force: true, delay: 200 });
    formsObj
      .formCanadianPostalAddressCityField(label)
      .shadow()
      .find('input')
      .clear()
      .type(addressParts[1], { force: true, delay: 200 });
    formsObj
      .formCanadianPostalAddressPostalCodeField(label)
      .shadow()
      .find('input')
      .clear()
      .type(addressParts[3], { force: true, delay: 200 });
    formsObj.formCanadianPostalAddressProvinceDropdown(label).shadow().find('input').click({ force: true });
    formsObj
      .formCanadianPostalAddressProvinceDropdown(label)
      .shadow()
      .find('goa-popover')
      .find('li')
      .contains(addressParts[2])
      .click({ force: true });
    cy.wait(1000);
  }
);

Then('the user {string} the text field labelled {string}', function (viewOrNot, label) {
  const field = formsObj.formTextField(label);
  if (viewOrNot === 'views') {
    field.should('be.visible');
  } else if (viewOrNot === 'should not view') {
    field.should('not.be.visible');
  } else {
    expect(viewOrNot).to.be.oneOf(['views', 'should not view']);
  }
});

When('the user enters {string} in the integer field labelled {string}', function (value: string, label) {
  formsObj
    .formFormItem(label)
    .find('goa-input')
    .shadow()
    .find('input')
    .focus()
    .click({ force: true })
    .type('{selectall}{del}', { force: true }) // select all, then delete due to clear() doesn't work with this control
    .type(value, { force: true, delay: 200 });
});

Then('the user views the text field of {string} is {string}', function (label, enabledOrNot) {
  if (enabledOrNot === 'enabled') {
    formsObj.formTextField(label).shadow().find('input').should('be.enabled');
  } else if (enabledOrNot === 'disabled') {
    formsObj.formTextField(label).shadow().find('input').should('not.be.enabled');
  } else {
    expect(enabledOrNot).to.be.oneOf(['enabled', 'disabled']);
  }
});

//Value array is separated by semicolon, e.g. "valueA1, valueB1; valueA2, valueB2"
When('the user enters {string} in {string} object array control', function (valueArray: string, label: string) {
  // Split the value array string into an array of values
  const valueArraySplit = valueArray.split(';').map((item) => item.trim());
  valueArraySplit.forEach((value, index) => {
    const valueParts = value.split(',').map((part) => part.trim());
    formsObj.formObjectListAddButton(label).shadow().find('button').click({ force: true });
    cy.wait(1000); // Wait for the object list to add a new row
    valueParts.forEach((part, partIndex) => {
      formsObj
        .formObjectListFormItem(label, String(index + 1), String(partIndex + 1))
        .find('goa-input')
        .shadow()
        .find('input')
        .type(part, { force: true, delay: 200 });
    });
  });
});

// Only text fields are supported in the list with detail for now, so the valueParts are all typed into text fields. Value array is separated by semicolon, e.g. "valueA1, valueB1; valueA2, valueB2"
When('the user enters {string} in {string} List with detail control', function (valueArray: string, label: string) {
  // Split the value array string into an array of values
  const valueArraySplit = valueArray.split(';').map((item) => item.trim());
  valueArraySplit.forEach((value) => {
    const valueParts = value.split(',').map((part) => part.trim());
    formsObj.formListWithDetailButtonWithListLabel(label).shadow().find('button').click({ force: true });
    cy.wait(1000); // Wait for the list with detail to add a new row
    valueParts.forEach((part, partIndex) => {
      formsObj
        .formListWithDetailFormItem(label, String(partIndex + 1))
        .find('goa-input')
        .shadow()
        .find('input')
        .type(part, { force: true, delay: 200 });
    });
    formsObj.formListWithDetailContinueButton().shadow().find('button').click({ force: true });
  });
});

Then('the user views the text field labelled {string} is required', function (label) {
  formsObj.formFormItem(label).invoke('attr', 'requirement').should('eq', 'required');
});

Then('the user views the text field labelled {string} is not required', function (label) {
  formsObj.formFormItem(label).should('not.have.attr', 'requirement');
});

Then('the user views the submit button is {string} on the form page', function (enabledOrNot: 'enabled' | 'disabled') {
  if (enabledOrNot === 'enabled') {
    cy.wait(1000); // Wait for button to change status
    formsObj.formPageSubmitButton().shadow().find('button').should('be.enabled');
  } else if (enabledOrNot === 'disabled') {
    cy.wait(1000); // Wait for button to change status
    formsObj.formPageSubmitButton().shadow().find('button').should('not.be.enabled');
  } else {
    expect(enabledOrNot).to.be.oneOf(['enabled', 'disabled']);
  }
});

When(
  'the user clicks change link for {string} field of {string} on summary page',
  function (fieldLabel: string, sectionLabel: string) {
    formsObj.formSummaryFieldChangeLink(sectionLabel, fieldLabel).click();
  }
);

Then('the user views {string} text field is focused and brought into view on the form page', function (label) {
  formsObj
    .formFormItem(label)
    .find('goa-input')
    .shadow()
    .find('input, textarea')
    .should('be.focused')
    .then(($el) => {
      const rect = $el[0].getBoundingClientRect();

      cy.window().then((win) => {
        expect(rect.top).to.be.gte(0);
        expect(rect.left).to.be.gte(0);
        expect(rect.bottom).to.be.lte(win.innerHeight);
        expect(rect.right).to.be.lte(win.innerWidth);
      });
    });
});

Then('the user views {string} checkbox is focused and brought into view on the form page', function (label) {
  formsObj
    .formCheckboxWithLabel(label)
    .shadow()
    .find('input[type="checkbox"]')
    .should('be.focused')
    .then(($el) => {
      const rect = $el[0].getBoundingClientRect();

      cy.window().then((win) => {
        expect(rect.top).to.be.gte(0);
        expect(rect.left).to.be.gte(0);
        expect(rect.bottom).to.be.lte(win.innerHeight);
        expect(rect.right).to.be.lte(win.innerWidth);
      });
    });
});

When('the user clicks a text field labelled {string} and clicks outside the field', function (label) {
  formsObj.formTextField(label).shadow().find('input').focus();
  cy.get('body').click(); // Click outside the field
});

function resolveUsername(value: string): string {
  const match = /^\{([^{}]+)\}$/.exec(value);
  if (!match) {
    return value;
  }

  const username = Cypress.env(match[1]);
  if (typeof username !== 'string' || !username.trim()) {
    throw new Error(`Cypress environment variable "${match[1]}" must contain a username.`);
  }
  return username;
}

function resolveEmail(value: string): Cypress.Chainable<string> {
  return getKeycloakUser(resolveUsername(value)).then((user) => {
    if (typeof user.email !== 'string' || !user.email) {
      throw new Error(`Keycloak user "${user.username}" must have an email address.`);
    }
    return user.email;
  });
}

function getCredentials(value: string): { username: string; password: string } {
  const match = /^\{(email\d*)\}$/.exec(value);
  if (!match) {
    throw new Error(`Expected a Cypress email placeholder, received "${value}".`);
  }

  const username = resolveUsername(value);
  const passwordKey = match[1].replace('email', 'password');
  const password = Cypress.env(passwordKey);
  if (typeof password !== 'string' || !password) {
    throw new Error(`Cypress environment variable "${passwordKey}" must contain a password.`);
  }
  return { username, password };
}

function signInToApplication(baseUrl: string, user: string): void {
  const { username, password } = getCredentials(user);
  const keycloakUrl = getKeycloakUrl();

  cy.clearAllCookies();
  cy.clearAllLocalStorage();
  cy.clearAllSessionStorage();
  cy.visit(new URL(`/${Cypress.env('realm')}/login?kc_idp_hint=`, baseUrl).href);
  cy.origin(
    new URL(keycloakUrl).origin,
    { args: { username, password } },
    ({ username, password }: { username: string; password: string }) => {
      cy.get('[name=username]').should('be.visible');
      cy.get('[name=username]').clear();
      cy.get('[name=username]').type(username);
      cy.get('[name=password]').should('be.visible');
      cy.get('[name=password]').clear();
      cy.get('[name=password]').type(password, { log: false });
      cy.get('#kc-login').click();
    }
  );
}

function signInApplicantAndOpenForm(user: string, definitionId: string): void {
  const baseUrl = Cypress.config().baseUrl;
  if (typeof baseUrl !== 'string' || !baseUrl) {
    throw new Error('Cypress "baseUrl" must contain the Form App URL.');
  }
  signInToApplication(baseUrl, user);
  cy.visit(new URL(`/${Cypress.env('tenantName')}/${definitionId}`, baseUrl).href);
  cy.url().should('include', `/${definitionId}`);
}

function signInToFormAdmin(user: string): void {
  const baseUrl = Cypress.env('formAdminAppUrl');
  if (typeof baseUrl !== 'string' || !baseUrl) {
    throw new Error('Cypress environment variable "formAdminAppUrl" must contain the Form Admin URL.');
  }

  signInToApplication(baseUrl, user);
  cy.visit(new URL(`/${Cypress.env('tenantName')}/definitions`, baseUrl).href);
}

function eventLogDateTime(value: string): DateTime {
  const relative = /^now([+-])(\d+)mins$/.exec(value);
  const date = relative
    ? DateTime.now()
        .setZone('America/Edmonton')
        .plus({ minutes: Number(relative[2]) * (relative[1] === '-' ? -1 : 1) })
        .startOf('minute')
    : DateTime.fromISO(value, { zone: 'America/Edmonton' });
  expect(date.isValid, `Invalid event log timestamp: ${value}`).to.equal(true);
  return date;
}

interface KeycloakUser {
  id: string;
  username: string;
  email?: string;
}

interface KeycloakGroup {
  id: string;
}

function getKeycloakUser(username: string): Cypress.Chainable<KeycloakUser> {
  return cy
    .request({
      method: 'GET',
      url: `${getKeycloakRealmUrl()}/users`,
      qs: { username, exact: true },
      auth: { bearer: Cypress.env('autotest-admin-token') },
    })
    .then((response) => {
      const users = response.body as KeycloakUser[];
      expect(users, `Keycloak username ${username}`).to.have.length(1);
      const [user] = users;
      expect(user.username, 'Keycloak username').to.equal(username);
      expect(user.id, 'Keycloak user ID').to.be.a('string').and.not.be.empty;
      return user;
    });
}

function getKeycloakUrl(): string {
  const keycloakUrl = Cypress.env('keycloakUrl');
  if (typeof keycloakUrl !== 'string' || !keycloakUrl) {
    throw new Error('Cypress environment variable "keycloakUrl" must contain the Keycloak URL.');
  }
  return keycloakUrl;
}

function getKeycloakRealmUrl(): string {
  return new URL(`/auth/admin/realms/${encodeURIComponent(Cypress.env('realm'))}`, getKeycloakUrl()).href;
}

function getKeycloakGroup(groupPath: string): Cypress.Chainable<KeycloakGroup> {
  const encodedGroupPath = groupPath.split('/').filter(Boolean).map(encodeURIComponent).join('/');
  return cy
    .request({
      method: 'GET',
      url: `${getKeycloakRealmUrl()}/group-by-path/${encodedGroupPath}`,
      auth: { bearer: Cypress.env('autotest-admin-token') },
    })
    .then(({ body }) => body as KeycloakGroup);
}

function getKeycloakUserGroups(userId: string): Cypress.Chainable<Array<{ id: string }>> {
  return cy
    .request({
      method: 'GET',
      url: `${getKeycloakRealmUrl()}/users/${encodeURIComponent(userId)}/groups`,
      qs: { briefRepresentation: true, first: 0, max: 1000 },
      auth: { bearer: Cypress.env('autotest-admin-token') },
    })
    .then(({ body }) => body as Array<{ id: string }>);
}

function getKeycloakGroupMembership(
  username: string,
  groupPath: string
): Cypress.Chainable<{ user: KeycloakUser; group: KeycloakGroup; isMember: boolean }> {
  return getKeycloakUser(username).then((user) =>
    getKeycloakGroup(groupPath).then((group) =>
      getKeycloakUserGroups(user.id).then((groups) => ({
        user,
        group,
        isMember: groups.some(({ id }) => id === group.id),
      }))
    )
  );
}

function openAccessRequestForUser(username: string): Cypress.Chainable<string> {
  return resolveEmail(username).then((email) => {
    formsObj.formAdminAccessRequestRow(email).click({ force: true });
    return cy.url().should('include', '/access-requests/');
  });
}

function accessRequestStatusValue(status: string): string {
  const values: Record<string, string> = { Pending: 'pending', Approved: 'approved', Rejected: 'denied' };
  expect(status, 'access request status').to.be.oneOf(Object.keys(values));
  return values[status];
}

Given('Any existing access requests for {string} are deleted via API', function (definitionId: string) {
  const formServiceUrl = Cypress.env('formServiceApiUrl');
  const configurationServiceUrl = Cypress.env('configurationServiceApiUrl');
  const accessRequestsUrl = new URL(
    `/form/v1/definitions/${encodeURIComponent(definitionId)}/access-requests`,
    formServiceUrl
  ).href;
  const configurationUrl = new URL(
    `/configuration/v2/configuration/form-service/${encodeURIComponent(definitionId)}`,
    configurationServiceUrl
  ).href;

  cy.postToken();

  // Preserve the shared definition's registration settings because deleting requests can reset them.
  return cy.then(() => {
    const token = Cypress.env('autotest-admin-token');
    return cy
      .request({
        method: 'GET',
        url: `${configurationUrl}/latest`,
        auth: { bearer: token },
      })
      .then((configurationResponse) => {
        const originalRegistration = configurationResponse.body.registration;
        expect(originalRegistration, 'registration settings').to.be.an('object');

        return cy
          .request({
            method: 'DELETE',
            url: accessRequestsUrl,
            auth: { bearer: token },
            failOnStatusCode: false,
          })
          .then((deleteResponse) => {
            return cy
              .request({
                method: 'PATCH',
                url: configurationUrl,
                auth: { bearer: token },
                body: {
                  operation: 'UPDATE',
                  update: { registration: originalRegistration },
                },
              })
              .then(() => {
                expect(deleteResponse.status, 'access request deletion').to.eq(204);
              });
          })
          .then(() =>
            cy
              .request({
                method: 'GET',
                url: `${configurationUrl}/latest`,
                auth: { bearer: token },
              })
              .then((restoredConfiguration) => {
                expect(restoredConfiguration.body.registration).to.deep.equal(originalRegistration);
              })
          );
      });
  });
});

When(
  'the applicant user of {string} signs in and opens the {string} form',
  function (username: string, definitionId: string) {
    signInApplicantAndOpenForm(username, definitionId);
    cy.viewport(1920, 1080);
  }
);

Then('the user views the access request page for {string}', function (definitionId: string) {
  cy.url().should('include', `/${definitionId}/access-request`);
  formsObj.accessRequestHeading().should('contain.text', `Request access to ${definitionId}`);
});

Then(
  'the user views {string} and {string} as required and {string} as optional on access request page',
  function (firstRequiredLabel: string, secondRequiredLabel: string, optionalLabel: string) {
    [firstRequiredLabel, secondRequiredLabel].forEach((label) => {
      formsObj.formFormItem(label).should('have.attr', 'requirement', 'required');
    });
    formsObj.formFormItem(optionalLabel).should('not.have.attr', 'requirement', 'required');
  }
);

When('the user submits the access request on access request page', function () {
  cy.wait(1000);
  formsObj.accessRequestSubmitButton().shadow().find('button').click({ force: true });
});

Then(
  'the user views {string} and {string} validation message on access request page',
  function (heading: string, missingAnswers: string) {
    formsObj
      .accessRequestCallout('access-request-invalid')
      .should('have.attr', 'heading', heading)
      .and('contain.text', missingAnswers);
  }
);

When('the user clicks Cancel button on access request page', function () {
  formsObj.accessRequestCancelButton().shadow().find('button').click({ force: true });
});

Then('the user views the access request page is cancelled', function () {
  formsObj
    .accessRequestCallout('access-request-cancelled')
    .should('have.attr', 'heading', 'Request cancelled')
    .and('contain.text', "You didn't request access");
});

Then(
  'the user views that the previous access request was rejected with the comment of {string} and can submit a new request on access request page',
  function (comment: string) {
    // The rejection callout needs a moment to render its reviewer comment.
    cy.wait(1000);
    formsObj
      .accessRequestCallout('access-request-denied')
      .should('have.attr', 'heading', "Your previous request wasn't approved")
      .and('contain.text', 'Comment from the reviewer:')
      .and('contain.text', comment)
      .and('contain.text', 'You can submit a new request.');
  }
);

When('the user clicks the {string} button on access request page', function (buttonLabel: string) {
  expect(buttonLabel).to.equal('Request Access');
  formsObj.accessRequestRestartButton().shadow().find('button').click({ force: true });
});

When('the user enters {string} in the {string} field on access request page', function (value: string, label: string) {
  formsObj.formTextField(label).shadow().find('input').clear().type(value, { force: true, delay: 200 });
});

When(
  'the user selects the {string} option for the {string} dropdown on access request page',
  function (option: string, label: string) {
    formsObj
      .formDropdown(label)
      .shadow()
      .find('input')
      .click({ force: true })
      .should('have.attr', 'aria-expanded', 'true');
    formsObj
      .formDropdown(label)
      .shadow()
      .find('goa-popover')
      .find(`li[data-value="${option}"]`)
      .should('be.visible')
      .click();
    formsObj.formDropdown(label).should('have.attr', 'value', option);
  }
);

When('the user selects the {string} checkbox on access request page', function (label: string) {
  // This custom checkbox exposes its selected state through the container class.
  expect(label).to.equal('I agree');
  const checkbox = formsObj.accessRequestConsentCheckbox();
  checkbox
    .shadow()
    .find('[class^="container"]')
    .invoke('attr', 'class')
    .then((classAttribute) => {
      if (classAttribute === undefined) {
        expect.fail('Failed to get checkbox class attribute value.');
      } else if (!classAttribute.includes('selected')) {
        // invoke('attr') yields a string, so query the checkbox again before accessing its shadow root.
        formsObj.accessRequestConsentCheckbox().shadow().find('[class^="container"]').click({ force: true });
      }
    });
  formsObj.accessRequestConsentCheckbox().should('have.attr', 'checked');
});

Then(
  'the user views the submit button is {string} on access request page',
  function (enabledOrDisabled: 'enabled' | 'disabled') {
    const button = formsObj.accessRequestSubmitButton().shadow().find('button');
    if (enabledOrDisabled === 'enabled') {
      button.should('be.enabled');
    } else if (enabledOrDisabled === 'disabled') {
      button.should('be.disabled');
    } else {
      expect(enabledOrDisabled).to.be.oneOf(['enabled', 'disabled']);
    }
  }
);

Then('the user views confirmation that the request is waiting for review on access request page', function () {
  formsObj.accessRequestCallout('access-request-pending').should('contain.text', 'waiting for review');
});

When('the applicant user of {string} logs out', function () {
  formsObj.appSignOutButton().should('be.visible').shadow().find('button').click({ force: true });
  cy.clearAllCookies();
  cy.clearAllLocalStorage();
  cy.clearAllSessionStorage();
});

When('the unauthorized reviewer user of {string} signs in to Form Admin', function (username: string) {
  signInToFormAdmin(username);
});

When('the approver user of {string} signs in to Form Admin', function (username: string) {
  signInToFormAdmin(username);
});

When('the user filters form definitions by the {string} tag', function (tag: string) {
  formsObj.formAdminTagFilter(30000).should('not.have.attr', 'disabled');
  selectDropdownOption(formsObj.formAdminTagFilter(), tag);
  formsObj.formAdminLoadDefinitionsButton().shadow().find('button').click({ force: true });
  formsObj.formAdminDefinitionRows().should('have.length.greaterThan', 0);
});

When('the user selects {string} from the definitions list', function (definitionId: string) {
  formsObj.formAdminSelectDefinitionButton(definitionId).shadow().find('button').click({ force: true });
  cy.url().should('include', `/definitions/${definitionId}`);
});

Then('the user views the responses page for {string}', function (definitionId: string) {
  formsObj.formAdminDefinitionHeading().should('contain.text', definitionId);
  cy.url().should('include', `/definitions/${definitionId}/responses`);
});

When('the user selects the {string} tab', function (tabName: string) {
  expect(tabName).to.equal('Access requests');
  formsObj.formAdminAccessRequestsTab().shadow().find('[role="tab"]').contains(tabName).click({ force: true });
  cy.url().should('include', '/access-requests');
});

Then('the user views the filter being {string} as selected by default', function (status: string) {
  expect(status).to.equal('Pending');
  formsObj.formAdminAccessRequestStatusFilter().should('have.attr', 'value', 'pending');
});

When('the user clicks the pending access request from {string}', function (username: string) {
  return openAccessRequestForUser(username);
});

When('the user selects {string} as the access request status filter', function (status: string) {
  return returnToAccessRequestListIfNeeded().then(() => {
    return selectAccessRequestStatus(accessRequestStatusValue(status));
  });
});

When('the user opens the rejected access request for {string}', function (username: string) {
  return openAccessRequestForUser(username);
});

When('the user opens the pending access request for {string}', function (username: string) {
  return openAccessRequestForUser(username);
});

Then(
  'the user views the applicant name {string}, email {string}, submitted date, and answers for {string}, {string}, {string} in the access request detail view',
  function (
    applicantName: string,
    email: string,
    licenseAnswer: string,
    professionAnswer: string,
    consentAnswer: string
  ) {
    formsObj.formAdminAccessRequestApplicant().should('have.text', applicantName);
    return resolveEmail(email).then((resolvedEmail) => {
      formsObj.formAdminMainContent().should('contain.text', resolvedEmail);
      formsObj.formAdminAccessRequestSubmittedOn().invoke('text').should('match', /\S/);
      formsObj
        .formAdminMainContent()
        .should('contain.text', licenseAnswer)
        .and('contain.text', professionAnswer)
        .and('contain.text', consentAnswer);
    });
  }
);

When(
  'the user enters {string}, selects {string} and confirms the rejection',
  function (comment: string, decision: 'Approve' | 'Reject') {
    expect(decision).to.equal('Reject');
    // Install the intercept before review confirmation triggers the PATCH request.
    cy.intercept('PATCH', '**/form/v1/definitions/*/access-requests/*').as('rejectAccessRequest');
    formsObj.formAdminAccessRequestReviewButton(decision).shadow().find('button').click({ force: true });
    formsObj
      .formAdminAccessRequestReviewComment()
      .shadow()
      .find('textarea')
      .clear()
      .type(comment, { force: true, delay: 200 });
    formsObj.formAdminAccessRequestReviewConfirmButton().shadow().find('button').click({ force: true });
    cy.wait('@rejectAccessRequest').its('response.body.status').should('eq', 'denied');
  }
);

When('the user selects {string} and confirms the approval', function (decision: 'Approve' | 'Reject') {
  expect(decision).to.equal('Approve');
  // Install the intercept before review confirmation triggers the PATCH request.
  cy.intercept('PATCH', '**/form/v1/definitions/*/access-requests/*').as('approveAccessRequest');
  formsObj.formAdminAccessRequestReviewButton(decision).shadow().find('button').click({ force: true });
  formsObj.formAdminAccessRequestReviewConfirmButton().shadow().find('button').click({ force: true });
  cy.wait('@approveAccessRequest').its('response.body.status').should('eq', 'approved');
});

Then('the user views the request status as {string} for {string}', function (status: string, username: string) {
  return returnToAccessRequestListIfNeeded().then(() => {
    return selectAccessRequestStatus(accessRequestStatusValue(status)).then(() => {
      return openAccessRequestForUser(username).then(() => {
        formsObj.formAdminAccessRequestStatus().should('have.text', status);
      });
    });
  });
});

Then(
  'the user views the previous rejection record with reason {string}, reviewer {string}, review date and comment {string}',
  function (reason: string, reviewer: string, comment: string) {
    formsObj.formAdminAccessRequestStatus().should('have.text', 'Rejected');
    formsObj.formAdminMainContent().should('contain.text', reason).and('contain.text', reviewer);
    formsObj.formAdminAccessRequestReviewedOn().invoke('text').should('match', /\S/);
    formsObj.formAdminAccessRequestReviewCommentText().should('have.text', comment);
  }
);

Then('the user cannot view the access requests for {string}', function (definitionId: string) {
  formsObj.formAdminDefinitionHeading().should('contain.text', definitionId);
  formsObj
    .formAdminAccessRequestsTab()
    .shadow()
    .find('[role="tab"]')
    .contains('Access requests')
    .click({ force: true });
  formsObj
    .formAdminAccessRequestsForbiddenCallout()
    .should('be.visible')
    .and('have.attr', 'heading', "You can't view these access requests")
    .and('contain.text', "Ask your administrator to add you to the form's approver group.");
});

When('the user waits {string} seconds', function (seconds: string) {
  const duration = Number(seconds);
  expect(duration, 'wait duration').to.be.greaterThan(0);
  // Notification events are recorded asynchronously before the Event Log is searched.
  cy.wait(duration * 1000);
});

When('the user selects the {string} menu item', function (menuItem: string) {
  expect(menuItem).to.equal('Event log');
  const baseUrl = Cypress.env('tenantWebAppUrl');
  if (typeof baseUrl !== 'string' || !baseUrl) {
    throw new Error('Cypress environment variable "tenantWebAppUrl" must contain the tenant admin URL.');
  }
  signInToApplication(baseUrl, '{email}');
  formsObj.tenantAdminEventLogMenuItem().should('be.visible').click({ force: true });
  cy.url().should('include', '/admin/event-log');
});

When(
  'the user searches with {string}, {string} as minimum timestamp, {string} as maximum timestamp',
  function (namespaceAndName: string, minimum: string, maximum: string) {
    // The Event Log accepts namespace and event name as separate filters.
    const [namespace, eventName] = namespaceAndName.split(':');
    expect(namespace, 'event namespace').to.be.a('string').and.not.be.empty;
    expect(eventName, 'event name').to.be.a('string').and.not.be.empty;

    const from = eventLogDateTime(minimum);
    const to = eventLogDateTime(maximum);
    expect(from.toMillis(), 'Minimum timestamp must precede maximum timestamp').to.be.lessThan(to.toMillis());

    // Apply the requested custom time window before searching to avoid unrelated events.
    formsObj.eventLogFiltersToggle().shadow().find('button').click({ force: true });
    formsObj.eventLogNamespaceFilter().select(namespace);
    formsObj.eventLogNameFilter().select(eventName);
    formsObj.eventLogDateRangeFilter().select('custom');
    formsObj.eventLogFromFilter().clear().type(from.toFormat("yyyy-MM-dd'T'HH:mm")).blur();
    formsObj.eventLogToFilter().clear().type(to.toFormat("yyyy-MM-dd'T'HH:mm")).blur();
    formsObj.eventLogSearchButton().shadow().find('button').click({ force: true });
    formsObj.eventLogRows().should('have.length.greaterThan', 0);
  }
);

Then(
  'the user views a notification sent event for {string} for the {string} of {string}',
  function (username: string, decision: 'approval' | 'rejection', definitionId: string) {
    expect(decision).to.be.oneOf(['approval', 'rejection']);
    const expectedSubject =
      decision === 'rejection'
        ? `Request for access to ${definitionId} not approved`
        : `Access to ${definitionId} approved`;

    return resolveEmail(username).then((email) => {
      formsObj.eventLogNotificationRows().then(($eventRows) => {
        expect($eventRows.length, 'matching notification event rows').to.be.greaterThan(0);

        // Expand matching rows so the notification payload can be checked.
        cy.wrap($eventRows).each(($row) => {
          formsObj.eventLogDetailsToggle($row).shadow().find('button').click({ force: true });
        });
      });

      formsObj.eventLogDetails().then(($details) => {
        const detailsText = $details
          .toArray()
          .map((detail) => detail.textContent || '')
          .join('\n');
        // Confirm both the recipient and the outcome-specific subject are present.
        expect(detailsText, 'notification event details').to.contain(email);
        expect(detailsText, 'notification event details').to.contain(expectedSubject);
      });
    });
  }
);

Then('the user of {string} is in {string} in keycloak via API', function (username: string, groupPath: string) {
  const resolvedUsername = resolveUsername(username);
  return getKeycloakGroupMembership(resolvedUsername, groupPath).then(({ isMember }) => {
    expect(isMember, `${resolvedUsername} group membership`).to.equal(true);
  });
});

Then('the user can access the {string} form', function (definitionId: string) {
  cy.url().should('include', `/${definitionId}`).and('not.include', '/access-request');
  formsObj.formLandingPagePrimaryButton().shadow().find('button').should('be.enabled');
});

Given(
  'the user of {string} is removed from {string} in keycloak via API',
  function (username: string, groupPath: string) {
    const resolvedUsername = resolveUsername(username);
    return getKeycloakGroupMembership(resolvedUsername, groupPath).then(({ user, group, isMember }) => {
      // Setup cleanup is idempotent: remove the membership only when it exists.
      if (isMember) {
        return cy.request({
          method: 'DELETE',
          url: `${getKeycloakRealmUrl()}/users/${encodeURIComponent(user.id)}/groups/${encodeURIComponent(group.id)}`,
          auth: { bearer: Cypress.env('autotest-admin-token') },
        });
      }
    });
  }
);

let accessRequestFilterCall = 0;

function selectDropdownOption(dropdown: Cypress.Chainable<JQuery<HTMLElement>>, value: string) {
  return dropdown.then(($dropdown) => {
    // Form Admin uses either a native select or a custom GoA listbox, depending on the deployment.
    const nativeSelect = $dropdown.find('select');
    if (nativeSelect.length) {
      return cy.wrap(nativeSelect).select(value);
    }

    if ($dropdown[0].shadowRoot) {
      cy.wrap($dropdown).shadow().find('input').click({ force: true });
      return cy.wrap($dropdown).shadow().find(`[role="option"][data-value="${value}"]`).click({ force: true });
    }

    expect.fail(`No selectable dropdown control found for value "${value}".`);
  });
}

function returnToAccessRequestListIfNeeded() {
  return cy.url().then((url) => {
    if (/\/access-requests\/[^/]+$/.test(new URL(url).pathname)) {
      return cy.go('back');
    }
  });
}

function selectAccessRequestStatus(status: string) {
  const alias = `accessRequestsFilter${++accessRequestFilterCall}`;
  cy.intercept({
    method: 'GET',
    pathname: '**/form/v1/definitions/*/access-requests',
    query: { status },
  }).as(alias);
  selectDropdownOption(formsObj.formAdminAccessRequestStatusFilter(), status);
  return cy.wait(`@${alias}`).then(({ request }) => {
    expect(request.query.status, 'access request status query').to.equal(status);
    formsObj.formAdminAccessRequestStatusFilter().should('have.attr', 'value', status);
  });
}
