# Stage: scenarios

The scenario table is what a tester triages from: every acceptance criterion turned into concrete checks, each
saying where it is already covered and what is left for a person to test.

## Sources

Read all of them before writing a row:

- **The ticket**: its numbered acceptance criteria (SKILL.md step 1), the description, Out of Scope, and for a Bug
  the steps to reproduce.
- **The change**: for each PR, `gh pr diff <n> --repo GovAlta/adsp-monorepo`. With no PR yet, use
  `git diff FETCH_HEAD...HEAD` against upstream main.
- **The specs**: the new and changed `*.spec.ts` / `*.spec.tsx` files and any `*.docs.spec.ts` request cases, as the
  PR's code has them.
- **The contract**: the service's `*.swagger.yml` and `docs/services/<service>.md` for each route the change touches.
  Take exact paths, bodies, roles and status codes from there, and from the route's code where the two disagree.

## Rows

One row per scenario, numbered `S1`, `S2`, ... in AC order. Each row carries:

- **AC**: the acceptance criterion's number, or `-` for a row the isolation or regression rules add. Every AC has
  at least one row, and an AC that lists several inputs or cases gets one row per item.
- **Scenario**: one line of Given / When / Then. It names:
  - the caller: `anonymous`, `any signed-in caller`, or the tenant and role;
  - the request or UI action;
  - the expected result: the status code plus the body fact the scenario turns on (a field, an item count, or a
    property every item has), or what the screen shows.

  For behaviour the change corrects, end with `(was <old result>)` when the ticket or the PR states the old result.
  When the ticket has more than one PR, end with `[#<n>]` for the PR that delivers it.
- **Type**: one of
  - `happy`: the main path of an AC;
  - `error`: rejected input;
  - `permission`: a caller without the role;
  - `tenant isolation`: tenant boundaries, per the rule below;
  - `fix`: behaviour the change corrects;
  - `regression`: behaviour the change must leave as it was.
- **Covered by**: one or more of
  - `unit: <spec path> › <describe path> › <test title>`, with every enclosing `describe` and the title as written
    in the spec (for `it.each`, the template, such as `responds 400 for %s`);
  - `postman`: checkable with an HTTP request to a service on UAT;
  - `manual`: UI work, or something only a person can set up.

  A webapp-only change is all `manual` and `unit`.
- **Priority**: `P1` for an AC's main path, including each item an AC lists; `P2` for its other cases (secondary paths, boundaries, errors,
  permission, isolation); `P3` for `regression` rows.

**Tenant isolation.** For the tenant-scoped routes the change touches, add rows for:
- the caller's own tenant succeeding;
- another tenant's resource or `tenantId`;
- a core caller without a tenant.

Group routes that behave alike into one row. Take each expected status from the route's spec or code; often it is
404 for a read and 403 for a write. These rows need `postman` coverage when the change is about tenant scoping. When
the change touches no tenant-scoped route, say so in one line under the table.

**Not covered** lists what cannot be tested on UAT and why (for example, a 503 that needs the broker stopped), and
how a tester could check it, if at all. **Out of scope** repeats the ticket's list.

Done when:
- every AC has a row;
- every row has a Covered by;
- every `unit:` title appears literally in its spec (`grep -F`), inside the describes its path names.

## Comment

Write the draft to `tmp/test-handoff/<KEY>/scenarios.md`:

```
### Test scenarios

PRs: <#n URL for each, or "none yet"> · From the acceptance criteria and the PR diffs.
<Only when the AC were derived: "The Acceptance Criteria section is empty, so AC 1-3 are the Requirements and AC 4 is <who>'s comment of <date>.">

| # | AC | Scenario | Type | Covered by | Priority |
|---|---|---|---|---|---|
| S1 | 1 | Given a tenant user in autotest, when GET /value/v1/{ns}/values/{name}/metrics?criteria=not-json, then 400 with an errorMessage (was 500) | fix | unit: apps/value-service/src/values/router/value.docs.spec.ts › value router documented behaviour › GET /:namespace/values/:name/metrics › responds 400 for %s; postman | P1 |

<Only when no tenant-scoped route is touched: "No tenant-scoped route changes: the dates API is anonymous.">

Not covered:
- <what> - <why>; <how a tester could check it, or "no hosted check">

Out of scope (from the ticket): <the ticket's list, or "none">
```
