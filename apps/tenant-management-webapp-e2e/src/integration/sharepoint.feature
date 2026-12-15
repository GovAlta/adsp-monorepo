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

  # TEST DATA: no precreated data; the connection uses throwaway values and a made-up client secret
  # TEST DATA: the test user has the audit-reader role of the audit service to view Audit, Logs.
  @TEST_CS-5914 @REQ_CS-5823 @goa-network
  Scenario: As a tenant admin, I can see credential set and credential deleted logs in the audit log and event log when I add and delete a SharePoint connection
    Given a tenant admin user is on tenant admin page
    When the user selects the "SharePoint" menu item
    And the user selects "Connections" tab for "SharePoint"
    And the user adds a SharePoint connection named "autotest-connection<$ph>" with throwaway values and the client secret "not-a-real-secret"
    And the user "views" SharePoint connection "autotest-connection<$ph>"
    When the user opens the Edit connection dialog for SharePoint connection "autotest-connection<$ph>"
    Then the user views the Client secret field as empty in the Edit connection dialog
    And the user views the Client secret help text starting with "A secret is set" in the Edit connection dialog
    When the user clicks Cancel button in the Edit connection dialog
    # Validate credential.set
    When the user selects the "Audit" menu item
    And the user selects "Logs" tab for "Audit"
    And the user clicks Filters button on audit log page
    And the user searches with "sharepoint-service" as Namespace, "credential.set" as Action, "now-5mins" as From, "now+2mins" as To
    Then the user views the "credential.set" entry in the audit log for SharePoint connection "autotest-connection<$ph>" with the signed-in user as the actor
    When the user selects the "Event log" menu item
    Then the "Event log" landing page is displayed
    When the user clicks Filters button on event log page
    And the user searches with "sharepoint-service" as Namespace, "credential-set" as Event name, "now-5mins" as minimum timestamp, "now+2mins" as maximum timestamp
    And the user clicks Close button on event log filters pane
    Then the user views the "credential-set" event in the event log for SharePoint connection "autotest-connection<$ph>" with the signed-in user as the actor
    # Delete the connection and validate credential.deleted
    When the user selects the "SharePoint" menu item
    And the user selects "Connections" tab for "SharePoint"
    And the user deletes SharePoint connection "autotest-connection<$ph>"
    Then the user views delete confirmation modal for SharePoint connection "autotest-connection<$ph>"
    When the user clicks Delete button in delete confirmation modal
    Then the user "should not view" SharePoint connection "autotest-connection<$ph>"
    When the user selects the "Audit" menu item
    And the user selects "Logs" tab for "Audit"
    And the user clicks Filters button on audit log page
    And the user searches with "sharepoint-service" as Namespace, "credential.deleted" as Action, "now-5mins" as From, "now+2mins" as To
    Then the user views the "credential.deleted" entry in the audit log for SharePoint connection "autotest-connection<$ph>" with the signed-in user as the actor
    When the user selects the "Event log" menu item
    Then the "Event log" landing page is displayed
    When the user clicks Filters button on event log page
    And the user searches with "sharepoint-service" as Namespace, "credential-deleted" as Event name, "now-5mins" as minimum timestamp, "now+2mins" as maximum timestamp
    And the user clicks Close button on event log filters pane
    Then the user views the "credential-deleted" event in the event log for SharePoint connection "autotest-connection<$ph>" with the signed-in user as the actor

  # TEST DATA: a destination named "autotest-testformapp" is precreated with a working connection
  # TEST DATA: a document library named "autotest-testformapp-files" exists on the destination's SharePoint site; if not, Setup creates it
  # TEST DATA: the test user has the audit-reader role of the audit service
  @TEST_CS-6125 @REQ_CS-5823 @goa-network
  Scenario: As a tenant admin, I can see destination.set-up, destination.verified and destination.tested in the audit log when I set up, verify and test a SharePoint destination
    Given a tenant admin user is on tenant admin page
    # Remove the saved library ID so that Setup is enabled
    When the user opens the SharePoint service
    And the user selects "Destinations" tab for "SharePoint"
    And the user opens the Edit destination dialog for SharePoint destination "autotest-testformapp"
    And the user sets the document library of the destination to "Library by name" and types "autotest-testformapp-files" without clicking Check
    And the user clicks Save button in the Edit destination dialog
    # Setup: Verify setup opens after Save
    Then the user views the Verify setup dialog for SharePoint destination "autotest-testformapp"
    And the user views Setup required lists and columns button as "enabled" in the Verify setup dialog
    When the user clicks Setup required lists and columns button in the Verify setup dialog
    Then the user views the Verify setup dialog showing "Every list and column this destination needs is in place."
    When the user clicks Close button in the Verify setup dialog
    When the user selects the "Audit" menu item
    And the user selects "Logs" tab for "Audit"
    And the user clicks Filters button on audit log page
    And the user searches with "sharepoint-service" as Namespace, "destination.set-up" as Action, "now-5mins" as From, "now+2mins" as To
    Then the user views the "destination.set-up" entry in the audit log for SharePoint destination "autotest-testformapp" with the signed-in user as the actor
    # Verify
    When the user selects the "SharePoint" menu item
    And the user selects "Destinations" tab for "SharePoint"
    And the user opens the Verify setup dialog for SharePoint destination "autotest-testformapp"
    Then the user views the Verify setup dialog showing "Every list and column this destination needs is in place."
    When the user clicks Close button in the Verify setup dialog
    And the user selects the "Audit" menu item
    And the user selects "Logs" tab for "Audit"
    And the user clicks Filters button on audit log page
    And the user searches with "sharepoint-service" as Namespace, "destination.verified" as Action, "now-5mins" as From, "now+2mins" as To
    Then the user views the "destination.verified" entry in the audit log for SharePoint destination "autotest-testformapp" with the signed-in user as the actor
    # Test
    When the user selects the "SharePoint" menu item
    And the user selects "Destinations" tab for "SharePoint"
    And the user runs the test of SharePoint destination "autotest-testformapp" with the sample test data
    Then the user views the "Test passed" result in the Test dialog
    When the user clicks Close button in the Test dialog
    And the user selects the "Audit" menu item
    And the user selects "Logs" tab for "Audit"
    And the user clicks Filters button on audit log page
    And the user searches with "sharepoint-service" as Namespace, "destination.tested" as Action, "now-5mins" as From, "now+2mins" as To
    Then the user views the "destination.tested" entry in the audit log for SharePoint destination "autotest-testformapp" with the signed-in user as the actor

  # TEST DATA: a form definition named "autotest-sharepoint-submission" is precreated with submission records on and linked to the SharePoint destination "autotest-form-submission"
  # TEST DATA: a SharePoint destination named "autotest-form-submission" is precreated, enabled and working, with its mappings and a document library for the submission PDF
  # TEST DATA: the test user has the audit-reader role of the audit service
  @TEST_CS-5915 @REQ_CS-5823 @goa-network
  Scenario: As a tenant admin, I can see data.pushed and file.pushed in the audit log when a form is submitted to a working SharePoint destination
    Given the user deletes any existing form from "Auto Test" for "autotest-sharepoint-submission"
    When the user is logged in to see "autotest-sharepoint-submission" application
    Then the user views a from draft of "autotest-sharepoint-submission"
    When the user enters "Autotest" in a text field labelled "First name"
    And the user enters "Sharepoint" in a text field labelled "Last name"
    And the user clicks Next button in the form
    And the user selects "Not Married" in a radio group labelled "Are you married?"
    And the user clicks Next button in the form
    And the user clicks submit button in the form
    # Validate data.pushed for the submission row
    Given a tenant admin user is on tenant admin page
    When the user selects the "Audit" menu item
    And the user selects "Logs" tab for "Audit"
    And the user clicks Filters button on audit log page
    And the user searches with "sharepoint-service" as Namespace, "data.pushed" as Action, "now-2mins" as From, "now+2mins" as To
    Then the user views the "data.pushed" entry in the audit log for SharePoint destination "autotest-form-submission" with the form service as the actor
    # Validate file.pushed for the submission PDF
    When the user clicks Filters button on audit log page
    And the user searches with "sharepoint-service" as Namespace, "file.pushed" as Action, "now-2mins" as From, "now+2mins" as To
    Then the user views the "file.pushed" entry in the audit log for SharePoint destination "autotest-form-submission" with the form service as the actor

  # TEST DATA: a form definition named "autotest-sharepoint-fail" is precreated with submission records on and linked to the SharePoint destination "autotest-non-working-destination"
  # TEST DATA: a SharePoint destination named "autotest-non-working-destination" is precreated and enabled, with a list ID and a document library ID that don't exist on the site
  # TEST DATA: the test user has the audit-reader role of the audit service
  @TEST_CS-6126 @REQ_CS-5823 @goa-network
  Scenario: As a tenant admin, I can see the SharePoint failure in the audit log and event log when a form is submitted to a non-working SharePoint destination
    Given the user deletes any existing form from "Auto Test" for "autotest-sharepoint-fail"
    When the user is logged in to see "autotest-sharepoint-fail" application
    Then the user views a from draft of "autotest-sharepoint-fail"
    When the user notes the ID of the form draft
    And the user enters "Autotest" in a text field labelled "First name"
    And the user enters "Sharepoint" in a text field labelled "Last name"
    And the user clicks Next button in the form
    And the user selects "Not Married" in a radio group labelled "Are you married?"
    And the user clicks Next button in the form
    And the user clicks submit button in the form
    # Validate the push failure audit log of the Form Service
    Given a tenant admin user is on tenant admin page
    When the user selects the "Audit" menu item
    And the user selects "Logs" tab for "Audit"
    And the user clicks Filters button on audit log page
    And the user searches with "form-service" as Namespace, "sharepoint.push-failed" as Action, "now-2mins" as From, "now+2mins" as To
    Then the user views the "sharepoint.push-failed" entry in the audit log for the form draft
    # Validate the push failure event of the Form Service
    When the user selects the "Event log" menu item
    Then the "Event log" landing page is displayed
    When the user clicks Filters button on event log page
    And the user searches with "form-service" as Namespace, "sharepoint-push-failed" as Event name, "now-2mins" as minimum timestamp, "now+2mins" as maximum timestamp
    And the user clicks Close button on event log filters pane
    Then the user views the "sharepoint-push-failed" event in the event log for SharePoint destination "autotest-non-working-destination"