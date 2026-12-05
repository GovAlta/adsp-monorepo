# Stage: unit

Shows the tester which unit tests prove the change and that they pass, so manual effort goes where tests do not reach.
Run it once per PR that changes specs, in a checkout with the PR's code (SKILL.md, Terms).

## Gather

1. **Specs.** List the new and changed specs with
   `gh pr diff <n> --repo GovAlta/adsp-monorepo --name-only | grep -E '\.spec\.tsx?$'`.
2. **Tests.** Save `gh pr diff <n> --repo GovAlta/adsp-monorepo` once, then read each spec's hunks in it. It has no
   path filter. List each test the PR adds, and each test whose body changes, with:
   - its describe path and title (an `it.each` gives one row per case);
   - the one thing it checks;
   - the scenario `S<n>` it covers, or `-`.

   Tests that only see a changed shared fixture share one row: `existing tests in <spec> (fixture changed)`.
3. **Run.** For each project those specs belong to, run
   `npx nx test <project> --skip-nx-cache --codeCoverage --verbose`. `--verbose` prints each test's name. Coverage
   goes to `coverage/apps/<project>`, which is gitignored; leave it there. Keep the pass count and the "All files"
   row. The coverage threshold can fail the run even when every test passes, so read the table, not only the exit
   code.
4. **Built libs.** When the PR changes a workspace lib and `ls -la node_modules/@abgov` shows that lib as a symlink
   into `dist/`, specs that import it test the built copy. Run `npx nx build <lib>` before step 3.
5. **CI.** Link the `build` check from `gh pr checks <n>`. Its Pull Request Check workflow runs
   `nx affected --target=test`, so it is the CI evidence, including for a spec that fails only on your platform.

## Before the fix: Bugs only

For a Bug, show that each new or changed test fails on the code before the fix: a test that passes there does not
catch the bug. Run it in a throwaway worktree outside the repo, so your working tree and Nx's project graph are
untouched:

```
BASE=$(git merge-base HEAD FETCH_HEAD)          # open PR, after fetching upstream main
BASE=$(git rev-parse <merge-commit>^1)          # merged PR: main just before the merge
W=$(mktemp -d)
git worktree add --detach "$W" "$BASE"
ln -s "$PWD/node_modules" "$W/node_modules"
git show <pr-head-or-merge>:<spec> > "$W/<spec>"   # the PR's version of each changed spec
(cd "$W" && NX_DAEMON=false npx nx test <project> --codeCoverage=false --testFile=<path fragment unique to the spec>)
git worktree remove --force "$W"
```

`--testFile` matches as a pattern, so pass enough of the path to pick one spec, such as `src/timescale/value.spec.ts`.

The symlinked `node_modules` resolves a lib that is linked into `dist/` (step 4) to the main checkout's build, which
already has the fix. For each such lib the PR changes, add this to the worktree's `nx test` command so the lib
comes from the worktree's source:

```
--moduleNameMapper='{"^@abgov/<lib>$":"'"$W"'/libs/<lib>/src/index.ts"}'
```

Record each test as one of:
- `fail (<what it got>)`
- `fail (does not compile: needs the new code)`
- `pass (guards existing behaviour)`, for a test meant to keep behaviour unchanged
- `pass (does not catch the bug)`, which flags a weak test

For a Story or Task, the column says `new`.

Done when:
- every test the PR adds or changes has a row;
- each project's coverage row is recorded;
- the CI run is linked.

## Comment

Write the draft to `tmp/test-handoff/<KEY>/unit-comment.md`:

```
### Unit test evidence

PR: <PR URL> · CI: <build check run URL>

| Spec | Test | What it checks | Scenario | Before the fix | After |
|---|---|---|---|---|---|
| apps/x/src/foo.spec.ts | foo router › GET /foo/:id › returns 404 for another tenant | cross-tenant lookup is scoped | S4 | fail (200) | pass |

nx test <project>: <N> passed · coverage statements <a>% / branches <b>% / functions <c>% / lines <d>%
```

Add one `nx test` line per project.
