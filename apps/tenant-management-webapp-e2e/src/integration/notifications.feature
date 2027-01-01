@notifications
Feature: Notifications

  @TEST_CS-945 @REQ_CS-641 @REQ_CS-788 @REQ_CS-979 @REQ_CS-1068 @regression @prod @goa-network
  Scenario: As a tenant admin, I can add/edit/delete Notification Types
    Given a tenant admin user is on notification overview page
    When the user clicks Add notification type button
    Then the user views Add notification type modal
    When the user enters "autotest-aed-type<$ph>", "autotest notification desc", "public", "no", "no", "yes" on notification type modal
    And the user clicks Save button in notification type modal
    Then the user "views" the notification type of "autotest-aed-type<$ph>", "autotest-aed-type<$ph>", "yes", "yes"
    # Verify there is Add notification button on the notification type page as well after saving a new notification type
    And the user views Add notification type button on Notification types page
    When the user clicks the notification type of "autotest-aed-type<$ph>", "autotest-aed-type<$ph>", "yes", "yes"
    And the user clicks "edit" button in "autotest-aed-type<$ph>" notification type details pane
    Then the user views Edit notification type modal for "autotest-aed-type<$ph>"
    When the user enters "autotest-edit-type<$ph>", "Edited notification type desc", "auto-test-role1", "no", "no", "no" on notification type modal
    And the user clicks Save button in notification type modal
    And the user clicks back to notification types link in notification type details pane
    Then the user "views" the notification type of "autotest-edit-type<$ph>", "autotest-aed-type<$ph>", "no", "no"
    When the user clicks the notification type of "autotest-edit-type<$ph>", "autotest-aed-type<$ph>", "no", "no"
    And the user clicks "delete" button in "autotest-edit-type<$ph>" notification type details pane
    Then the user views delete notification type confirmation modal for "autotest-edit-type<$ph>"
    When the user clicks Delete button in delete confirmation modal
    Then the user "should not view" the notification type of "autotest-edit-type<$ph>", "autotest-aed-type<$ph>", "no", "no"

  # TEST DATA: a precreated notification type named "autotest-notification-type"
  @TEST_CS-949 @REQ_CS-277 @regression
  Scenario: As a tenant admin, I can add and delete events of a notification type
    Given a tenant admin user is on notification types page
    # Add an event and verify the event can't be added again
    When the user clicks the notification type of "autotest-notification-type", "autotest-notification-type", "no", "no"
    And the user clicks Add event button in "autotest-notification-type" notification type details pane
    Then the user views Select an event modal
    When the user selects "tenant-service:tenant-created" in the event dropdown
    And the user clicks Next button on Select an event page
    Then the user views Add an email template page
    When the user enters "autotest subject" as subject and "autotest body" as body on "email" template page
    And the user clicks Add button in Add an email template page
    Then the user "views" the event of "tenant-service:tenant-created" in "autotest-notification-type" notification type details pane
    When the user clicks Add event button in "autotest-notification-type" notification type details pane
    Then the user views Select an event modal
    When the user cannot select "tenant-service:tenant-created" in the event dropdown
    And the user clicks Cancel button in Select an event modal
    # Delete an event
    When the user clicks "delete" button for "tenant-service:tenant-created" in "autotest-notification-type" notification type details pane
    Then the user views delete "event" confirmation modal for "tenant-service:tenant-created"
    When the user clicks Delete button in delete confirmation modal
    Then the user "should not view" the event of "tenant-service:tenant-created" in "autotest-notification-type" notification type details pane

  @TEST_CS-976 @REQ_CS-906 @regression @prod
  Scenario: Test the registration of notification type in status service for application health change
    Given a tenant admin user is on notification types page
    # Verify the type and its events
    When the user clicks the core notification type of "Application health check change", "status-application-health-change", "no", "yes"
    Then the user "views" the event of "status-service:health-check-started" in "Application health check change" notification type details pane
    And the user "views" the event of "status-service:health-check-stopped" in "Application health check change" notification type details pane
    And the user "views" the event of "status-service:application-unhealthy" in "Application health check change" notification type details pane
    And the user "views" the event of "status-service:application-healthy" in "Application health check change" notification type details pane
    # Verify the events' email icons and preview links, and no edit buttons
    And the user "views" "Email template configured" for the event of "status-service:health-check-started" in "Application health check change" notification type details pane
    And the user "views" "Edit templates" for the event of "status-service:health-check-started" in "Application health check change" notification type details pane
    And the user "views" "Email template configured" for the event of "status-service:health-check-stopped" in "Application health check change" notification type details pane
    And the user "views" "Edit templates" for the event of "status-service:health-check-stopped" in "Application health check change" notification type details pane
    And the user "views" "Email template configured" for the event of "status-service:application-unhealthy" in "Application health check change" notification type details pane
    And the user "views" "Edit templates" for the event of "status-service:application-unhealthy" in "Application health check change" notification type details pane
    And the user "views" "Email template configured" for the event of "status-service:application-healthy" in "Application health check change" notification type details pane
    And the user "views" "Edit templates" for the event of "status-service:application-healthy" in "Application health check change" notification type details pane
  # Verify email template is read-only (pick one event)
  # Future work: need in-depth research on test automation with Monaco-editor before we can automate test steps.
  # When the user attempts to edit the template
  # Then the user gets "Cannot edit in read-only editor"
  # Verify the event is still there (had a bug of the event disappearing after preview)

  @TEST_CS-1081 @REQ_CS-1029 @TEST_CS-1002 @REQ_CS-1027 @regression @prod
  Scenario: Test As a tenant admin, I can delete a subscription
    # Autotest user should be already subscribed to application health change notifications. If not, set it to subscribed
    Given a tenant admin user is on status applications page
    When the user "selects" the subscribe checkbox for health check notification type
    Then the user views the subscribe checkbox is "checked"
    # Test subscription deletion
    When the user selects the "Notification" menu item
    And the user selects "Subscriptions" tab for "Notification"
    And the user types "Auto Test" in Search subuscriber address as field and "adsp1.t@gov.ab.ca" in Search subscriber email field
    And the user clicks Search button on notifications page
    Then the user "views" the subscription of "Auto Test", "adsp1.t@gov.ab.ca" under "Application health check change"
    When the user clicks delete button of "Auto Test", "adsp1.t@gov.ab.ca" under "Application health check change"
    Then the user views Delete subscription modal
    And the user views the Delete subscription confirmation message of "adsp1.t@gov.ab.ca"
    When the user clicks Confirm button on Delete subscription modal
    Then the user "should not view" the subscription of "Auto Test", "adsp1.t@gov.ab.ca" under "Application health check change"
    # Restore the subscription
    When the user selects the "Status" menu item
    And the user selects "Applications" tab for "Status"
    Then the user views the subscribe checkbox is "unchecked"
    When the user "selects" the subscribe checkbox for health check notification type
    Then the user views a notification message of "You are subscribed! You will receive notifications on adsp1.t@gov.ab.ca for status-application-health-change"

  @TEST_CS-986 @TEST_CS-443 @REQ_CS-1068 @REQ_CS-963 @REQ_CS-978 @regression
  Scenario: As a tenant admin, I can see notification type for application status change updates
    Given a tenant admin user is on notification types page
    When the user clicks the core notification type of "Application status update", "status-application-status-change", "yes", "yes"
    # Verify the events' email template indicator, preview link and edit button
    Then the user "views" the event of "status-service:application-status-changed" in "Application status update" notification type details pane
    And the user "views" the event of "status-service:application-notice-published" in "Application status update" notification type details pane
    And the user "views" "Email template configured" for the event of "status-service:application-status-changed" in "Application status update" notification type details pane
    And the user "views" "Edit templates" for the event of "status-service:application-status-changed" in "Application status update" notification type details pane
    And the user "views" "Email template configured" for the event of "status-service:application-notice-published" in "Application status update" notification type details pane
    And the user "views" "Edit templates" for the event of "status-service:application-notice-published" in "Application status update" notification type details pane

  @TEST_CS-1097 @REQ_CS-1031 @regression
  Scenario: As a tenant admin, I can find subscriptions for a particular subscriber
    Given a tenant admin user is on notification subscribers page
    When the user searches subscribers containing "auto test"
    Then the user views all the subscribers containing "auto test"
    When the user searches subscribers containing "adsp1.t"
    Then the user views all the subscribers containing "adsp1.t"
    When the user clicks the subscriber of "Auto Test", "adsp1.t@gov.ab.ca", "EMPTY"
    Then the user views the subscription of "Application health check change" for the subscriber of "Auto Test", "adsp1.t@gov.ab.ca", "EMPTY"

  @TEST_CS-1224 @REQ_CS-1183 @regression
  Scenario: As a tenant admin, I can delete a subscriber
    # Autotest user should be already subscribed to application health change notifications. If not, set it to subscribed
    Given a tenant admin user is on status applications page
    When the user "selects" the subscribe checkbox for health check notification type
    Then the user views the subscribe checkbox is "checked"
    # Test subscriber deletion
    When the user selects the "Notification" menu item
    And the user selects "Recipient registry" tab for "Notification"
    When the user searches subscribers containing "adsp1.t"
    Then the user "views" the subscriber of "Auto Test", "adsp1.t@gov.ab.ca", "EMPTY"
    When the user clicks the subscriber of "Auto Test", "adsp1.t@gov.ab.ca", "EMPTY"
    And the user clicks "delete" button on subscriber details pane
    Then the user views Delete subscriber modal
    And the user views the Delete subscriber confirmation message of "Auto Test"
    When the user clicks Delete button on Delete subscriber modal
    Then the user "should not view" the subscriber of "Auto Test", "adsp1.t@gov.ab.ca", "EMPTY"
    When the user selects "Subscriptions" tab for "Notification"
    Then the user "should not view" the subscription of "Auto Test", "adsp1.t@gov.ab.ca" under "Status-Application-Health-Change"
    # Restore the subscription
    When the user selects the "Status" menu item
    And the user selects "Applications" tab for "Status"
    Then the user views the subscribe checkbox is "unchecked"
    When the user "selects" the subscribe checkbox for health check notification type
    Then the user views a notification message of "You are subscribed! You will receive notifications on adsp1.t@gov.ab.ca for status-application-health-change"

  @TEST_CS-1191 @REQ_CS-1148 @regression
  Scenario Outline: As a tenant admin, I can configure subscription management contact information on notifications overview page
    Given a tenant admin user is on notification overview page
    When the user clicks edit button for contact information
    Then the user views Edit contact information modal on notification overview page
    When the user enters "<Email>", "<Phone>" and "<Instructions>" in Edit contact information modal
    And the user clicks Save button in Edit contact information modal
    Then the user views contact information of "<Email>", "<Phone>" and "<Instructions>" on notifications page
    # In the step definition, rnd{} will use a random 4-digit number to attach/replace part of the static strings in {}
    And the user should be able to view "<Email>", "<Phone>" and "<Instructions>" as contact information in the subscription app
    Examples:
      | Email              | Phone           | Instructions  |
      | rnd{abc@gov.ab.ca} | rnd{7805671456} | rnd{autotest} |

  # TEST DATA: an existing subscriber with address as of "autotest-DO-NOT-DELETE" and email of "adsp2.t@gov.ab.ca"
  @TEST_CS-1102 @REQ_CS-1130 @regression
  Scenario: As a tenant admin, I can modify a subscriber name and email
    Given a tenant admin user is on notification subscribers page
    When the user searches subscribers containing "adsp2.t@gov.ab.ca"
    And the user clicks the subscriber of "autotest-DO-NOT-DELETE", "adsp2.t@gov.ab.ca", "EMPTY"
    And the user clicks "edit" button on subscriber details pane
    Then the user views Edit subscriber modal
    When the user modifies the name to "autotest2-DO-NOT-DELETE" and email to "auto.test22@gov.ab.ca" in subscriber modal
    And the user clicks Save button in Edit subscriber modal
    When the user searches subscribers containing "autotest2-DO-NOT-DELETE"
    Then the user "views" the subscriber of "autotest2-DO-NOT-DELETE", "auto.test22@gov.ab.ca", "EMPTY"
    And the user clicks the subscriber of "autotest2-DO-NOT-DELETE", "auto.test22@gov.ab.ca", "EMPTY"
    When the user clicks "edit" button on subscriber details pane
    And the user modifies the name to "autotest-DO-NOT-DELETE" and email to "adsp2.t@gov.ab.ca" in subscriber modal
    Then the user clicks Save button in Edit subscriber modal
    When the user searches subscribers containing "adsp2.t@gov.ab.ca"
    Then the user "views" the subscriber of "autotest-DO-NOT-DELETE", "adsp2.t@gov.ab.ca", "EMPTY"

  @TEST_CS-1372 @REQ_CS-1308 @REQ_CS-1309 @regression
  Scenario: As a tenant admin, I can search, add, edit and delete SMS number of a subscriber
    Given a tenant admin user is on notification subscribers page
    # Add a number
    When the user searches subscribers containing "adsp4.t@gov.ab.ca"
    Then the user "views" the subscriber of "autotest-DO-NOT-DELETE", "adsp4.t@gov.ab.ca", "EMPTY"
    When the user clicks the subscriber of "autotest-DO-NOT-DELETE", "adsp4.t@gov.ab.ca", "EMPTY"
    And the user clicks "edit" button on subscriber details pane
    Then the user views Edit subscriber modal
    When the user enters "7808001234" in Phone number field
    And the user clicks Save button in Edit subscriber modal
    And the user searches subscribers containing "7808001234"
    Then the user "views" the subscriber of "autotest-DO-NOT-DELETE", "adsp4.t@gov.ab.ca", "7808001234"
    # Edit a number
    When the user clicks the subscriber of "autotest-DO-NOT-DELETE", "adsp4.t@gov.ab.ca", "7808001234"
    And the user clicks "edit" button on subscriber details pane
    Then the user views Edit subscriber modal
    When the user enters "7808005678" in Phone number field
    And the user clicks Save button in Edit subscriber modal
    And the user searches subscribers containing "7808005678"
    Then the user "views" the subscriber of "autotest-DO-NOT-DELETE", "adsp4.t@gov.ab.ca", "7808005678"
  # CS-5542
  # # Delete a number
  # When the user clicks the subscriber of "autotest-DO-NOT-DELETE", "adsp4.t@gov.ab.ca", "7808005678"
  # And the user clicks "edit" button on subscriber details pane
  # Then the user views Edit subscriber modal
  # When the user enters "EMPTY" in Phone number field
  # And the user clicks Save button in Edit subscriber modal
  # And the user searches subscribers containing "adsp4.t@gov.ab.ca"
  # Then the user "views" the subscriber of "autotest-DO-NOT-DELETE", "adsp4.t@gov.ab.ca", "EMPTY"
  # And the user "should not view" the subscriber of "autotest-DO-NOT-DELETE", "adsp4.t@gov.ab.ca", "7808005678"

  @TEST_CS-1339 @REQ_CS-1308 @REQ_CS-1233 @regression
  Scenario: As a tenant admin, I can configure what channels are supported by a notification type, so that I can support multiple channels of notifications.
    Given a tenant admin user is on notification types page
    # Add a notification type
    When the user clicks Add notification type button on Notification type page
    Then the user views Add notification type modal
    When the user enters "autotest-aed-multi-channels", "autotest notification desc", "public", "yes", "yes", "yes" on notification type modal
    Then the user views that email channel is greyed out
    And the user clicks Save button in notification type modal
    Then the user "views" the notification type of "autotest-aed-multi-channels", "autotest-aed-multi-channels", "yes", "yes"
    When the user clicks the notification type of "autotest-aed-multi-channels", "autotest-aed-multi-channels", "yes", "yes"
    # Add an event
    And the user clicks Add event button in "autotest-aed-multi-channels" notification type details pane
    Then the user views Select an event modal
    When the user selects "form-service:form-submitted" in the event dropdown
    And the user clicks Next button on Select an event page
    Then the user views Add an email template page
    When the user enters "autotest subject" as subject and "autotest body" as body on "email" template page
    Then the user selects "SMS" tab on the event template
    When the user enters "autotest subject" as subject and "autotest body" as body on "SMS" template page
    And the user clicks Add button in Add an email template page
    Then the user "views" the event of "form-service:form-submitted" in "autotest-aed-multi-channels" notification type details pane
    And the user "views" "Email template configured" for the event of "form-service:form-submitted" in "autotest-aed-multi-channels" notification type details pane
    And the user "views" "SMS template configured" for the event of "form-service:form-submitted" in "autotest-aed-multi-channels" notification type details pane
    And the user "views" "No bot template configured" for the event of "form-service:form-submitted" in "autotest-aed-multi-channels" notification type details pane
    # Edit the event, remove bot & sms channels from template
    When the user clicks "edit" button in "autotest-aed-multi-channels" notification type details pane
    Then the user views Edit notification type modal for "autotest-aed-multi-channels"
    And the user views that email channel is greyed out
    When the user enters "autotest-edit-multi-channels", "Edited notification type desc", "auto-test-role1", "no", "no", "no" on notification type modal
    And the user clicks Save button in notification type modal
    And the user clicks back to notification types link in notification type details pane
    Then the user "views" the notification type of "autotest-edit-multi-channels", "autotest-aed-multi-channels", "no", "no"
    When the user clicks the notification type of "autotest-edit-multi-channels", "autotest-aed-multi-channels", "no", "no"
    Then the user "views" "Email template configured" for the event of "form-service:form-submitted" in "autotest-edit-multi-channels" notification type details pane
    And the user "should not view" "SMS template configured" for the event of "form-service:form-submitted" in "autotest-edit-multi-channels" notification type details pane
    And the user "should not view" "Bot template configured" for the event of "form-service:form-submitted" in "autotest-edit-multi-channels" notification type details pane
    # Add back bot and sms channels to see the template preserved
    When the user clicks "edit" button in "autotest-edit-multi-channels" notification type details pane
    Then the user views Edit notification type modal for "autotest-edit-multi-channels"
    When the user enters "autotest-edit-multi-channels", "Edited notification type desc", "auto-test-role2, beta-tester", "yes", "yes", "no" on notification type modal
    And the user clicks Save button in notification type modal
    And the user clicks back to notification types link in notification type details pane
    Then the user "views" the notification type of "autotest-edit-multi-channels", "autotest-aed-multi-channels", "no", "no"
    When the user clicks the notification type of "autotest-edit-multi-channels", "autotest-aed-multi-channels", "no", "no"
    And the user "views" "SMS template configured" for the event of "form-service:form-submitted" in "autotest-edit-multi-channels" notification type details pane
    And the user "views" "No bot template configured" for the event of "form-service:form-submitted" in "autotest-edit-multi-channels" notification type details pane
    # Delete the notification type
    When the user clicks "delete" button in "autotest-edit-multi-channels" notification type details pane
    Then the user views delete "notification type" confirmation modal for "autotest-edit-multi-channels"
    When the user clicks Delete button in delete confirmation modal
    Then the user "should not view" the notification type of "autotest-edit-multi-channels", "autotest-aed-multi-channels", "no", "no"

  # TEST DATA: a precreated event of "Autotest:autotest-eventDefinition" in "autotest-notification-type"
  @TEST_CS-1157 @REQ_CS-1070 @regression
  Scenario: As a tenant admin, I can preview the rendered notification message, so I know what my subscribers will receive.
    Given a tenant admin user is on notification types page
    When the user clicks the notification type of "autotest-notification-type", "autotest-notification-type", "no", "no"
    And the user clicks "Edit templates" for the event of "Autotest:autotest-eventDefinition" in "autotest-notification-type" notification type details pane
    Then the user views an email template modal title for "Autotest:autotest-eventDefinition"
    And the user views the email subject "Autotest"
    And the user views the email body "Autotest"
    When the user clicks Close button in event template modal
    Then Preview event template modal is closed

  @TEST_CS-1289 @REQ_CS-1269 @regression
  Scenario: As a tenant admin, I can access subscription management from the notification email preview.
    Given a tenant admin user is on notification types page
    When the user clicks the core notification type of "Application health check change", "status-application-health-change", "no", "yes"
    Then the user "views" the event of "status-service:health-check-started" in "Application health check change" notification type details pane
    When the user clicks "edit" button for "status-service:health-check-started" in "Application health check change" notification type details pane
    Then the user views the link for managing email subscription
    When the user clicks Close button in event template modal
    Then Preview event template modal is closed

  @TEST_CS-1170 @REQ_CS-1074 @regression
  Scenario: As a tenant admin, I can override the email template for a platform notification type, so that I can customize the notification that is sent
    Given a tenant admin user is on notification types page
    When the user clicks the core notification type of "Application status update", "status-application-status-change", "yes", "yes"
    And the user clicks "Edit templates" for the event of "status-service:application-status-changed" in "Application status update" notification type details pane
    Then the user views an email template modal title for "status-service:application-status-changed"
    When the user enters "autotest subject" as subject and "autotest body" as body on "email" template page
    And the user clicks Save all button in template modal
    And the user "views" "Reset" for the event of "status-service:application-status-changed" in "Application status update" notification type details pane
    And the user clicks "Reset" for the event of "status-service:application-status-changed" in "Application status update" notification type details pane
    Then the user views Reset email template modal
    When the user clicks Delete button in Reset email template modal
    Then the user "should not view" "Reset" for the event of "status-service:application-status-changed" in "Application status update" notification type details pane

  # TEST DATA: a precreated subscription of "autotest-DO-NOT-DELETE", "adsp4.t@gov.ab.ca" under "Application health check change" with some criteria details
  @TEST_CS-1431 @REQ_CS-1404 @regression
  Scenario: As a tenant admin, I can see criteria details for a subscription with criteria, so I know the context for which a user receives notifications
    Given a tenant admin user is on notification subscriptions page
    When the user types "autotest-DO-NOT-DELETE" in Search subuscriber address as field and "adsp4.t@gov.ab.ca" in Search subscriber email field
    And the user clicks Search button on notifications page
    Then the user "views" the subscription of "autotest-DO-NOT-DELETE", "adsp4.t@gov.ab.ca" under "Application health check change"
    When the user clicks eye icon of "autotest-DO-NOT-DELETE", "adsp4.t@gov.ab.ca" under "Application health check change"
    Then the user views the details of "autotest-DO-NOT-DELETE", "adsp4.t@gov.ab.ca" under "Application health check change"

  @TEST_CS-329 @REQ_CS-1087 @regression
  Scenario: As a tenant admin, I can preview an email template as I edit, so I have an accurate preview of the notification.
    Given a tenant admin user is on notification types page
    # Preview in Add flow
    When the user clicks the notification type of "autotest-notification-type", "autotest-notification-type", "no", "no"
    And the user clicks Add event button in "autotest-notification-type" notification type details pane
    Then the user views Select an event modal
    When the user selects "tenant-service:tenant-deleted" in the event dropdown
    And the user clicks Next button on Select an event page
    Then the user views Add an email template page
    When the user enters "autotest subject" as subject and "autotest body" as body on "email" template page
    Then the user views the email template preview of "autotest subject" as subject and "autotest body" as body
    And the user clicks Add button in Add an email template page
    # Preview in Edit mode
    And the user clicks "Edit templates" for the event of "tenant-service:tenant-deleted" in "autotest-notification-type" notification type details pane
    Then the user views an email template modal title for "tenant-service:tenant-deleted"
    When the user enters "autotest subject edited" as subject and "autotest body edited" as body on "email" template page
    Then the user views the email template preview of "autotest subject edited" as subject and "autotest body edited" as body
    When the user clicks Save all button in template modal
    # Delete an event
    And the user clicks "delete" button for "tenant-service:tenant-deleted" in "autotest-notification-type" notification type details pane
    Then the user views delete "event" confirmation modal for "tenant-service:tenant-deleted"
    When the user clicks Delete button in delete confirmation modal
    Then the user "should not view" the event of "tenant-service:tenant-deleted" in "autotest-notification-type" notification type details pane

  @TEST_CS-1375 @REQ_CS-1237 @regression
  Scenario: As a tenant admin, I can configure an SMS message template for a notification type event, so I can provide SMS notifications.
    Given a tenant admin user is on notification types page
    When the user clicks the notification type of "autotest-notification-type", "autotest-notification-type", "no", "no"
    And the user clicks Add event button in "autotest-notification-type" notification type details pane
    Then the user views Select an event modal
    When the user selects "status-service:application-status-changed" in the event dropdown
    And the user clicks Next button on Select an event page
    When the user selects "SMS" tab on the event template
    And the user enters "{{event.payload.application.name}} status is changed" as subject and "{{event.payload.application.description}} status is changed body" as body on "SMS" template page
    Then the user views the SMS template preview of "{{event.payload.application.name}} status is changed" as subject and "{{event.payload.application.description}} status is changed body" as body
    When the user clicks Save all button in template modal
    Then the user "views" "SMS template configured" for the event of "status-service:application-status-changed" in "autotest-notification-type" notification type details pane
    # Delete an event
    When the user clicks "delete" button for "status-service:application-status-changed" in "autotest-notification-type" notification type details pane
    Then the user views delete "event" confirmation modal for "status-service:application-status-changed"
    When the user clicks Delete button in delete confirmation modal
    Then the user "should not view" the event of "status-service:application-status-changed" in "autotest-notification-type" notification type details pane

  @TEST_CS-1392 @REQ_CS-1234 @regression
  Scenario: As a tenant admin, I can configure a Bot message template for a notification type event, so I can provide slack/teams notifications.
    Given a tenant admin user is on notification types page
    When the user clicks the notification type of "autotest-notification-type", "autotest-notification-type", "no", "no"
    And the user clicks Add event button in "autotest-notification-type" notification type details pane
    Then the user views Select an event modal
    When the user selects "status-service:application-notice-published" in the event dropdown
    And the user clicks Next button on Select an event page
    When the user selects "Bot" tab on the event template
    And the user enters "{{event.payload.application.name}} has a notice published" as subject and "{{event.payload.application.name}} has a notice published body" as body on "bot" template page
    Then the user views the Bot template preview of "{{event.payload.application.name}} has a notice published" as subject and "{{event.payload.application.name}} has a notice published body" as body
    When the user clicks Save all button in template modal
    Then the user "views" "Bot template configured" for the event of "status-service:application-notice-published" in "autotest-notification-type" notification type details pane
    # Delete an event
    When the user clicks "delete" button for "status-service:application-notice-published" in "autotest-notification-type" notification type details pane
    Then the user views delete "event" confirmation modal for "status-service:application-notice-published"
    When the user clicks Delete button in delete confirmation modal
    Then the user "should not view" the event of "status-service:application-notice-published" in "autotest-notification-type" notification type details pane

  @TEST_CS-1164 @REQ_CS-1072 @regression
  Scenario: As a tenant admin, I can configure a notification email message template to use standard GoA email format, so that I can have a consistent look for emails.
    Given a tenant admin user is on notification types page
    # Preview an email without <html> or </html>
    When the user clicks the notification type of "autotest-notification-type", "autotest-notification-type", "no", "no"
    And the user clicks "Edit templates" for the event of "form-service:form-locked" in "autotest-notification-type" notification type details pane
    Then the user views an email template modal title for "form-service:form-locked"
    And the user views the hint text for GoA wrapper in event template modal
    And the user "views" GoA header and footer in the email preview
    When the user clicks Close button in event template modal
    Then Event template modal is closed
    # Preview a html email with <html> and </html>
    When the user clicks "Edit templates" for the event of "form-service:form-unlocked" in "autotest-notification-type" notification type details pane
    Then the user views an email template modal title for "form-service:form-unlocked"
    And the user "should not view" GoA header and footer in the email preview
    When the user clicks Close button in event template modal
    Then Event template modal is closed

  # TEST DATA: a precreated event of "Autotest:autotest-eventDefinition" in "autotest-notification-type"
  @accessibility @regression
  Scenario: As a tenant admin, I can use notification pages without any critical or serious accessibility issues
    Given a tenant admin user is on notification overview page
    Then no critical or serious accessibility issues on "notification overview page"
    When the user clicks edit button for contact information
    Then the user views Edit contact information modal on notification overview page
    # And no critical or serious accessibility issues for "edit notification contact information modal" on "notification overview page"
    And the user clicks Cancel button in Edit contact information modal
    When the user clicks Add notification type button
    Then the user views Add notification type modal
    And no critical or serious accessibility issues for "notification type modal" on "notification overview page"
    When the user clicks Cancel button in notification type modal
    When the user selects "Notification types" tab for "Notification"
    Then no critical or serious accessibility issues on "notification types page"
    When the user clicks the notification type of "autotest-notification-type", "autotest-notification-type", "no", "no"
    When the user clicks Add event button in "autotest-notification-type" notification type details pane
    Then the user views Select an event modal
    # CS-1826 is pending for fix
    # And no critical or serious accessibility issues for "select an event modal" on "notification types page"
    When the user clicks Cancel button in Select an event modal
    # When the user clicks "edit" button for "Autotest:autotest-eventDefinition" in "autotest-notification-type" notification type details pane
    # Then the user views an email template modal title for "Autotest:autotest-eventDefinition"
    # And no critical or serious accessibility issues for "event template modal" on "notification types page"
    # When the user clicks Close button in event template modal
    # Then Preview event template modal is closed
    When the user selects "Subscriptions" tab for "Notification"
    Then no critical or serious accessibility issues on "notification subscriptions page"
    When the user selects "Recipient registry" tab for "Notification"
    Then no critical or serious accessibility issues on "notification recipient registry page"

  @TEST_CS-3364 @REQ_CS-3331 @regression
  Scenario: As a tenant admin, I can configure the from email of notifications, so subscribers receive notifications from a known email
    Given a tenant admin user is on notification overview page
    # Invalid email address and help content
    When the user clicks Edit button for email information
    Then the user "views" Edit email information modal
    And the user views help content of "Email must be a real email with a inbox"
    When the user enters "adsp.t.gov.ab.ca" in the email field in Edit email information modal
    And clicks Save button in Edit email information modal
    Then the user views "You must enter a valid email" in the Edit email information modal
    When the user clicks Cancel button in the Edit email information modal
    Then the user "should not view" Edit email information modal
    And the user "should not view" the email address of "adsp.t.gov.ab.ca" under From email
    # New valid from email address
    When the user clicks Edit button for email information
    Then the user "views" Edit email information modal
    When the user enters "auto.test@gov.ab.ca" in the email field in Edit email information modal
    And clicks Save button in Edit email information modal
    Then the user "views" the email address of "auto.test@gov.ab.ca" under From email
    # Restore to the default from email address
    When the user clicks Edit button for email information
    Then the user "views" Edit email information modal
    When the user enters "adsp.t@gov.ab.ca" in the email field in Edit email information modal
    And clicks Save button in Edit email information modal
    Then the user "views" the email address of "adsp.t@gov.ab.ca" under From email