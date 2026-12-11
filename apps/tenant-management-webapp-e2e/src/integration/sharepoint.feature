@sharepoint
Feature: SharePoint

  @TEST_CS-6104 @REQ_CS-4739 @regression
  Scenario: As a tenant admin, I can view the SharePoint service pages
    Given a tenant admin user is on tenant admin page
    When the user opens the SharePoint service
    Then the user views the SharePoint overview
    When the user selects "Connections" tab for "SharePoint"
    Then the user views the SharePoint connections page
    When the user selects "Destinations" tab for "SharePoint"
    Then the user views the SharePoint destinations page