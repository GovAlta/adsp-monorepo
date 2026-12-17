import { Given, When, Then } from '@badeball/cypress-cucumber-preprocessor';

import WelcomPage from './welcome.page';
import common from '../common/common.page';

const commonObj = new common();
const welcomPageObj = new WelcomPage();
let responseObj: Cypress.Response<any>;
let tenantId;

When('the user goes to the tenant management welcome page', function () {
  const urlToSkipSSO = Cypress.config().baseUrl + '?kc_idp_hint=';
  cy.visit(urlToSkipSSO);
});

Then('the user views the tenant management welcome page title', function () {
  welcomPageObj.welcomePageTitle().should('contain.text', 'The Alberta Digital Service Platform (ADSP)');
});

Given('the user is on the tenant management welcome page', function () {
  const urlToSkipSSO = Cypress.config().baseUrl + '?kc_idp_hint=';
  cy.visit(urlToSkipSSO);
  welcomPageObj.welcomePageTitle().should('contain.text', 'The Alberta Digital Service Platform (ADSP)');
});

When('the user clicks Sign in button on welcome page', function () {
  welcomPageObj.signinButton().shadow().find('button').click({ force: true });
  cy.wait(4000);
});

Then('the user is logged in tenant management web app', function () {
  welcomPageObj.signoutDiv().contains('Sign out');
  welcomPageObj.userIcon().next().contains('Sign out'); //user icon is next to sign out
});

Then('the user views the page of {string} based on if the user created a tenant before or not', function (page) {
  switch (page) {
    case 'Tenant Login':
      // welcomPageObj.realmHeader().invoke('text').should('be.a', 'string');
      commonObj.loginButton().invoke('val').should('eq', 'Sign In');
      break;
    case 'Tenant Creation':
      welcomPageObj.createTenantLinkButton().then((element) => {
        expect(element.length).to.equal(1);
      });
      break;
    default:
      expect(page).to.be.oneOf(['Tenant Login', 'Tenant Creation']);
  }
});

When('the user selects Request a tenant button', function () {
  // Click request a tenant button and verify the button directs users to /get-started page
  welcomPageObj.requestATenantButton().click();
  cy.url().should('include', '/get-started');
  // Pass in kc_idp_hint= to avoid SSO login
  cy.visit('/get-started?kc_idp_hint=');
  cy.wait(4000); // Wait for the web app to check if the user has created a tenant or not
});

When('the user clicks Sign in button', function () {
  welcomPageObj.getStartedSigninButton().shadow().find('button').click({ force: true });
  cy.wait(4000); // Wait for the web app to check if the user has created a tenant or not
});

Then('the user views a login page for an existing tenant', function () {
  welcomPageObj.realmHeader().invoke('text').should('be.a', 'string');
  commonObj.loginButton().invoke('val').should('eq', 'Log In');
});

Then('the user views create tenant page', function () {
  welcomPageObj.createTenantTitle().contains('Create tenant');
});

Then('the user views an error message indicating that no more tenants can be created', function () {
  welcomPageObj
    .tenantCreationLimitCallout()
    .should('be.visible')
    .and('contain.text', 'You can create up to 3 tenants and you already administer 3.')
    .and('have.attr', 'heading', 'Tenant creation limit reached');
});

When(
  'the user enters {string} as tenant name, clicks create tenant button and waits {string} seconds',
  function (tenantName: string, seconds: number) {
    expect(isNaN(seconds)).to.be.false; // Verify the pass in seconds is a number
    expect(Number(seconds)).to.be.lessThan(300); // provent user from passing in too big a number to hange the test execution
    welcomPageObj.tenantNameField().shadow().find('input').clear().type(tenantName, { delay: 50, force: true });
    welcomPageObj.createTenantButton().shadow().find('button').click({ force: true });
    cy.wait(Number(seconds) * 1000); // Wait N seconds for the tenant creation
  }
);

Then('the user views the tenant is successfully created message', function () {
  welcomPageObj.newTenantCreationMessage().contains('successfully created');
});

Then('the new tenant login button is presented', function () {
  welcomPageObj.tenantLoginButton().contains('Tenant Login');
});

When('the user sends the delete tenant request', function () {
  expect(tenantId).not.equals(null);
  const tenantDeleteRequestURL = Cypress.env('tenantManagementApi') + '/api/tenant/v1?realm=' + tenantId;
  cy.request({
    method: 'DELETE',
    url: tenantDeleteRequestURL,
    auth: {
      bearer: Cypress.env('core-api-token'),
    },
  }).then(function (response) {
    responseObj = response;
  });
});

Then('the new tenant is deleted', function () {
  expect(responseObj.status).to.eq(200);
  expect(responseObj.body.success).to.equal(true);
});

When('the user clicks the tenant login button', function () {
  welcomPageObj.tenantLoginButton().shadow().find('button').click({ force: true });
});

Then('the user views the tenant login page', function () {
  // Verify the sign in title
  welcomPageObj.tenantSignInTitle().then((tenantSignInTitle) => {
    expect(tenantSignInTitle.length).to.be.gt(0); // title element exists
  });
  cy.url().then(function (urlString) {
    // Store tenant id to be used by the later tenant deletion requrest step
    tenantId = urlString.match(/(?<=auth\/realms\/).+(?=\/protocol\/openid-connect\/auth)/g);
    expect(tenantId).not.equals(null);
    // Output to cypress console for information only
    Cypress.log({
      name: 'New tenant ID: ',
      message: tenantId,
    });
  });
});

Then('the user views the error message of {string} for tenant creation', function (errorMsg) {
  welcomPageObj.createTenantNameFormItem().shadow().find('.error-msg').invoke('text').should('contain', errorMsg);
});

Then('the user views a page with title of {string}', function (title: string) {
  welcomPageObj.selectTenantPageTitle(title).should('be.visible');
});

Then('the user views a list of tenants with Tenant Name, Realm and a login button for each tenant', function () {
  welcomPageObj.selectTenantNameLabels().should('have.length.greaterThan', 0);
  welcomPageObj.selectTenantNameLabels().then(($names) => {
    welcomPageObj.selectTenantRealmLabels().should('have.length', $names.length);
    welcomPageObj.selectTenantLoginButtons().should('have.length', $names.length);
  });
  welcomPageObj.selectTenantLoginButtons().each(($button) => {
    cy.wrap($button).should('be.visible').and('contain.text', 'Login');
    cy.wrap($button)
      .parent()
      .within(() => {
        welcomPageObj
          .selectTenantNameLabels()
          .should('be.visible')
          .parent()
          .invoke('text')
          .then((details) => {
            expect(details).to.match(/Tenant Name:\s*\S.*Realm:\s*\S/);
            const realm = details.split('Realm:').pop()?.trim();
            expect($button.attr('testid')).to.equal(`${realm}-login-button`);
          });
        welcomPageObj.selectTenantRealmLabels().should('be.visible');
      });
  });
});

Then('the user views Chat app card under Example apps section', function () {
  welcomPageObj.chatAppCard().should('be.visible');
});

When('the Learn More button for Chat app redirects users to ADSP Chat Example', function () {
  const chatUrl = Cypress.config().baseUrl?.slice(0, 8) + 'chat.' + Cypress.config().baseUrl?.slice(8);
  // Stubbing window.open method used by the button and verify the window.open method using the chat app URL
  cy.window().then((win) => {
    cy.stub(win, 'open').as('open');
  });
  welcomPageObj.chatAppCardLearnMoreBtn().shadow().find('button').click({ force: true });
  cy.get('@open').should('have.been.calledWith', chatUrl);
});
