# Stage: uat

Runs the ticket's collection against UAT with newman and posts the result, so the tester starts from what already
passed there. The newman run log is the stage's test log.

## Deployed?

UAT deploys from `main` through Delivery CI, one `deployStaging (<project>)` job per service, after a manual gate.
For each merged PR, and each service the collection calls (`<project>` is the app name, such as `value-service`):

```
MERGE=$(gh pr view <n> --repo GovAlta/adsp-monorepo --json mergeCommit --jq .mergeCommit.oid)
gh run list --repo GovAlta/adsp-monorepo --workflow delivery-ci.yml --branch main --limit 20 --json databaseId,headSha,createdAt
gh run view <id> --repo GovAlta/adsp-monorepo --json jobs \
  --jq '.jobs[] | select(.name == "deployStaging (<project>)") | "\(.conclusion) \(.completedAt)"'
git fetch https://github.com/GovAlta/adsp-monorepo.git main
git merge-base --is-ancestor "$MERGE" <headSha> && echo on-uat
```

Walk the runs newest first. The first run whose `deployStaging (<project>)` job concluded `success` is what UAT
serves for that service. The PR is on UAT when its merge commit is an ancestor of that run's `headSha`. A run whose
job query prints nothing (still before or at the gate, or the service was not affected) does not count; keep
walking.

- **No PR on UAT yet:** skip the stage with `skipped: #<n> (<merge sha>) not on UAT yet; <project> is at <sha>`.
- **Some PRs on UAT:** run it. Checks for a scenario tagged with a PR that is not deployed are `pending deploy of #<n>`,
  not findings.

## Run

The credentials live in `~/.adsp/postman/uat.postman_environment.json`. When the collection needs credentials
(`empty-vars` lists any) and the file is missing, skip the stage with
`skipped: no UAT Postman environment (see setup.md); #<n> is on UAT via run <id>`. A collection that needs none runs
without `-e`.

When the collection has `[writes]` requests, list them and wait for the user's yes before running: they change data
on a shared environment.

```
npx --yes newman@6 run tmp/test-handoff/<KEY>/<collection file> \
  -e ~/.adsp/postman/uat.postman_environment.json \
  --reporters cli,json --reporter-json-export tmp/test-handoff/<KEY>/newman-report.json
node .claude/skills/adsp-test-handoff/scripts/collection.mjs summary tmp/test-handoff/<KEY>/newman-report.json \
  --out tmp/test-handoff/<KEY>/<KEY>-uat-run.md
```

`newman-report.json` holds the environment's passwords and every request's token, so it stays in the work folder.
The attachment is `<KEY>-uat-run.md`. `summary` writes it only when it holds no token and no secret value. When it
refuses, find what put the secret into a request name or test name, fix the collection, and run again.

A failed check is a finding. Show the user each failure (expected, got, the response's `errorMessage`) and record
their conclusion:
- a defect in the change;
- a wrong expectation in the collection (fix it and rerun);
- UAT data or configuration;
- pending the deploy of a PR.

Done when:
- newman ran every request;
- `summary` wrote the log;
- every failure has the user's conclusion.

## Comment

Write the draft to `tmp/test-handoff/<KEY>/uat-comment.md`:

```
### UAT test results

On UAT: #<n> (<merge sha>) via deployStaging (<project>), <completedAt>, run <run URL>
Log: <KEY>-uat-run.md (attached) · Collection: <KEY>-<slug>.postman_collection.json
Callers: <anonymous | tenant user in autotest with <roles> | core client postman-client with <roles>>

<the summary table from <KEY>-uat-run.md>

Failures: <none, or S<n>: expected <x>, got <y> - <the user's conclusion>>
Not covered: <the scenario table's Not covered list>
```

Attach `<KEY>-uat-run.md`.
