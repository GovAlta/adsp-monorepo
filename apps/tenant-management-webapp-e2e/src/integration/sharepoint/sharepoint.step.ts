import { Then, When } from '@badeball/cypress-cucumber-preprocessor';
import SharePointPage from './sharepoint.page';

const sharePointPage = new SharePointPage();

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
