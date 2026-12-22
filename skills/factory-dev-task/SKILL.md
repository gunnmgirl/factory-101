---
name: factory-dev-task
description: Use when an engineer hands over a single task to implement, by its id in tasks.json ("do T3", "implement T3", "dev task T3") or as a pasted task with a title, description and acceptance criteria. Creates a branch, writes the failing unit tests before the code, writes the code until they pass, runs the tests, lint and type check locally, has an independent sub-agent verify the acceptance criteria and opens a pull request that shows the results.
---

# Factory dev task

Take one task and turn it into a pull request that a reviewer can merge. The task is the unit of work produced by `factory-plan`: a title, a description, acceptance criteria, dependencies and a status. The pull request is the output, so everything a reviewer needs to trust the change has to be in it.

Work through the task without checking in at each step. Stop and tell the engineer only when something blocks the task, as described under each step.

## The task

The engineer gives you a task in one of two ways:

- **By id**, such as `T3`. Read `tasks.json` in the repository root and find the task with that `id`. If the file or the id does not exist, say so and stop.
- **Directly**, as text or JSON in the conversation. It needs at least a title, a description and acceptance criteria. If the acceptance criteria are missing, ask for them, because they are what you write the tests from in step 2 and what the change is verified against in step 4.

### Status

Each task in `tasks.json` has a `status`, and this skill keeps it current:

| Status | Meaning | Set |
|---|---|---|
| `todo` | Nobody has started it. | By `factory-plan`, when the task is created. A task with no status counts as `todo`. |
| `in_progress` | Someone is working on it. | By you, when you start (step 1). |
| `in_review` | A pull request is open. The task also gets a `pr` field holding the pull request URL. | By you, when you open the pull request (step 5). |
| `done` | The pull request has merged, so the work is on the default branch. | By you, when you find that a task's pull request has merged (see below). |

Change only the `status` and `pr` fields, and only for the task concerned. `tasks.json` is local working state, so update it in place and never stage or commit it. A task given directly in the conversation has no entry in the file, so skip the status updates for it.

### Optional fields

`factory-plan` may write three more fields on a task. Each is optional, and a task without any of them is handled exactly as before.

| Field | Type | Meaning |
|---|---|---|
| `design` | string | Path of the plan's design file, relative to the repository root, such as `designs/login-rate-limiting.md`. It holds the approach, the rejected options, the risks and the breaking changes, which is rationale the task alone does not carry. |
| `tests` | object | `{ "adds": [...], "retires": [...] }`. `adds` describes in words the tests the task is expected to add. `retires` describes the existing tests the task removes. Either list may be missing or empty. |
| `human` | boolean | `true` when only a person can do the task, such as creating a secret or fixing production data. |

Design files live under `designs/` in the repository root. Like `tasks.json` they are local working state: read them, but never edit, stage or commit them.

### Before you start

Check the task's own status. If it is `in_progress`, `in_review` or `done`, tell the engineer and ask whether to go ahead, because someone else may be working on it or have finished it. The exception is when the factory loop started you: it sets the task to `in_progress` itself before it starts you and says so in its prompt, so go ahead.

The factory loop reads the `pr` field after you finish to find the pull request it waits on. If you stop without opening one, it stops too.

Next, check the task's `human` field. If it is `true`, do not do the task: stop and tell the engineer that the task is for a person, who sets its status to `done` in `tasks.json` once it is finished. Do not create a branch, change the task's status or open a pull request. This holds even when the factory loop started you.

Then check the task's `dependencies`. Each one is the `id` of a task whose work must be on the default branch first:

- A dependency that is `done` is satisfied.
- For a dependency that is `in_review`, look up its pull request with `gh pr view <url> --json state`. If it has merged, set that task to `done` and carry on. If it is still open or was closed without merging, the dependency is not satisfied.
- A dependency that is `todo` or `in_progress` is not satisfied.

If any dependency is not satisfied, stop and tell the engineer which one and what state it is in. Building on work that is not on the default branch produces a pull request that cannot merge.

Read the repository's own instructions (`CLAUDE.md`, `AGENTS.md`, `CONTRIBUTING.md`, the README) before changing anything. Where they say how to name branches, run tests or write pull requests, they take priority over this skill.

If the task has a `design` field, read the file it names before writing any test or code. If the field is set and the file does not exist, stop and tell the engineer which path is missing. Do not go ahead from the task alone, because the design holds decisions the task does not repeat.

## 1. Create a branch

Start from a clean, current copy of the default branch.

- If the working tree has uncommitted changes other than `tasks.json` and files under `designs/`, stop and tell the engineer. Do not stash or discard them, because they are not yours.
- Fetch, then create the branch from the tip of the remote default branch.
- Name the branch after the task: the id in lower case, then the title as a short slug, such as `t3-add-login-rate-limiting`. For a task without an id, use the slug alone.
- Set the task's status to `in_progress`.

## 2. Write the failing tests

Work test-first. The acceptance criteria are the definition of done, and the unit tests are the evidence for it, so the tests are written and seen to fail before any production code exists.

- Read the code around the change first, so that the tests call the code the way the repository does.
- Before writing any production code, write unit tests so that each acceptance criterion is covered by at least one test that would fail if the criterion did not hold. Put them where the repository's existing tests live and write them in the same style.
- When the task has `tests.adds`, write each test it names as well. These come on top of covering every acceptance criterion and do not replace it.
- If the repository has no test setup, add the standard test runner for its language with the least configuration that works, and say so in the pull request body.
- Delete the existing tests that the task's `tests.retires` names, in this step. Delete an existing test only when `tests.retires` names it: a task without `tests.retires` retires none. If a test that `retires` does not name seems to need deleting, stop and tell the engineer.
- Run the new tests and confirm that each one fails because the behaviour is missing. Calling something that does not exist yet counts. A typo or a broken import in the test itself does not: fix the test and run it again. Keep the command and the summary lines of the failing output for the pull request body.
- If a new test passes before any code is written, find out why. Either the criterion already holds, in which case keep the test and say so in the pull request body, or the test does not check the criterion, in which case fix the test.
- Fix the tests now, while you prove that they fail. This step is the last point at which a test may change: once the tests are committed they are frozen, as step 3 describes.
- Commit only the test files, staged by name, together with a test runner you had to add. Say in the commit message that the tests fail until the next commit. Note the hash of this commit for the pull request body.

A criterion that no unit test can check, such as a change to a markdown file or one about visual appearance, gets no failing test. It is verified another way in step 4. When no criterion of the task can be unit tested, there is no test commit: go on to step 3 and say so in the pull request body.

## 3. Write the code

Implement what the task's description says, until the tests from step 2 pass and every acceptance criterion holds.

- When the task has a `design`, build the approach it describes. Do not pick an option it lists as rejected, and keep its risks and breaking changes in mind while you work.
- Follow the conventions already in the code around the change: structure, naming, error handling, the libraries in use.
- Stay inside the task. Other tasks in `tasks.json` cover the rest of the feature, and a pull request that does part of another task's work makes both harder to review. If you notice something worth fixing that the task does not cover, mention it in the pull request body and leave it alone.
- If the description or the design conflicts with what the code allows, or an acceptance criterion cannot be met as written, stop and tell the engineer what you found. Do not quietly build something different from the task.
- When a test fails, fix the code. Do not skip, delete or weaken a test to get a passing run, and do not special-case the code for the test's inputs.
- The tests are frozen once they are committed. After the test commit of step 2, never change a test file that is in that commit: do not edit it, do not delete it, do not add a skip or only marker, and do not change the test runner's configuration so that it excludes a test. The tests were written first, so the only way to a passing run is to make the code pass them.
- When you believe a test from the test commit is wrong, still do not change it. Treat the failing test as a check you could not fix, as described under "When a check still fails" in step 4: open the pull request as a draft and say in its "Failing checks" section which test you believe is wrong and why. The engineer decides what happens to the test.
- You may add further tests in later commits, in new test files, because every file of the test commit stays as it is.
- Once the new tests pass, you may clean up the code briefly, as long as the tests still pass afterwards.
- Commit the code as a second commit, after the test commit, with the files staged by name.

The test commit comes before the code commit on the branch and is never amended, squashed or reordered. Both commits stay local until step 5, where they are pushed together.

## 4. Verify

Run three checks on the finished change. The pull request shows the result of each one, so a reviewer can see what ran on your machine and how it ended.

| Check | What it runs |
|---|---|
| Unit tests | The whole unit test suite, not only the new tests, so that you find anything the change broke. |
| Lint | The linter and the formatter. When the repository has both, run both. |
| Type check | The type checker. |

- Find each check's command in the repository itself: its instructions (`CLAUDE.md`, `AGENTS.md`, `CONTRIBUTING.md`, the README), the scripts in `package.json` or the equivalent for the language, and the CI configuration. Do not invent a command. One that the repository does not name may not be the one its reviewers and CI rely on.
- Each check ends with one of three results:
  - `passed`: the command ran and reported no failure.
  - `failed`: the command ran and reported a failure.
  - `not configured`: the repository has no such check. Record it and move on. Do not set up a linter or a type check that the repository does not have, because that grows the pull request beyond its task. Unit tests are the exception: a repository with no test setup gets a test runner in step 2.
- Keep the exact command and the summary lines of its output for each check that ran. They go into the pull request body.
- Do not decide yourself whether the acceptance criteria are met. Once all three checks have passed, a fresh sub-agent gathers that evidence, as described under "Verify the acceptance criteria independently" below.
- When a check fails, fix it before you do anything else. The rules of step 3 apply: fix the code, not the test. Commit the fix as a new commit and leave the test commit as it is. Then run all three checks again, because a fix for one can break another.
- Before you open the pull request, run `git diff <test commit> HEAD -- <test files>`, with the hash of the test commit and the test files that are in it. Confirm that it shows no change. If it shows one, restore those files to their state in the test commit in a new commit and run the three checks again. A task with no test commit skips this.

### Verify the acceptance criteria independently

You built the change, so your view of whether it meets the acceptance criteria is biased by everything you did on the way. Once all three checks have passed, a fresh sub-agent, the verifier, gathers the evidence for the criteria. You still run the three checks yourself. Only the verdict on the criteria moves to the verifier.

Commit your work first, so that the branch holds everything the verifier is to look at. Then start the verifier with the Agent tool, as a new agent that starts with a fresh context and does not inherit this conversation.

The brief you give it contains only:

- The task: its title, description and acceptance criteria, and its `tests` field when it has one.
- The path of the design file, when the task has a `design`.
- The branch name.
- The hash of the test commit, when there is one.
- The verifier's rules and the verdict format, both given below.

The brief must not contain your reasoning, a summary of what you changed, the results of your checks or which criteria you believe are met. Do not tell the verifier where to look or what it will find. Anything of yours in the brief anchors the verifier on your view, which is what the fresh context is there to avoid.

The verifier is read-only:

- It reads the diff of the branch against the default branch and the files themselves, and it runs the tests itself. It does not rely on a result someone else reports.
- It changes no file, makes no commit and opens no pull request.

For each acceptance criterion, in the task's order, it returns one verdict with its evidence:

| Verdict | Meaning |
|---|---|
| `met` | The evidence shows that the criterion holds. |
| `not met` | The evidence shows that the criterion does not hold. |
| `could not verify` | The verifier found no evidence either way, and says what stopped it. |

The evidence is the name of the test and its result in the verifier's own run, or the file and line the verifier read. A criterion that a unit test cannot check, such as a change to a markdown file, is verified by reading the finished file.

Then act on the verdicts:

- When every criterion is `met`, go on to step 5.
- When any criterion is `not met` or `could not verify`, fix the code in a new commit, with the files staged by name. The freeze of step 3 still applies: do not change a file of the test commit. Run the three checks again, then start a new sub-agent with the same brief. Do not continue the earlier one and do not tell the new one what the earlier one found, because a verifier that knows the first verdicts re-checks only what was flagged. The new verifier gives a verdict on every criterion again.
- Do this for at most two fix rounds, which makes at most three verifier runs. When a verdict leaves you nothing to fix in the code, do not make a change for its own sake: skip the remaining rounds.
- When a criterion is still `not met` or `could not verify` after that, open the pull request as a draft, as described under "When a check still fails". `could not verify` counts like `not met` here, so that the engineer looks at it.

Copy the verdicts and the evidence of the last verifier run into the pull request body unchanged. Do not change a verdict, reword the evidence or leave a criterion out. When you disagree with a verdict, say so under Notes. The verdict stays as the verifier gave it.

When the session cannot start a sub-agent, verify the criteria yourself: give each one a verdict and its evidence in the same format, from a passing test of step 2 or from reading the finished file. Say in the pull request body that the verification was not independent, on the "Verified by" line of the template in step 5.

The verifier starts only after all three checks have passed. When a check still fails and the pull request becomes a draft for that reason, do not start it: the "Verified by" line says that the criteria were not verified because a check failed, and every criterion stays unchecked.

### When a check still fails

A check that still fails after you have tried to fix it does not stop the task. A failure that shows only in a terminal is lost, so it goes into a pull request that cannot be merged by accident:

- Commit what you have, with the files staged by name, and push.
- Open the pull request as a draft with `gh pr create --draft`.
- Start the body with a "Failing checks" section, as in the template in step 5. For each failing check it gives the name, the summary lines of the failing output, what you tried and what you think the cause is.
- Set the task to `in_review` with its `pr`, as for any other pull request. The factory loop waits on every open pull request, and a draft counts as open.
- Say in your final message that the pull request is a draft and which check failed.

The draft is for a failure you could not fix, not a way to skip fixing one.

A test from the test commit that you believe is wrong is handled the same way. Leave the test unchanged and failing, and name it in the "Failing checks" section with the reason you believe it is wrong.

So is an acceptance criterion that the verifier still gives `not met` or `could not verify` after two fix rounds. Its box stays unchecked in the "Acceptance criteria" section, and the "Failing checks" section names the criterion, quotes the verifier's verdict and evidence unchanged, and says what you tried and what you think the cause is. Say in your final message that the pull request is a draft and which criterion is not met.

## 5. Create a pull request

Push the branch, with the test commit and the code commit together, and open a pull request against the default branch with `gh pr create`. When a check from step 4 still fails, or the verifier still finds a criterion not met after two fix rounds, use `gh pr create --draft`.

- In every commit, stage the files you changed by name, so that `tasks.json` stays out of the commit. Never stage or commit a file under `designs/` either. Write commit messages that say what changed and why, in the style of the repository's history.
- Use the task's title as the pull request title, with the task id in front when there is one: `T3: Add rate limiting to the login endpoint`.
- Write the body for a reviewer who has not seen the task or this conversation:

```markdown
## Failing checks

<Leave this section out when every check passed or is not configured and every acceptance criterion is met. Otherwise, for each failing check: its name, the summary lines of the failing output, what you tried and what you think the cause is. When a test from the test commit fails because you believe the test is wrong, name the test and say why. For each criterion that is still not met or could not be verified: the criterion, the verifier's verdict and evidence unchanged, what you tried and what you think the cause is.>

## Task

T3: Add rate limiting to the login endpoint

<One or two sentences on what the task asked for and why.>

## Changes

<What you changed and where, and any decision a reviewer would otherwise have to ask about.>

## Acceptance criteria

Verified by: an independent sub-agent

- [x] A sixth login attempt for the same account within one minute returns 429
      met: `login.test.ts`: "rejects the sixth attempt within a minute", passed in the verifier's run
- [x] The README says how to change the limit
      met: `README.md` line 42 names the `LOGIN_RATE_LIMIT` setting

## Tests

Added:
- `login.test.ts`: "rejects the sixth attempt within a minute"
- `login.test.ts`: "allows attempts again after the window"

Retired:
- `login.test.ts`: "allows unlimited attempts", named in the task's `tests.retires`

## Red run

Test commit: `<hash>`

<The command you ran on the new tests before writing the code, and the summary lines of its failing output. When the task has no test commit, say so here and why.>

The test files are unchanged since the test commit. To check: `git diff <test commit> HEAD -- <test files>` shows no change.

## Local checks

| Check | Command | Result |
|---|---|---|
| Unit tests | `npm test` | passed: 58 tests, 0 failed |
| Lint | `npm run lint` | passed: no problems found |
| Type check | — | not configured |

## Notes

<Anything outside the task that you noticed and left alone, a test setup you added, or a new test that passed before the code because its criterion already held. Leave this section out when there is nothing to say.>
```

Every acceptance criterion from the task appears in the list, each with the verifier's verdict and evidence, copied unchanged. A criterion that is `met` has a checked box. One that is `not met` or `could not verify` has an unchecked box.

The "Verified by" line says who gave the verdicts. It is one of:

- `an independent sub-agent`, when the verifier of step 4 gave them.
- `the builder. The verification was not independent, because this session could not start a sub-agent.`, when you gave them yourself.
- `nobody. The acceptance criteria were not verified, because a local check failed.`, when the pull request is a draft for a failing check.

Under Tests, list every test you added, including each one from the task's `tests.adds`, and every test you retired. Write "None" under a heading that has nothing to list.

The "Local checks" table always has the three rows Unit tests, Lint and Type check, so that a reviewer sees that a missing check was looked for and not skipped. A check that ran shows its exact command and `passed` or `failed` with the summary of its output. A check the repository does not have shows `not configured` and no command.

Once the pull request is open, as a draft or not, set the task's status to `in_review` and its `pr` field to the pull request URL. Do not set it to `done`: that happens only after the pull request merges. Do not merge the pull request yourself.

If you stop before opening a pull request, leave the status at `in_progress` and tell the engineer, so that they can decide whether to continue the task or reset it.

Finish by giving the engineer the pull request URL, one line on the result of the three checks and one line on the verification of the acceptance criteria: who verified them and how many are met. When the pull request is a draft, say so and name the check that failed or the criterion that is not met.
