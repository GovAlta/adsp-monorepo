# Stage: postman

A collection a tester imports and runs end to end with the Collection Runner, against UAT, with no edits beyond
their own credentials. It holds one request per scenario covered by `postman`.

## Build

Take the request shapes from the scenario table, the specs' request cases and the service's `*.swagger.yml`. A
collection already attached to the ticket (step 1) is a source too, for request shapes and the UAT data it names;
this stage's collection replaces it. Take
the service root and its route prefix from the UAT directory, which needs no sign-in:

```
curl -s https://directory-service.adsp-uat.alberta.ca/directory/v2/namespaces/platform/entries
```

Here `urn:ads:platform:<service>` is the root, and `urn:ads:platform:<service>:v1` is the root plus its prefix, such
as `/value/v1`.

Write `tmp/test-handoff/<KEY>/<KEY>-<slug>.postman_collection.json` in Postman v2.1. The slug is 2 to 5 kebab-case
words from the ticket summary.

**Variables.** Declare on the collection only what its requests use, with these names:

| Variable | Value |
|---|---|
| `base_url` | The service root from the directory |
| `keycloak_url` | `https://access-uat.alberta.ca` |
| `tenant_realm_id` | The autotest realm ([setup.md](setup.md#uat-tenants)) |
| `tenant_client_id` | `full-scope` (public client, password grant) |
| `tenant_username`, `tenant_password` | Empty: from the tester's environment |
| `core_realm`, `core_client_id` | `core`, `postman-client` (client_credentials) |
| `core_client_secret` | Empty: from the tester's environment |
| `tenant_token`, `core_token` | Empty: set by `0. Setup` |
| Ticket-specific values | Fixed on UAT: the value. Any value works: a placeholder, and the description says so. Supplied by the tester or created by Setup: empty. |

Give every empty variable a description in the form `<What it is>. Get it from: <Where>`, for example
`Your UAT test user's password. Get it from: Your UAT Postman environment.` The comment's "Set before running" table
is generated from these descriptions.

**Folders**, in run order:

1. `0. Setup`: present when a caller signs in or a check needs data.
   - **Tenant token**: a password grant to
     `{{keycloak_url}}/auth/realms/{{tenant_realm_id}}/protocol/openid-connect/token`, with `grant_type=password`,
     `client_id`, `username` and `password` (urlencoded).
   - **Its test** asserts 200, saves the token with `pm.collectionVariables.set('tenant_token', ...)`, and asserts
     the role the scenarios rely on, so a misconfigured user fails here instead of halfway through:
     ```
     const claims = JSON.parse(atob(token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')));
     const roles = (claims.resource_access?.['urn:ads:platform:<service>'] || {}).roles || [];
     ```
   - **Core token**: the same with `grant_type=client_credentials` on `{{core_realm}}`, asserting a role only when
     a scenario relies on one.
   - **Data**: after the tokens, any data the checks need, saving ids with `pm.collectionVariables.set`.
2. `1. Checks`: one request per `postman` scenario.
   - **Name**: `S<n> <METHOD> <path after the route prefix> - <expected>`, putting a JSON query into plain words, for
     example `S3 GET /values/{name}?after=not-base64 - 400` or `S1 GET /metrics criteria not JSON - 400`.
   - **Description**: the scenario's Given / When / Then.
   - **Test**: asserts the status code and the scenario's body fact. For an error with no specified message, assert
     that `errorMessage` is a non-empty string.
   - **JSON query values**: encode them with `encodeURIComponent` in the request URL.
3. `2. Controls`: present when a check could fail because of the data rather than the change. Name each `C<n>` the
   same way, for example `C1 GET /values/{name} own tenant - 200` beside an isolation check's 404.
4. `9. Cleanup`: deletes what Setup created.

**Writes.** A request that changes data has `[writes]` in its name and targets the autotest tenant. Prefer data that
`9. Cleanup` can delete. Data the API cannot delete, such as an event or a value record, is named in the comment's
Writes line. A non-GET request that only reads, such as a lookup, or one rejected before anything is stored, starts
its description with `Only reads:`. For a multipart upload, use a raw body with a fixed boundary so nobody has to
pick a file.

**Description** of the collection:
- what the change does, with its PR links (1 or 2 lines);
- how to run it: select the UAT Postman environment, or fill the "Set before running" values in Current Value, then
  run the whole collection;
- which callers and roles it needs;
- what it cannot prove.

## Check

```
node .claude/skills/adsp-test-handoff/scripts/collection.mjs check tmp/test-handoff/<KEY>/<file>
node .claude/skills/adsp-test-handoff/scripts/collection.mjs empty-vars tmp/test-handoff/<KEY>/<file>
```

Done when:
- every `postman` scenario has exactly one `S<n>` request;
- `check` exits 0 with no warnings;
- `empty-vars` lists only what a tester really sets.

## Comment

Write the draft to `tmp/test-handoff/<KEY>/postman-comment.md`:

```
### UAT test aid: Postman collection

Attached: <KEY>-<slug>.postman_collection.json
<1 or 2 lines on what the change does>

Run: import the file, select your UAT Postman environment (or fill the values below in Current Value), then run the
whole collection with the Collection Runner. Folder 0 signs in.

Set before running:

<the empty-vars output>

| Request | Call | Expected |
|---|---|---|
| S1 GET /metrics criteria not JSON - 400 | GET {{base_url}}/value/v1/{{value_namespace}}/values/{{value_name}}/metrics?criteria=not-json | 400 |
| S8 POST /values/{name} tenantId=123 - 400 | POST {{base_url}}/value/v1/{{value_namespace}}/values/{{value_name}} with body {"tenantId": 123, "value": {}} | 400 |

Writes: <none, or what Setup creates in autotest, what Cleanup deletes, and what stays>
```

List the Checks and the Controls, and show JSON query values decoded. When `empty-vars` prints "Nothing to set",
replace the Run paragraph and the "Set before running" section with:
`Run: import the file and run the whole collection with the Collection Runner; it needs no sign-in.`

Attach the collection file itself.
