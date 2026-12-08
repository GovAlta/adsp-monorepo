# Setup

What a developer or tester needs once per machine. Steps marked **(person)** need your own sign-in; an agent can
check the rest.

## Tools

- **Atlassian MCP server**, signed in: Claude Code's Atlassian connector, or in VS Code the Atlassian remote MCP
  server (`https://mcp.atlassian.com/v2/mcp`) added to your user MCP configuration. **(person)**
- **GitHub CLI**: `gh auth status` shows an account that can read `GovAlta/adsp-monorepo`.
- **Node 24** with `npx`. newman is fetched by `npx --yes newman@6` on first use; nothing is added to the repo.

## UAT tenants

| Tenant | Realm | Tenant ID |
|---|---|---|
| autotest | `2ef492af-0a16-470b-9ea5-c8bfa7b08a7c` | `61e6f9893714a9001137086b` |
| Platform | `b9c9b75a-d90f-4df2-99c5-5825dd81349f` | `61dc870340a8b800110414dd` |
| core | `core` | none: a core token has no `tenantId` |

Keycloak: `https://access-uat.alberta.ca`. A core caller acts on a tenant with
`?tenantId=urn:ads:platform:tenant-service:v2:/tenants/<id>`.

## Clients

- `full-scope`: public client in the tenant realms, used for the password grant. No secret.
- `postman-client`: confidential client in `core`, used for `client_credentials`. Ask a teammate for its secret.

## Your UAT test user (person)

Create your own account, for example `auto.test.<yourname>@gov.ab.ca`, so its password can sit in a local file
without exposing your real GoA account. You need Keycloak admin rights in each realm.

1. Open `https://access-uat.alberta.ca/auth/admin/<realm>/console`.
2. Users > Add user: username and email `auto.test.<yourname>@gov.ab.ca`, **Email verified** on, no required actions.
3. Credentials > Set password: a long random password, **Temporary** off. Use the same password in each realm.
4. Role mapping: `tenant-admin` plus the client roles of the services you test (for example
   `urn:ads:platform:value-service` `value-reader`). For a lower-privileged caller, create a second user rather than
   changing this one.
5. Repeat in each tenant realm you test (typically autotest and Platform).
6. Sign in once at `https://adsp-uat.alberta.ca/<realm>/login?kc_idp_hint=` and confirm no password-reset or
   verify-email prompt appears.

## Your UAT Postman environment

Create `~/.adsp/postman/uat.postman_environment.json` and run `chmod 600` on it. Import the same file into Postman to
run collections by hand.

```json
{
  "name": "ADSP UAT (my test user)",
  "values": [
    { "key": "tenant_realm_id", "value": "2ef492af-0a16-470b-9ea5-c8bfa7b08a7c", "enabled": true },
    { "key": "tenant_username", "value": "auto.test.<yourname>@gov.ab.ca", "enabled": true },
    { "key": "tenant_password", "value": "<password>", "type": "secret", "enabled": true },
    { "key": "core_client_secret", "value": "<postman-client secret>", "type": "secret", "enabled": true }
  ]
}
```

Keep it to credentials and realm ids. Environment values override collection values, so a `base_url` here would
point every collection at one service, and a `*_token` here would hide the token `0. Setup` fetches.

Check it by running only the token folder of any handoff collection:

```
npx --yes newman@6 run <collection> -e ~/.adsp/postman/uat.postman_environment.json --folder "0. Setup"
```
