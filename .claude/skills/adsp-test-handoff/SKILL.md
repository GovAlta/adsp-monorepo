---
name: adsp-test-handoff
description: Hand an ADSP Jira ticket (CS-xxxx) to testers - test scenarios from its acceptance criteria, a Postman collection, unit test evidence and a UAT newman run log, posted on the ticket. Use on /adsp-test-handoff <KEY> [scenarios|postman|unit|uat], or when asked for test scenarios, a Postman collection, test evidence or UAT test results for a ticket.
---

# Test handoff

The **handoff** is what a tester needs to triage a ticket without asking the developer: what to test, a collection
they can rerun, and the evidence of what already passed. It is four **stages**, each a Jira comment with a fixed
heading:

| Stage | Comment heading | Ready when | How |
|---|---|---|---|
| `scenarios` | `### Test scenarios` | The ticket has acceptance criteria (step 1). | [references/scenarios.md](references/scenarios.md) |
| `postman` | `### UAT test aid: Postman collection` | At least one scenario is covered by `postman`. | [references/postman.md](references/postman.md) |
| `unit` | `### Unit test evidence` | A PR changes specs, and it merged or `gh pr checks <n>` all pass ("no checks reported" is not ready). | [references/unit-evidence.md](references/unit-evidence.md) |
| `uat` | `### UAT test results` | This skill made a collection, a PR it tests is on UAT, and the credentials it needs exist. | [references/uat.md](references/uat.md) |

First run on this machine, or a credential is missing: [references/setup.md](references/setup.md).

## Terms

- **Atlassian MCP**: the Atlassian MCP server (prefer the `mcp.atlassian.com/v2` one when two are connected). An
  operation missing from your tool list, such as `uploadAttachmentToJiraIssue`, is reached through the server's
  `discover` and `executeWrite` tools.
- **Upstream main**: `git fetch https://github.com/GovAlta/adsp-monorepo.git main`, then `FETCH_HEAD`. This avoids
  depending on how the checkout names its remotes.
- **The PR's code**: a checkout that contains the PR. For a merged PR, `git merge-base --is-ancestor <merge> HEAD`
  holds; for an open PR, its branch is checked out. When the current checkout lacks it, ask the user to switch.

## Steps

1. **Read the ticket.** Run `mkdir -p tmp/test-handoff/<KEY>` at the repo root: this is the work folder, and it is
   gitignored. With the Atlassian MCP, get:
   - you: `atlassianUserInfo`
   - the ticket: `getJiraIssue` with `view: "evidence"`, then a second call with `fields: ["attachment"]` for its
     attachments
   - its comments: `listJiraIssueComments` with `view: "evidence"`, so each author's accountId is shown

   List the PRs with `gh pr list --repo GovAlta/adsp-monorepo --state all --search "<KEY> in:title"` and keep those
   whose title contains `<KEY>` exactly. A ticket can have several: scenarios cover all of them, `unit` runs per PR
   that changes specs, and `uat` checks each merged PR.

   **Acceptance criteria** are the ticket's Acceptance Criteria items, numbered in order whether written as bullets
   or numbers. When that section is empty or points elsewhere, use the Requirements and any criteria given in
   comments, numbered the same way, and say so in the scenarios comment.

   Done when you know the ticket type (Bug, Story, Task), its numbered acceptance criteria or that it has none, its
   PRs, the handoff comments by you (matched by heading), and any `*.postman_collection.json` already attached.
2. **Run the stages.** Go through them in table order. Before each one, check its "Ready when" against the ticket
   and against what the earlier stages produced, then either run it by its reference file or record
   `skipped: <reason>`. With a stage argument, run only that stage, reading the earlier stages' output from the work
   folder or, when it is missing there, from their posted comments and attachments. Those are the source of truth:
   once posted, a scenario's number (`S<n>`) never changes. Each stage writes its comment draft and files into the
   work folder.
3. **Show every draft** in one message: each comment in full, each file to attach, and the action for each (new
   comment, edit of comment `<id>`, new attachment). Wait for the user's one confirmation for the whole run.
4. **Post.** When a stage's heading already has a comment by you, edit it (`addOrEditJiraIssueComment` with its
   `commentId`); otherwise add a new one. Attach each file with `uploadAttachmentToJiraIssue`: run phase 1's upload
   command, then call phase 2 with the `fileId`. Then ask the user to delete, in Jira, every other
   `*.postman_collection.json` on the ticket (an older run's file or a hand-made one), since the connector cannot
   delete attachments. Done when re-reading the ticket shows each posted comment once and one collection attached.
5. **Report** each stage as `posted`, `edited` or `skipped: <reason>`, with the comment links.

## Guardrails

- **Secrets stay local.** Tokens, passwords and client secrets live only in the user's Postman environment file and
  in memory. Every comment, attachment and collection uses variable names in their place, and every collection
  passes `scripts/collection.mjs check` before it is shown.
- **UAT is shared.** Requests that only read run freely. A collection with `[writes]` requests runs only after the
  user says yes, and writes only to the autotest tenant.
- **Drafts first.** Nothing reaches Jira before step 3's confirmation.
- **Testers own Xray.** The handoff is comments and attachments on the ticket; testers create their own `Test`
  issues from it. The ticket's description and its "Developer Verification" checkboxes stay as the developer left
  them.
