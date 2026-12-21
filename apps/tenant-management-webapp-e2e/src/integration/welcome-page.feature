@welcome-page
Feature: Tenant management welcome page

    @smoke-test @regression
    Scenario: As a tenant management user, I can see the welcome page
        When the user goes to the tenant management welcome page
        Then the user views the tenant management welcome page title

    @regression
    Scenario Outline: As a tenant management user, I can log in tenant management web app
        Given the user is on the tenant management welcome page
        When the user clicks Sign in button on welcome page
        And the user enters "<Username>" and "<Password>", and clicks login button
        Then the user views the page of "<Page>" based on if the user created a tenant before or not

        Examples:
            | Username    | Password       | Page            |
            | env{email}  | env{password}  | Tenant Login    |
            | env{email2} | env{password2} | Tenant Creation |

    # TEST DATA: a user has created a tenant before
    @TEST_CS-331 @REQ_CS-370 @regression @tenant-signup
    Scenario: User created a tenant can create another tenant
        Given the user is on the tenant management welcome page
        When the user selects Request a tenant button
        And the user clicks Sign in button
        And the user enters "env{email}" and "env{password}", and clicks login button
        Then the user views create tenant page

    # TEST DATA: a user has created 3 tenants
    @TEST_CS-6144 @REQ_CS-5903 @regression @tenant-signup
    Scenario: User created 3 tenants cannot create another tenant
        Given the user is on the tenant management welcome page
        When the user selects Request a tenant button
        And the user clicks Sign in button
        And the user enters "env{email3}" and "env{password3}", and clicks login button
        Then the user views an error message indicating that no more tenants can be created

    # TEST DATA: a user is an admin in multiple tenants
    @TEST_CS-6134 @REQ_CS-5866 @regression @tenant-signup
    Scenario: As a tenant admin user with multiple tenants, I can see a list of tenants to choose from after signing in
        Given the user is on the tenant management welcome page
        When the user clicks Sign in button on welcome page
        And the user enters "env{email3}" and "env{password3}", and clicks login button
        Then the user views a page with title of "Please choose the tenant you want to login"
        And the user views a list of tenants with Tenant Name, Realm and a login button for each tenant

    # TEST DATA: autotest tenant exists
    @TEST_CS-332 @REQ_CS-791 @regression
    Scenario: As a tenant management user, I cannot create a tenant having a name with special chars or the same as an existing name
        Given the user is on the tenant management welcome page
        When the user selects Request a tenant button
        And the user clicks Sign in button
        And the user enters "env{email2}" and "env{password2}", and clicks login button
        Then the user views create tenant page
        When the user enters "autotest!&%" as tenant name, clicks create tenant button and waits "2" seconds
        Then the user views the error message of "Value not valid for Tenant name: Names cannot contain special characters (e.g. ! & %)." for tenant creation
        When the user enters "autoTest" as tenant name, clicks create tenant button and waits "2" seconds
        Then the user views the error message of "This tenant name has already been used" for tenant creation

    # Ignore the tenant creation test due to a blocked issue CS-2949
    # TEST DATA: a user has beta-test role, but never created a tenant before
    # TEST DATA: the core api user needs tenant-service-admin role to delete a tenant
    @TEST_CS-297 @REQ_CS-370 @REQ-CS-193 @regression @tenant-signup @ignore
    Scenario: User didn't create a tenant before can create a new tenant
        Given the user is on the tenant management welcome page
        When the user selects Request a tenant button
        And the user clicks Sign in button
        And the user enters "env{email2}" and "env{password2}", and clicks login button
        Then the user views create tenant page
        When the user enters "autotest signup" as tenant name, clicks create tenant button and waits "30" seconds
        Then the user views the tenant is successfully created message
        And the new tenant login button is presented
        When the user clicks the tenant login button
        Then the user views the tenant login page
        # Delete the created tenant for the next test run
        When the user sends the delete tenant request
        Then the new tenant is deleted

    @accessibility @regression
    Scenario: As a tenant management user, I can see the welcome page without any critical and serious accessibility issues
        When the user goes to the tenant management welcome page
        Then no critical or serious accessibility issues on "tenant management welcome page"

    # Window.open stubbing doesn't work with the new Loadmore button of shadow element
    @TEST_CS-1435 @REQ_CS-1384 @regression @ignore
    Scenario: As an interested service owner, I can see examples on the tenant admin landing page, so I can find and go to examples
        When the user goes to the tenant management welcome page
        Then the user views Chat app card under Example apps section
        And the Learn More button for Chat app redirects users to ADSP Chat Example