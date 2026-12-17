# @abgov/adsp-sdk-mcp-server

An MCP (Model Context Protocol) server that gives an AI coding assistant grounded, sourced answers about the
[Alberta Digital Service Platform](https://govalta.github.io/adsp-monorepo) (ADSP) and the Node SDK
(`@abgov/adsp-service-sdk`), instead of guessing.

It bundles the ADSP documentation site content, the OpenAPI specs of ADSP services, and a curated reference of every
`@abgov/adsp-service-sdk` export, and exposes them via fifteen tools, plus `list_my_tenants` and `create_tenant` on the hosted server
([HTTP transport](#http-transport)):

- `find_adsp_services` — match a product need, in the user's own words, to the ADSP services that provide it, so an
  agent reuses a platform service instead of building one. See [Matching needs to services](#matching-needs-to-services).
  Returns `next`.
- `search_adsp_docs` — keyword search across ADSP platform docs (getting started, architecture, service concepts,
  tutorials). Common words people use that the docs don't, such as `websocket` or `auth`, also search for the
  docs' own terms (`src/search/aliases.ts`). Returns `related` (on the top result) and `next`.
- `list_adsp_docs` — list the path and title of every bundled doc page, optionally under a path prefix such as
  `services/`, for browsing when keyword search misses. Returns `next` for a prefix that matches five pages or fewer.
- `read_adsp_doc` — read the full content of a doc page found via search or the list. Returns `related` and `next`
  in a second block.
- `search_sdk_reference` — search `@abgov/adsp-service-sdk` by symbol name, module, or keyword; returns full symbol
  details (kind, description, option/return shape, example, deprecated flag). Returns `related` and `next`.
- `get_platform_quickstart` — the canonical `initializeService` usage pattern (the common case for a tenant service
  built on top of ADSP) and a capabilities summary, for the most common question: how to start using ADSP from a
  Node service.
- `get_app_quickstart` — the same for a browser app (for example React): signing users in through token-handler,
  real-time updates from push-service, the Tenant Admin set-up both need, and which parts run in the browser. See
  [Building a browser app](#building-a-browser-app).
- `diagnose_adsp_error` — turn an error from a Node service calling ADSP (a status code, an SDK message or a short
  description) into the likely causes, most likely first, each with its fix, a check and the tool to call next. See
  [Diagnosing errors](#diagnosing-errors). Returns `next`.
- `list_service_roles` — **live: talks to a real ADSP environment**, not bundled/offline data. Reads every platform
  service's registered RBAC role from tenant-service configuration, so an agent can pick a least-privileged role
  instead of defaulting to an admin role.
- `get_service_configuration_schema` — **live.** Reads platform services' configuration schemas from
  configuration-service, for the shape of `serviceConfigurations` entries in `initializeService`.
  On the hosted server both take a `tenant` and sign the user in to it; see
  [Signing in for the server](#signing-in-for-the-server).
- `list_my_tenants` — **live, hosted server only.** The active tenants the signed-in user administers (name, realm
  and id), read from tenant-service with the server's own sign-in for the user. Always says the user can also
  create a new tenant. See [Signing in for the server](#signing-in-for-the-server).
- `create_tenant` — **live, hosted server only, writes.** Creates a tenant with the signed-in user as its
  administrator, once the user approves it on a confirmation page in their browser. Called again with the same name,
  it reports whether the tenant is still being set up, ready (with its realm) or failed. See
  [Creating a tenant](#creating-a-tenant).
- `get_adsp_mcp_server_info` — this server's version and where its bundled content came from: the docs source
  commit, the `@abgov/adsp-service-sdk` version the SDK reference matches, and the release time. Lets an agent warn
  that an answer may be stale.
- `list_service_apis` — the ADSP services that publish a REST API, with URN and operation count, under `results`.
- `search_service_endpoints` — keyword search over those services' endpoints (path, summary, tags, description),
  optionally within one service. Returns `related` and `next`.
- `read_service_endpoint` — one endpoint as its service's OpenAPI spec defines it: description, parameters, request
  body and responses with schema references inlined. `access` quotes the description's sentences about roles,
  tenancy and anonymous access; structured role metadata is planned (CS-5731). **Live for one field:** `url`, the
  endpoint's full URL in the user's environment, from the directory service; left out when the directory can't be
  reached. Returns `related` and `next`.
- `resolve_service_url` — **live, no sign-in.** Resolves a platform service or API URN, such as
  `urn:ads:platform:file-service` or `urn:ads:platform:tenant-service:v2`, to its URL in the user's environment;
  without a URN, lists every platform directory entry. Also returns which directory it used and why. Tenant
  namespaces aren't supported. See [Which environment the directory tools use](#which-environment-the-directory-tools-use).

### Which environment the directory tools use

`resolve_service_url` and the `url` on `read_service_endpoint` read the platform entries of the directory service
(`GET /directory/v2/namespaces/platform/entries`), which needs no token, so neither asks the user to sign in. Each
result's `directory` says which directory was used and where it came from:

| Transport | Directory                                                                                                                                                                  |
| --------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| stdio     | `ADSP_DIRECTORY_SERVICE_URL` if set, else the preset for `ADSP_ENV`, else the environment from the last `npx @abgov/adsp-cli login --env`, else `prod`, as `adsp-cli` does |
| HTTP      | The instance's `ADSP_DIRECTORY_SERVICE_URL`, which the server needs to start. Each hosted instance serves one environment                                                  |

Over stdio, a `source` of `the prod default` means nothing chose an environment, so check it before trusting a prod
URL.

### Building a browser app

`get_app_quickstart` is for a team building a browser app on ADSP rather than a Node service, so an agent asked "how
do I sign my app's users in?" gets token-handler instead of the service-to-service client credentials flow. It covers:

- a table of what runs where: the browser, the app's reverse proxy, token-handler, push-service, an optional backend
  service, and the one-time Tenant Admin set-up;
- signing in with token-handler: configuring and registering the client, the reverse proxy, the browser's sign-in,
  session, API and sign-out paths, and CSRF. It names OpenID Connect in the browser as the alternative, for apps that
  need the user's token in the browser;
- real-time updates: registering a stream with `eventStreams` first, then subscribing with `socket.io-client`, and who
  may subscribe. An app that signs in through token-handler holds no token, so it can use public streams only;
- a checklist of the one-time set-up: the token-handler client, the backend's directory entry, and creating and
  assigning service roles, apart from what the backend registers at startup;
- `samples/chat-app` and `samples/chat-service` as the worked example. chat-app signs in with OpenID Connect in the
  browser, not token-handler, and needs that token because the stream it subscribes to isn't public.

It gives no UI component or design guidance: it points to the GoA design-system MCP server (`goa-design-system`).
`src/tools/registerAppQuickstartTool.spec.ts` checks the guide against the repo: the doc pages and sample files it
names exist, its token-handler configuration and stream fields are in the token-handler schema and the SDK `Stream`
type, and the roles, paths and URNs it lists appear in the docs it cites (`APP_GUIDE_SOURCES` in the tool).

### Matching needs to services

`find_adsp_services` takes one `need`, or several requirement lines as `needs`, and returns `structuredContent` that
matches the tool's `outputSchema`, with the same JSON as text. For each need:

| Field          | Meaning                                                                                                                                                                                                                                                                                             |
| -------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `matches`      | Up to five services, best first. Each has `service`, `fit` (`strong`, `partial` or `weak`) and `reason`, the catalog sentence that best explains the match. With `response_format: "detailed"`, each also has `name`, `dependsOn`, `registration`, `doc`, `fitQuestions`, `risks` and `specialist`. |
| `ask`          | `true` when no match is strong, or more than one is. The agent should ask the user instead of choosing.                                                                                                                                                                                             |
| `fitQuestions` | What to ask when `ask` is `true`: each candidate's fit questions, or what the service is for.                                                                                                                                                                                                       |
| `observability` | For observability or OpenTelemetry needs, the onboarding `doc`, `agentInstructions` and `reviewChecklist`. This is cross-cutting guidance, not a service to register. |
| `noMatch`      | Present when no service fits the need, or when the need hits a gap a planner pattern records, such as fee payment. A known gap carries the pattern's `reason` and `suggestedApproach`.                                                                                                              |

Pass `{"need":"observability"}` to get the instructions and checklist on their own, or include `"observability"`
as a separate entry in `needs` alongside product requirements. Follow `read_adsp_doc` on `platform/observability.md`
for the worked example and verification steps.

`registration` says how a service built with `@abgov/adsp-service-sdk` sets the service up: `fields` lists the
`ServiceRegistration` fields the SDK writes to it (`fileTypes` for file-service), and `serviceConfigurations` is the
`serviceId` for a `serviceConfigurations` entry, when the service takes configuration from yours (check with
`get_service_configuration_schema`).

Ranking is deterministic and offline. Each query term found in a service's entry counts, weighted by how rare the term
is across services and by where it is found: the service index line and the planner specialist's purpose count most,
then the patterns' reasons for the service, then fit questions and risks. A pattern whose domain language matches the
need also lifts the services it maps. A match is `strong` when it scores at least 0.75 of the best match and the
service's entry contains at least 30% of the need's terms; matching on a single shared word is not enough to choose
without asking.

The catalog, `assets/capabilities.json`, is generated by `scripts/capabilities.mjs` from:

- `docs/services/services.md`: every service, its guide and its "Use it to" line;
- `apps/project-planner-service/src/planner/specialists.ts`: purpose, fit questions, dependencies and risks. Services
  with no specialist are in the catalog with `specialist: false`;
- `apps/project-planner-service/src/planner/patterns.ts`: the business patterns, their service mappings and the gaps
  they record;
- `libs/adsp-service-sdk/src/registration/registration.ts`: which `ServiceRegistration` field configures which service;
- `docs/platform/observability.md`: the lists under **Agent instructions** and **Review checklist**.

### Diagnosing errors

`diagnose_adsp_error` takes one `symptom`: what the agent saw, such as `401 calling file-service`, an SDK message
such as `Failed to find directory entry for urn:ads:platform:pdf-service`, or a short description. It answers offline,
from the SDK's own error and log messages and the bundled docs, and returns up to three diagnoses:

| Field      | Meaning                                                                                                                                                                                                                   |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `id`       | One of `service-call-401`, `service-call-403`, `configuration-undefined`, `tenant-not-resolved`, `directory-lookup-failed`, `token-request-failed`                                                                        |
| `match`    | `exact` when the symptom contains a known SDK message; `strong` for a status code with context (a named service, or words such as "calling") or two or more of the diagnosis's keywords; `weak` for a bare `401` or `403` |
| `symptom`  | The recognised symptom, in plain words                                                                                                                                                                                    |
| `causes`   | Most likely first, each with `cause` and `fix`                                                                                                                                                                            |
| `check`    | How to tell which cause applies                                                                                                                                                                                           |
| `followUp` | The tool to call next, with `arguments`, `why` and `needsSignIn` (`list_service_roles` and `get_service_configuration_schema` read the live platform)                                                                     |
| `sources`  | Doc paths the diagnosis is based on, for `read_adsp_doc`                                                                                                                                                                  |

For a `401` or `403` between services, the fix always names both Keycloak changes, an audience mapper for the target
service's URN and the service-account role, because neither alone is enough. Both come from the same text as
`get_platform_quickstart`. The `check` says how to see which change is missing, and which side's Keycloak client to
change. A service named in the symptom is matched exactly against the bundled API index, so its URN goes into the fix.
The result also carries `next.suggested_calls` for any follow-up that works offline, as other tools do;
follow-ups that need sign-in stay in `followUp` only.
A symptom it doesn't recognise, such as a single generic word, gets a plain-text answer listing what it does know.

Abridged output for `401 calling file-service`:

```json
{
  "diagnoses": [
    {
      "id": "service-call-401",
      "match": "strong",
      "symptom": "401 Unauthorized on a call between services",
      "causes": [
        {
          "cause": "The calling service's token doesn't carry the target service's URN in its `aud` (audience) claim.",
          "fix": "Step 1 — Add an audience mapper. … set \"Included Client Audience\" to `urn:ads:platform:file-service`. Step 2 — Assign the service account role. … select `urn:ads:platform:file-service` from the dropdown → assign that role. Both steps are always required. …"
        },
        {
          "cause": "The calling service's account doesn't have the role the target service requires.",
          "fix": "Make both changes above: this cause is fixed by the same two steps, never by one of them alone."
        }
      ],
      "check": "Decode the calling service's access token: … Which side are you on? …",
      "followUp": [
        {
          "tool": "list_service_roles",
          "arguments": {},
          "why": "Find the least-privileged role to assign in step 2.",
          "needsSignIn": true
        }
      ],
      "sources": ["important-notes.md"]
    }
  ]
}
```

The three API tools read the bundled OpenAPI specs (see [Bundled OpenAPI specs](#bundled-openapi-specs)), the same
content each service serves at `/swagger/docs/v1`, so they work offline.

The two live tools require logging in first (see below). Everything else in this package works fully offline with no
setup.

### Server instructions and tool annotations

The `initialize` result carries an `instructions` string (`src/instructions.ts`, about 10 lines). It covers only what
no single tool description says: call `find_adsp_services` before designing a capability, and ask the user when a
result has `ask` set; which tool answers which kind of question; how the live tools sign in, and that
`get_adsp_mcp_server_info` tells how fresh the bundled content is. The sign-in part depends on the transport: over
stdio, `list_service_roles` and `get_service_configuration_schema` need `npx @abgov/adsp-cli login`, and
`resolve_service_url` needs none; over HTTP, `list_my_tenants` comes first for work in an
existing tenant, a new tenant goes straight to `create_tenant`, and the user signs in through their AI client. Clients such
as Claude Code use it to decide when to search this server's deferred tools. It must not restate a tool description;
`server.spec.ts` fails if it shares six or more consecutive words with one.

Every tool in `tools/list` declares `readOnlyHint: true`, except `create_tenant` on the hosted server, which declares
`readOnlyHint: false`, `destructiveHint: false`, `idempotentHint: false` and `openWorldHint: true`. The offline tools
also declare `openWorldHint: false`, because they answer only from bundled content; the live tools keep the default
(open world), because they call ADSP. These are hints for the client, such as skipping a confirmation prompt, not
enforcement: the read-only guarantee is the `ToolDefinition` handler contract in `src/tools/types.ts`, and
`create_tenant` is held back by the confirmation page, not by its annotations. The tool-contract golden
(`src/fixtures/tool-contract.golden.json`) pins each tool's annotations.

This package covers the Node SDK only. Other language SDKs (`.NET`, Django, Flask, Spring) are out of scope for now.

The SDK has two entry points for two different kinds of service: `initializeService` for tenant services (the
primary audience for this package — product teams building on top of ADSP) and `initializePlatform` for cross-tenant
platform services (the ones that live in this monorepo, e.g. `directory-service`, `configuration-service`). Content
here is weighted toward `initializeService` accordingly.

### Response format

The offline tools point at the next useful call, so an agent follows from one answer to the next instead of
guessing a tool or an argument. Their JSON carries two extra fields:

| Field     | Meaning                                                                                                                                                                                                                               |
| --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `related` | Things connected to what the tool returned, each capped at three: `docs` (doc page paths), `sdkSymbols` (SDK symbol names) and `serviceApis` (service names that `search_service_endpoints` takes as `service`). Left out when empty. |
| `next`    | `suggested_calls`: up to three ready-to-make calls, each with `tool`, `arguments` and `why`. Never repeats the call just made. Left out when nothing useful follows.                                                                  |

Every name in `related` and every call in `next` exists in the bundled content, and `next` never names a tool that
needs sign-in (`list_service_roles` and `get_service_configuration_schema`), so a signed-out client can follow all of
it. A suggested `search_service_endpoints` call carries the question asked (or the page title) when that search
finds endpoints, else the service's name, and is left out when neither finds any. A one-word SDK name such as
`Tenant` counts as named by a page only inside its code. The tools keep every field they returned before. These tools used to return a bare array and now return
`{ "results": [...] }`: `search_adsp_docs`, `list_adsp_docs`, `search_sdk_reference`, `list_service_apis` and
`search_service_endpoints`. Examples below are abridged (long text shortened, later entries left out); the fields shown
are real.

`search_adsp_docs` adds `related` to its top result and `next` beside `results`:

```json
{
  "results": [
    {
      "path": "services/event-service.md",
      "title": "Event service",
      "snippet": "…",
      "score": 184,
      "related": {
        "docs": ["services/value-service.md", "services/audit-service.md", "services/configuration-service.md"],
        "sdkSymbols": ["initializePlatform"],
        "serviceApis": ["event-service"]
      }
    }
  ],
  "next": {
    "suggested_calls": [
      {
        "tool": "read_adsp_doc",
        "arguments": { "path": "services/event-service.md" },
        "why": "Top match; read the full page."
      },
      {
        "tool": "search_service_endpoints",
        "arguments": {
          "query": "send a domain event",
          "service": "event-service"
        },
        "why": "Find this service's REST endpoints for the same question."
      }
    ]
  }
}
```

`list_adsp_docs` wraps the list in `results`, one page per line. For a prefix that matches five pages or fewer it
adds `next` (`list_adsp_docs` with `prefix: "services/event"`):

```json
{
  "results": [{ "path": "services/event-service.md", "title": "Event service" }],
  "next": {
    "suggested_calls": [
      {
        "tool": "read_adsp_doc",
        "arguments": { "path": "services/event-service.md" },
        "why": "Only page under this prefix; read it."
      }
    ]
  }
}
```

`read_adsp_doc` returns the page markdown as the first block, unchanged, then a JSON block with `path`, `related`
and `next`:

```json
{
  "path": "services/event-service.md",
  "related": {
    "docs": ["services/value-service.md", "services/audit-service.md", "services/configuration-service.md"],
    "sdkSymbols": ["initializePlatform"],
    "serviceApis": ["event-service"]
  },
  "next": {
    "suggested_calls": [
      {
        "tool": "search_service_endpoints",
        "arguments": { "query": "Event service", "service": "event-service" },
        "why": "Find this service's REST endpoints."
      },
      {
        "tool": "search_sdk_reference",
        "arguments": { "query": "initializePlatform" },
        "why": "Look up the SDK symbol this page uses."
      },
      {
        "tool": "read_adsp_doc",
        "arguments": { "path": "services/value-service.md" },
        "why": "Read a page this one links to."
      }
    ]
  }
}
```

`search_sdk_reference` puts `related` (`seeAlso` symbols and the doc pages that name the symbol) on each symbol, and
`next` beside `results` (`initializeService`, with `summary`, `details` and `example` left out):

```json
{
  "results": [
    {
      "name": "initializeService",
      "kind": "function",
      "module": "initialize",
      "seeAlso": ["initializePlatform", "ServiceRegistration"],
      "related": {
        "sdkSymbols": ["initializePlatform", "ServiceRegistration"],
        "docs": ["platform/platform-node-sdk.md", "services/audit-service.md"]
      }
    }
  ],
  "next": {
    "suggested_calls": [
      {
        "tool": "read_adsp_doc",
        "arguments": { "path": "platform/platform-node-sdk.md" },
        "why": "Read a page that uses this symbol."
      },
      {
        "tool": "search_sdk_reference",
        "arguments": { "query": "initializePlatform" },
        "why": "Look up a related SDK symbol."
      }
    ]
  }
}
```

`list_service_apis` returns `{ "results": [...] }` with one entry per service and no `related` or `next`:

```json
{
  "results": [
    {
      "service": "agent-service",
      "urn": "urn:ads:platform:agent-service",
      "name": "Agent service",
      "operations": 6
    }
  ]
}
```

`search_service_endpoints` puts a single `related.docs` beside `results` (the doc pages of the services in the results,
up to three), not on each result, and suggests reading the top endpoint (`query: "upload a file"`):

```json
{
  "results": [
    {
      "service": "file-service",
      "method": "POST",
      "path": "/file/v1/files",
      "deprecated": false,
      "access": [
        "Requires an authenticated user with one of the file type's updateRoles, or the file-service-admin role; otherwise the request responds 401."
      ]
    }
  ],
  "related": { "docs": ["services/file-service.md"] },
  "next": {
    "suggested_calls": [
      {
        "tool": "read_service_endpoint",
        "arguments": {
          "service": "file-service",
          "method": "POST",
          "path": "/file/v1/files"
        },
        "why": "Read the top endpoint's parameters and schemas."
      }
    ]
  }
}
```

`read_service_endpoint` keeps the endpoint's own fields (`service`, `serviceUrn`, `method`, `path`, `deprecated`,
`access`, `description`, `tags`, `parameters`, `requestBody`, `responses`, `security`), adds `url` when the directory
answers, and adds `related` and `next`
at the top level (`POST /file/v1/files` on `file-service`):

```json
{
  "related": { "docs": ["services/file-service.md"] },
  "next": {
    "suggested_calls": [
      {
        "tool": "read_adsp_doc",
        "arguments": { "path": "services/file-service.md" },
        "why": "Read this service's documentation."
      }
    ]
  }
}
```

`find_adsp_services` adds `next` beside `results` (and in its `structuredContent`), when a need has a strong match:

```json
{
  "results": [
    {
      "need": "…",
      "ask": false,
      "fitQuestions": [],
      "matches": [{ "service": "file-service", "fit": "strong", "reason": "…" }]
    }
  ],
  "next": {
    "suggested_calls": [
      {
        "tool": "read_adsp_doc",
        "arguments": { "path": "services/file-service.md" },
        "why": "Read its guide."
      },
      {
        "tool": "search_service_endpoints",
        "arguments": {
          "query": "applicants attach supporting documents to an application",
          "service": "file-service"
        },
        "why": "Find its REST endpoints."
      }
    ]
  }
}
```

## Usage

Add it to your MCP client's server config, run via `npx`:

```json
{
  "mcpServers": {
    "adsp-sdk": {
      "command": "npx",
      "args": ["-y", "@abgov/adsp-sdk-mcp-server"]
    }
  }
}
```

### HTTP transport

To host the server instead of running it per user, start it with `MCP_TRANSPORT=http`. It serves Streamable HTTP
on one endpoint, `POST /mcp`, with a liveness check at `GET /health` and a readiness check at `GET /ready`. Every
request to `/mcp` must be signed in to the core realm (see [Signing in](#signing-in)), including `tools/list` and the
tools that answer from bundled content. A signed-in caller gets the tools above plus `list_my_tenants` and
`create_tenant`, which only the hosted server has.

There is no endpoint without a sign-in any more, and the per-tenant-realm endpoint `/mcp/<tenant realm>` and its
metadata have been removed (`404`). Anyone who can't sign in runs the server locally over stdio, as in
[Usage](#usage).

| Variable                       | Default                            | Purpose                                                                                                                                                                                                                                                                                        |
| ------------------------------ | ---------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `MCP_TRANSPORT`                | `stdio`                            | `http` to serve HTTP                                                                                                                                                                                                                                                                           |
| `PORT`                         | `3000`                             | Port to listen on                                                                                                                                                                                                                                                                              |
| `MCP_PUBLIC_URL`               | unset, required                    | The server's external base URL, for example `https://adsp-sdk-mcp.example`. `<MCP_PUBLIC_URL>/mcp` is the audience callers' tokens must carry, and `<MCP_PUBLIC_URL>/oauth/callback` the server's sign-in redirect. Never taken from request headers. Run locally, use `http://localhost:3000` |
| `ADSP_ACCESS_SERVICE_URL`      | unset, required                    | Keycloak base URL. A realm's issuer is `<url>/auth/realms/<realm>` and its signing keys are read from there                                                                                                                                                                                    |
| `ADSP_DIRECTORY_SERVICE_URL`   | unset, required                    | Directory service the live tools use to find ADSP services                                                                                                                                                                                                                                     |
| `ADSP_CORE_REALM`              | `core`                             | The realm callers sign in to                                                                                                                                                                                                                                                                   |
| `MCP_CLIENT_ID`                | `urn:ads:platform:adsp-mcp`        | The client callers' MCP clients sign in with. `/mcp` accepts tokens from no other client                                                                                                                                                                                                       |
| `MCP_SERVER_CLIENT_ID`         | `urn:ads:platform:adsp-mcp-server` | The client the server signs callers in with, to call tenant-service                                                                                                                                                                                                                            |
| `ADSP_ENVIRONMENT_NAME`        | the directory service's host name  | The ADSP environment the server creates tenants in, as the `create_tenant` confirmation page names it, for example `UAT`. Also bound into each confirmation, so one made in another environment is refused                                                                                     |
| `MCP_OFFLINE_MODE`             | `false`                            | Local development only. `true` makes `POST /mcp` skip sign-in and run every request as one fixed local caller. Refused at startup unless `MCP_PUBLIC_URL` is on `localhost` or `127.0.0.1`                                                                                                     |
| `SIGNIN_STORE`                 | `memory`                           | Where the server's own sign-ins live. `memory` keeps them in this process, which holds only for one replica. `redis` shares them, which is what lets the server run more than one. `stdio` and local HTTP need no Redis                                                                        |
| `REDIS_URL`                    | unset, required for `redis`        | For example `rediss://adsp-sdk-mcp-server-redis:6379`. `rediss` is TLS; a plain `redis` URL is refused anywhere but `127.0.0.1` or `localhost`, so a token cannot cross the network in the clear                                                                                               |
| `REDIS_PASSWORD`               | unset                              | From a Secret, never from the image or a ConfigMap                                                                                                                                                                                                                                             |
| `REDIS_CA_FILE`                | unset                              | PEM for the CA that signed Redis's serving certificate, for example `/etc/redis-ca/service-ca.crt`. A path that cannot be read stops startup, rather than connecting without verifying                                                                                                         |
| `REDIS_KEY_PREFIX`             | `mcp:signin:`                      | Scopes every key, so one Redis can be shared and an ACL written against one pattern                                                                                                                                                                                                            |
| `CORS_ORIGIN`                  | unset                              | Comma-separated browser origins allowed to call `/mcp` and its metadata, for example `https://a.example,https://b.example`. Unset allows none; `*` allows any (not for hosted use)                                                                                                             |
| `MCP_MAX_IN_FLIGHT`            | `64`                               | Signed-in `POST /mcp` requests handled at once per process. Requests without a valid token never take a slot                                                                                                                                                                                   |
| `MCP_IN_FLIGHT_WAIT_MS`        | `1000`                             | How long a request waits for a free slot before getting `503`. Also how long a live tool waits for a free upstream slot                                                                                                                                                                        |
| `MCP_RATE_LIMIT_PER_MINUTE`    | `1200`                             | `POST /mcp` and `/oauth/*` requests allowed per client IP per minute, per process, counted together. `0` turns the limit off                                                                                                                                                                   |
| `MCP_LIVE_TOOL_MAX_CONCURRENT` | `8`                                | Live-tool calls to ADSP running at once per process, across all live tools                                                                                                                                                                                                                     |
| `MCP_SHUTDOWN_DELAY_MS`        | `5000`                             | After a shutdown signal, how long to keep serving with `/ready` failing, so the router stops sending traffic first                                                                                                                                                                             |
| `MCP_SHUTDOWN_TIMEOUT_MS`      | `30000`                            | Hard deadline from the signal to exit, even if a request is still running. Must be longer than the delay                                                                                                                                                                                       |
| `TRUSTED_PROXY`                | `uniquelocal`                      | Express [`trust proxy`](https://expressjs.com/en/guide/behind-proxies.html) setting, so the client IP comes from the router's `X-Forwarded-For`                                                                                                                                                |
| `OTEL_EXPORTER_OTLP_ENDPOINT`  | unset                              | OTLP/HTTP collector base URL. When set, metrics are exported to `<endpoint>/v1/metrics`                                                                                                                                                                                                        |
| `OTEL_METRIC_EXPORT_INTERVAL`  | `60000`                            | Metric export interval, in milliseconds                                                                                                                                                                                                                                                        |

A missing sign-in setting, an invalid value for one of the `MCP_*` numbers or `ADSP_CORE_REALM`, `*` mixed with
origins in `CORS_ORIGIN`, or a sign-in URL that isn't `https` (plain `http` is allowed only for `localhost` and
`127.0.0.1`) stops the server at startup with an error naming the variable.

MCP requests are stateless: each `POST /mcp` gets its own MCP server, the response is JSON (the server never
streams), and the response carries no `Mcp-Session-Id`. `GET` and `DELETE` on `/mcp` return `405` with
`Allow: POST`, because there is no stream to open and no session to delete. `SESSION_TTL_MINUTES` has been removed
and is ignored: there are no sessions to expire.

The server's own sign-ins (see [Signing in for the server](#signing-in-for-the-server)) are the one thing it keeps
between requests, and `SIGNIN_STORE` decides where. So:

- **More than one replica needs `SIGNIN_STORE=redis`.** With `memory`, a second replica wouldn't have the sign-ins the
  first one holds: roughly two in three browser callbacks would reach a pod that never started that sign-in, and a
  stored token would be invisible to the other pods. Sticky sessions cannot fix either — MCP clients don't keep the
  routing cookie, and `/oauth/callback` arrives from the developer's browser, a different HTTP client again.
- **Redis must run with persistence off** — no RDB snapshots (`--save ''`) and no AOF (`--appendonly no`). The server
  holds callers' access and refresh tokens, and the Protected B position is that they are never written to disk, so a
  Redis that snapshots would leave them in a volume. Note that the `openshift/redis:7-el9` image ships with save
  points **on**, so `--save ''` has to be set explicitly. Bound it with `--maxmemory` and
  `--maxmemory-policy volatile-ttl` in place of the in-memory store's entry cap; evicted callers are simply asked to
  sign in again.
- **With `memory`, a restart signs everyone out of the server.** The next call that needs a sign-in asks for it again.
  With `redis`, sign-ins survive a restart or a rolling deploy. Callers' own sign-ins to `/mcp` aren't affected either
  way.
- **If Redis is unreachable the server still starts and still answers the knowledge tools.** Connecting is started,
  never awaited. Tools that need a sign-in report that the store is unavailable and ask the caller to retry; the
  outage is logged once and counted as `store_unavailable`. The server never falls back to per-pod memory, which
  would reintroduce the split the shared store removes.

#### Signing in

`/mcp` is an OAuth protected resource on the core realm. A developer's MCP client connects to `<MCP_PUBLIC_URL>/mcp`
and signs in to `core` with the public client `urn:ads:platform:adsp-mcp` (PKCE, no secret). See
[docs/keycloak-setup.md](docs/keycloak-setup.md) for the clients each environment needs.

- A request without a token gets `401` with
  `WWW-Authenticate: Bearer resource_metadata="<MCP_PUBLIC_URL>/.well-known/oauth-protected-resource/mcp"`.
  That document ([RFC 9728](https://www.rfc-editor.org/rfc/rfc9728)) names `<MCP_PUBLIC_URL>/mcp` as the resource
  and the core realm as the only authorization server, and the client finds Keycloak through
  `<issuer>/.well-known/openid-configuration`.
- A token is accepted only if it is signed by the core realm (RS256), its issuer is exactly
  `<ADSP_ACCESS_SERVICE_URL>/auth/realms/core`, its audience includes `<MCP_PUBLIC_URL>/mcp`, its `azp` is
  `urn:ads:platform:adsp-mcp`, and it hasn't expired (30 s clock tolerance). Anything else gets `401` with
  `error="invalid_token"`: tenant-realm tokens, tokens with the old audience `urn:ads:platform:adsp-sdk-mcp-server`,
  and core tokens from `adsp-cli`, `adsp-cli-ci`, service accounts or the server's own client.
- The server verifies tokens with the realm's public signing keys, refreshed after 10 minutes. A token with a key id
  the server hasn't seen triggers a refresh at most once every 30 s, so rotated keys are picked up and junk key ids
  can't drive traffic. If a refresh fails, the server keeps working with the last keys. If the keys have never been
  fetched and can't be within 5 s, requests get `503` with `Retry-After` for the next 60 s.
- The caller's token is never sent anywhere: the server only reads who the caller is (`sub`) from it. It is never
  logged or written to disk.

#### Signing in for the server

The caller's token is only good for this server, so a tool that calls ADSP uses the server's own sign-in for that
caller instead. `list_my_tenants` uses one to the core realm, through the client `urn:ads:platform:adsp-mcp-server`:

1. The first call answers with JSON-RPC error `-32042` (URL elicitation required) carrying one `url` elicitation,
   `<MCP_PUBLIC_URL>/oauth/start?state=<state>`. The error message has the same link, for clients that don't show
   elicitations.
2. The client opens the link. `GET /oauth/start` redirects to Keycloak with PKCE (S256); the user is usually already
   signed in to Keycloak, so it takes one click.
3. Keycloak redirects to `GET /oauth/callback`. The server exchanges the code, keeps the token only if it is signed
   by the core realm, its `azp` is `urn:ads:platform:adsp-mcp-server` and its `sub` is the caller's, and shows a page
   saying to return to the AI client.
4. The client calls the tool again, and the server calls tenant-service with its token, refreshing it when it's about
   to expire. When it can't, or tenant-service rejects it, the caller is asked to sign in again through their AI
   client.

The `state` in the link is random (256 bits), works once, expires after 10 minutes, and is tied to the caller who got
it, so a link completed by anyone else is refused. `/oauth/*` takes no bearer token and no CORS headers, because the
browser opens it directly; its pages are static, never cached and never sent as a referrer. Tokens, codes and states
are never logged or written to disk. With `SIGNIN_STORE=memory` at most 10,000 entries (pending and completed
sign-ins) are kept and the oldest is dropped past that; with `redis` the equivalent bound is Redis's own `maxmemory`
and eviction policy, and a pending sign-in is consumed with `GETDEL` so one `state` cannot be used by two replicas.

`list_my_tenants` lists the active tenants whose administrator email is the email on the server's token, and always
says the user can also create a new tenant. It uses the email only if the token's `email_verified` is `true`;
otherwise it answers with an error and never calls tenant-service, because an unverified email could match someone
else's tenants.

`list_service_roles` and `get_service_configuration_schema` take a `tenant` (a name or realm from `list_my_tenants`)
and use the server's own sign-in to that tenant's realm, through the tenant-realm client `urn:ads:platform:adsp-mcp`:

1. The server matches `tenant` against the caller's tenants by name or realm. Anything else is taken as a realm only
   if it looks like one, so a tenant admin who isn't the tenant's recorded administrator can still name it. The core
   realm is refused.
2. Without a token for (caller, realm), the call answers with `-32042` as above. `/oauth/start` sends the browser to
   the tenant realm with `kc_idp_hint=core`, so the realm's `core` identity provider usually completes it from the
   existing core session.
3. The tenant-realm user is a different record, so `sub` can't be compared. The callback keeps the token only if it
   is signed by that realm, its `azp` is `urn:ads:platform:adsp-mcp`, its `email` matches the verified email on the
   server's core token (ignoring case), and `resource_access["urn:ads:platform:tenant-service"].roles` includes
   `tenant-admin`. The same checks run on every refresh.
4. When the email doesn't match or the role is missing, nothing is stored, the client is still told the sign-in
   finished, and its retry answers once with an error naming the tenant ("You are not a tenant admin of …").

Tenant tokens carry the user's full role set in that realm (the client uses full scope), so the `tenant-admin` check
is what limits their use. They live in the same store as core tokens, keyed by caller and realm, so a token is never
used for another tenant or another caller.

Over HTTP, the server instructions, tool descriptions and errors never mention `adsp-cli login`; over stdio they're
unchanged.

#### Creating a tenant

`create_tenant` takes only a `name`; it never sends `realm` or `adminEmail`. A tenant is created only when the
signed-in user clicks **Create** on a page this server serves, signed in to ADSP in their browser, so an agent can ask
for a tenant but can't approve one:

1. **Checks, before any prompt.** The name is trimmed and must be letters and single spaces, 1 to 50 characters,
   without `Dev`, `UAT`, `Test` or `Prod` as a word. It must be free, by an anonymous
   `GET /api/tenant/v2/tenants?name=`; tenants still being set up aren't listed there, so a clash with one only shows
   when the tenant is created. If the server already holds a sign-in for the caller (from `list_my_tenants`, say),
   its token must carry the core-realm role `beta-tester` or `tenant-service-admin`, and the caller must have a
   tenant left under the creation limit (`GET /api/tenant/v2/creation-limit`), or the call is refused. If it
   doesn't, the call asks for no separate sign-in: the page's sign-in in step 3 gives the server its token.
2. **Confirmation link.** The call answers with JSON-RPC error `-32042` carrying one `url` elicitation,
   `<MCP_PUBLIC_URL>/tenants/confirm?state=<state>`; the error message has the same link. Calling again with the same
   name before it is used returns the same link.
3. **The page.** `GET /tenants/confirm` creates nothing. It sends the browser through the server's own sign-in
   (`/oauth/start`, PKCE, `urn:ads:platform:adsp-mcp-server`), and `/oauth/callback` hands back to the page only if
   the signed-in `sub` is the caller's. That sign-in keeps the server's token for the caller, as the one
   `list_my_tenants` asks for does. Without `beta-tester` or `tenant-service-admin` on it, or with no tenant left
   under the creation limit, the page says so and offers no **Create**. Otherwise it shows the name, the environment (`ADSP_ENVIRONMENT_NAME`) and that the user becomes the
   tenant's administrator and only the ADSP team can archive it, with **Create** and **Cancel**.
4. **Create.** Only a `POST /tenants/confirm` from the page, with its one-time form token, calls
   `POST /api/tenant/v2/tenants` with the server's token for the caller. The server remembers the tenant id for the
   caller and name for 24 hours and tells the caller's client, on its `GET /mcp` stream, that the link was answered.
   If tenant-service refuses with `429` because the limit was reached meanwhile, the page shows tenant-service's
   reason.
5. **Progress.** No call waits for provisioning. Calling `create_tenant` again with the same name reports
   `provisioning`, `active` with the realm, or `failed` when tenant-service answers `404` because the tenant was rolled
   back.

The `state` is random (256 bits), works once, expires 10 minutes after the link was issued, and is bound to the
caller, the name, the environment and the elicitation. Confirmations live in the sign-in store (`SIGNIN_STORE`), so
they work across replicas with `redis`. The page's form can only post back to this server
(`form-action 'self'`), and the page is never cached, framed or sent as a referrer.

The creation limit is tenant-service's (`TENANT_CREATION_LIMIT_PER_USER`, three tenants per user by default;
`tenant-service-admin` has none), counted from every tenant the user administers, archived included. This server
only reads it, so the limit is still enforced when tenant-service doesn't have the endpoint (a `404` skips the
check).

Connecting each supported client, with `<url>` standing for `<MCP_PUBLIC_URL>/mcp`:

- **Claude Code:** `claude mcp add --transport http --client-id urn:ads:platform:adsp-mcp --callback-port 33419 adsp-sdk <url>`,
  then `/mcp` in Claude Code to sign in. Without `--callback-port` it picks a random port that isn't registered.
- **VS Code (GitHub Copilot):** add the server as type `http` with `<url>`. When VS Code says the server doesn't
  support dynamic client registration, enter `urn:ads:platform:adsp-mcp` as the client id and leave the secret
  empty. VS Code receives the sign-in on port 33418, which must be free.
- **Cursor:** in `mcp.json`, `"adsp-sdk": { "url": "<url>", "auth": { "CLIENT_ID": "urn:ads:platform:adsp-mcp" } }`.
- **MCP Inspector:** transport Streamable HTTP, URL `<url>`, and client id `urn:ads:platform:adsp-mcp` in the
  authentication settings.

Known client issues reported upstream: some Claude Code versions store `--client-id` under the wrong key, VS Code
fails to sign in when port 33418 is busy, and Cursor's redirect has changed between versions. If sign-in fails with
a redirect error, the client's redirect is probably not one the `urn:ads:platform:adsp-mcp` client allows.

#### Health and shutdown

- `GET /health` is liveness: it answers `200` while the process is up, including during the shutdown delay, so a pod
  that is still finishing requests isn't restarted. Once the delay ends the port is closed.
- `GET /ready` is readiness. The server only listens once the docs index is built, so the check fails while the index
  loads. It answers `200` after that, and `503` from the moment shutdown starts.

On `SIGTERM` or `SIGINT`:

1. `/ready` starts failing, and responses carry `Connection: close` so clients reconnect elsewhere.
2. The server keeps serving for `MCP_SHUTDOWN_DELAY_MS`, while the router takes the pod out of rotation.
3. It stops accepting new connections, lets requests already running finish, flushes metrics, and exits `0`. A
   request already on an open connection is still answered, with `Connection: close`.
4. If a request is still running at `MCP_SHUTDOWN_TIMEOUT_MS`, it exits `1` anyway.

Set the pod's `terminationGracePeriodSeconds` above `MCP_SHUTDOWN_TIMEOUT_MS`, and keep `MCP_SHUTDOWN_DELAY_MS` longer
than it takes the router to stop sending traffic to a pod that fails readiness.

#### Overload guards

`POST /mcp` passes these checks in order; `/oauth/*` passes only the rate limit. `GET /health` skips all of them.
Every rejection is a JSON-RPC error body (`code: -32000`) and is counted in `mcp.requests.rejected`.

1. **Origin.** A request with an `Origin` header not in `CORS_ORIGIN` gets `403` (`Origin not allowed`), as the MCP
   specification requires. `Origin: null` is never allowed. A request without an `Origin` header, which is what
   non-browser clients such as agent-service and the MCP SDK send, passes. `Access-Control-Allow-Origin` is sent only
   for an allowed origin.
2. **Rate limit.** Over `MCP_RATE_LIMIT_PER_MINUTE` from one client IP, a request gets `429` with `Retry-After`
   (`Rate limit exceeded`). This runs before sign-in, so requests with bad tokens count too.
3. **Sign-in.** A missing or invalid token gets `401`, and unavailable signing keys `503` (see
   [Signing in](#signing-in)). Requests that fail here never take an in-flight slot.
4. **In-flight cap.** With `MCP_MAX_IN_FLIGHT` requests already running, a request waits up to
   `MCP_IN_FLIGHT_WAIT_MS` for a slot, so a short burst completes. A request still waiting after that, or arriving
   when as many requests are already waiting as `MCP_MAX_IN_FLIGHT`, gets `503` with `Retry-After: 1`
   (`Server busy`). Requests already running are never affected. A request is admitted before its body arrives, so
   the server allows 20 s for the headers and 30 s for the whole request. A client that sends more slowly is closed
   and its slot freed. These limits don't apply to how long a tool call takes.

The live tools also share `MCP_LIVE_TOOL_MAX_CONCURRENT` slots for their calls to ADSP. A live-tool call that can't
get one within `MCP_IN_FLIGHT_WAIT_MS` answers with the tool error `ADSP upstream is busy. Retry shortly.` instead of
waiting on a slow upstream. A live-tool call whose client cancels it or disconnects while it waits gives up its
place and never calls ADSP. This applies in stdio mode too.

Things to know when sizing and tuning these:

- **The limits are per process.** The hosted server runs as one replica (see [HTTP transport](#http-transport)), so
  they are also the limits for the whole deployment.
- **The rate limit is per client IP, not per signed-in user,** because it runs before the token is checked. Every
  agent-service pod is one client, and so is any group of users behind one NAT or proxy. Connecting and calling one
  tool is 3 `POST`s, so the default allows about 400 such client sessions a minute from one IP. Retune it once the
  deployment shows which client IPs reach the pod.
- **Clients don't retry.** Measured locally with `MCP_MAX_IN_FLIGHT=2` and both slots held:

  | Client                             | Over the cap for longer than `MCP_IN_FLIGHT_WAIT_MS`                                                                            | Over the cap briefly (`MCP_IN_FLIGHT_WAIT_MS=3000`, slots freed after 0.5 s) |
  | ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
  | `@modelcontextprotocol/sdk` 1.32.1 | `connect()` throws `StreamableHTTPError` (code 503) after the wait. One request, no retry, `Retry-After` ignored                | Connects and calls the tool after about 0.5 s                                |
  | `@mastra/mcp` 1.8.1                | Logs `MCP_CLIENT_GET_TOOLS_FAILED` and `listTools()` returns no tools from this server, without throwing. One request, no retry | Lists all tools and calls one after about 0.5 s                              |

  So a `503` becomes a failed tool call, or an agent turn with no ADSP tools at all. Size `MCP_MAX_IN_FLIGHT` and
  the replica count so it stays rare, and watch `mcp.requests.rejected`.

#### Metrics

In HTTP mode with `OTEL_EXPORTER_OTLP_ENDPOINT` set, the server exports these OpenTelemetry metrics (meter
`adsp-sdk-mcp-server`, resource `service.name=adsp-sdk-mcp-server`). With no endpoint, nothing is created and the
OpenTelemetry SDK isn't loaded. Stdio mode never exports metrics.

| Name                                         | Kind          | Unit        | Labels                                                                     | Meaning                                                                                                   |
| -------------------------------------------- | ------------- | ----------- | -------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| `mcp.requests.in_flight`                     | UpDownCounter | `{request}` | none                                                                       | `POST /mcp` requests admitted by the in-flight cap and not yet answered (waiting requests aren't counted) |
| `mcp.requests.rejected`                      | Counter       | `{request}` | `reason`                                                                   | Requests or tool calls refused by an overload guard or by sign-in                                         |
| `mcp.request.duration`                       | Histogram     | `s`         | `mcp.method.name`, and `http.response.status_code` or `error.type=aborted` | Time to answer a `POST /mcp` request that passed sign-in, or until the client disconnected                |
| `mcp.tool.duration`                          | Histogram     | `s`         | `mcp.tool.name`, `error.type` (absent on success)                          | Time to run a tool call                                                                                   |
| `mcp.live_tool.upstream.errors`              | Counter       | `{error}`   | `mcp.tool.name`, `error.type`                                              | Failed ADSP calls from the live tools                                                                     |
| `nodejs.eventloop.delay.p50`, `.p99`, `.max` | Gauge         | `s`         | none                                                                       | Event-loop delay since the previous export                                                                |
| `v8js.memory.heap.used`                      | Gauge         | `By`        | none                                                                       | V8 heap in use                                                                                            |
| `process.memory.usage`                       | Gauge         | `By`        | none                                                                       | Resident set size                                                                                         |
| `mcp.docs_index.build.duration`              | Histogram     | `s`         | none                                                                       | Time to build the docs index, once per process at startup                                                 |

Every label takes a value from a fixed set:

- `mcp.tool.name`: one of the fifteen tool names, or `unknown` for any name the server doesn't have.
- `mcp.method.name`: an MCP method such as `initialize`, `tools/list` or `tools/call`; `other` for any other method;
  `batch` for a JSON-RPC batch; `unparsed` when the body wasn't valid JSON-RPC or was too large.
- `error.type` on `mcp.request.duration`: `aborted` when the client disconnected before the response was written; the
  status code is then left out.
- `error.type` on `mcp.tool.duration`: `tool_error` (the tool answered with `isError`), `exception` (the tool threw),
  `unknown_tool`, `busy` (no live-tool slot was free in time), or `sign_in_required` (the tool asked the caller to
  sign in, with error `-32042`).
- `error.type` on `mcp.live_tool.upstream.errors`: `http_4xx`, `http_5xx`, `network`, `not_in_directory`,
  `not_authenticated` or `other`. `not_authenticated` covers both a missing `adsp-cli` login and a failed token
  request, which `adsp-cli` reports the same way.
- `reason` on `mcp.requests.rejected`: `in_flight_cap`, `rate_limit`, `origin`, `live_tool_cap`, `auth` (a `401`
  for an invalid token; a request with no token isn't counted, because every client's first request has none) or
  `auth_unavailable` (a `503` because the core realm's signing keys couldn't be fetched).

### Using the live tools

`list_service_roles` and `get_service_configuration_schema` need a real ADSP environment and a logged-in session (via `@abgov/adsp-cli`, a separate package this
one depends on). One-time setup — no MCP client config changes needed:

```bash
npx @abgov/adsp-cli login --tenant "My Tenant"
# or --realm <realm> if you already know it, or no args to pick interactively from the full tenant list
```

`login` persists the resolved realm, so the MCP server just works after that — no `env` block required in the MCP
client config. `ADSP_TENANT_REALM` remains available as an optional override (e.g. CI, or switching contexts).

The same role data is also available directly from a terminal, without an MCP client at all: `npx @abgov/adsp-cli
service-roles`.

If either live tool is called without a valid login, it returns a clear, actionable error (telling you to run
`npx @abgov/adsp-cli login`) rather than failing silently or hanging — it never opens a browser or blocks waiting for
one itself.

## Development

```bash
nx build adsp-sdk-mcp-server
nx test adsp-sdk-mcp-server
nx lint adsp-sdk-mcp-server
```

### Service matching evaluation

`src/eval/service-matching.json` holds needs described in product terms, such as "applicants attach supporting
documents to an application", each with the ADSP services that should answer it. The queries come from probes of the
hosted server and from the project-planner-service business patterns' `serviceMappings`. To see where
`search_adsp_docs` (over the repo's `docs/`) and `find_adsp_services` (over the bundled catalog) rank the expected
services, run:

```bash
npx nx run adsp-sdk-mcp-server:eval-service-matching
```

It prints a table per tool and the number of queries with every expected service in the top 1, 3 and 5. It reports and
does not fail. `src/eval/serviceMatching.spec.ts` does fail when `find_adsp_services` ranks every expected service in
the top 2 for fewer than 90% of the queries. Use it to compare a ranking change, or a new matching tool, against the baseline. `src/eval/` is not part
of the published package.

### Refresh workflow

The bundled content is refreshed from source on every release, not fetched live. After changing `docs/`, a service's
OpenAPI fragments or `swagger.config.js`, `scripts/api-services.json`, project-planner-service's specialists or patterns,
or the SDK's `registration.ts`, run:

```bash
npx nx run adsp-sdk-mcp-server:sync-content
```

and commit what it changes in the same PR. In Claude Code, `/adsp-mcp-sync` does this and checks the SDK reference.

- **Docs.** The build copies `docs/**/*.md` into the package. `src/docs/docs-lock.json` fingerprints those pages, and
  `src/docs/docsLock.spec.ts` fails CI when `docs/` changes without it. `sync-content` updates it. The lock is inside this package, so the
  change releases it: `.releaserc.json` releases a patch for `docs` commits as well as `feat` and `fix`.
- **Capability catalog.** `src/capabilities/capabilities.spec.ts` fails CI when the planner's specialists or patterns,
  `docs/services/services.md`, the observability guidance or the SDK's registration change without regenerating `assets/capabilities.json`.
  `sync-content` regenerates it. The generator also fails when the planner names a service the index doesn't list.
- **SDK reference.** Maintained by hand, and checked against the SDK source (below).
- **Provenance.** The `release` target runs `scripts/provenance.mjs` before publishing. It writes
  `provenance.json` into the package with the source commit, the last commit to `docs/`, the latest
  `adsp-service-sdk` release tag and whether the SDK source has changed since. `get_adsp_mcp_server_info` reports it,
  and reports no provenance when running from source or a local build.
- **Hosted builds from a branch** (the ARO deployment in `GovAlta-EMU/osp-mcp-servers` builds `main`, not a
  release) run `node libs/adsp-sdk-mcp-server/scripts/provenance.mjs --source-build` after `nx build`, with a
  `fetch-depth: 0` checkout. It records the same provenance and sets the built version to
  `<latest release>+<branch>.<short sha>`, e.g. `1.25.0+main.8b3ef02`, instead of the source `package.json`
  placeholder.

`src/sdk-reference/reference.ts` is maintained by hand. `reference.spec.ts` reads the root exports of
`libs/adsp-service-sdk/src/index.ts` with the TypeScript compiler and fails when the reference drifts: a missing or
stale name, or a different kind, module or deprecated flag, or a `seeAlso` with no entry. When you change what the SDK
exports, update `reference.ts` in the same PR.

`src/fixtures/tool-contract.golden.json` is maintained by hand. It pins only the docs tools' and the unknown tool's
output over the fixture docs in `src/fixtures/docs`; the other tools are checked for equal output across transports
instead, so SDK reference and quickstart edits don't touch it. If you change docs search or the docs tools' output on
purpose, update the matching entry.

### Bundled OpenAPI specs

`api-specs/` holds each service's OpenAPI spec as minified JSON, plus `index.json` (app, service URN, name,
operation count). `scripts/api-specs.mjs` generates them the way each service's webpack build does: `swagger-jsdoc`
over `apps/<app>/swagger.config.js`, `apps/<app>/src/**/*.ts` and `apps/<app>/src/**/*.swagger.yml`. pii-service
uses its static `swagger.yml`. The build copies them to `assets/api-specs`.

`src/api-specs/apiSpecs.spec.ts` fails CI when a service's spec changes without regenerating, or when an app with a
`swagger.config.js` is in neither `services` nor `excluded` in `scripts/api-services.json`. `sync-content`
regenerates them.

To try it locally against a real MCP client, point the client config's `command`/`args` at the built entry point
instead of `npx`:

```json
{
  "command": "node",
  "args": ["<repo>/dist/libs/adsp-sdk-mcp-server/src/main.js"]
}
```
