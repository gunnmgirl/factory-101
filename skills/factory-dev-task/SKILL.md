---
name: factory-dev-task
description: Use when an engineer hands over a single task to implement, by its id in tasks.json ("do T3", "implement T3", "dev task T3") or as a pasted task with a title, description and acceptance criteria. Creates a branch, writes the code, verifies it with unit tests and opens a pull request.
---

# Factory dev task

Take one task and turn it into a pull request that a reviewer can merge. The task is the unit of work produced by `factory-plan`: a title, a description, acceptance criteria, dependencies and a status. The pull request is the output, so everything a reviewer needs to trust the change has to be in it.

Work through the task without checking in at each step. Stop and tell the engineer only when something blocks the task, as described under each step.

## The task

The engineer gives you a task in one of two ways:

- **By id**, such as `T3`. Read `tasks.json` in the repository root and find the task with that `id`. If the file or the id does not exist, say so and stop.
- **Directly**, as text or JSON in the conversation. It needs at least a title, a description and acceptance criteria. If the acceptance criteria are missing, ask for them, because they are what you verify against in step 3.

### Status

Each task in `tasks.json` has a `status`, and this skill keeps it current:

| Status | Meaning | Set |
|---|---|---|
| `todo` | Nobody has started it. | By `factory-plan`, when the task is created. A task with no status counts as `todo`. |
| `in_progress` | Someone is working on it. | By you, when you start (step 1). |
| `in_review` | A pull request is open. The task also gets a `pr` field holding the pull request URL. | By you, when you open the pull request (step 4). |
| `done` | The pull request has merged, so the work is on the default branch. | By you, when you find that a task's pull request has merged (see below). |

Change only the `status` and `pr` fields, and only for the task concerned. `tasks.json` is local working state, so update it in place and never stage or commit it. A task given directly in the conversation has no entry in the file, so skip the status updates for it.

### Before you start

Check the task's own status. If it is `in_progress`, `in_review` or `done`, tell the engineer and ask whether to go ahead, because someone else may be working on it or have finished it. The exception is when the factory loop started you: it sets the task to `in_progress` itself before it starts you and says so in its prompt, so go ahead.

The factory loop reads the `pr` field after you finish to find the pull request it waits on. If you stop without opening one, it stops too.

Then check the task's `dependencies`. Each one is the `id` of a task whose work must be on the default branch first:

- A dependency that is `done` is satisfied.
- For a dependency that is `in_review`, look up its pull request with `gh pr view <url> --json state`. If it has merged, set that task to `done` and carry on. If it is still open or was closed without merging, the dependency is not satisfied.
- A dependency that is `todo` or `in_progress` is not satisfied.

If any dependency is not satisfied, stop and tell the engineer which one and what state it is in. Building on work that is not on the default branch produces a pull request that cannot merge.

Read the repository's own instructions (`CLAUDE.md`, `AGENTS.md`, `CONTRIBUTING.md`, the README) before changing anything. Where they say how to name branches, run tests or write pull requests, they take priority over this skill.

## 1. Create a branch

Start from a clean, current copy of the default branch.

- If the working tree has uncommitted changes other than `tasks.json`, stop and tell the engineer. Do not stash or discard them, because they are not yours.
- Fetch, then create the branch from the tip of the remote default branch.
- Name the branch after the task: the id in lower case, then the title as a short slug, such as `t3-add-login-rate-limiting`. For a task without an id, use the slug alone.
- Set the task's status to `in_progress`.

## 2. Write the code

Implement what the task's description says, to the point where every acceptance criterion holds.

- Read the code around the change first, and follow the conventions already there: structure, naming, error handling, the libraries in use.
- Stay inside the task. Other tasks in `tasks.json` cover the rest of the feature, and a pull request that does part of another task's work makes both harder to review. If you notice something worth fixing that the task does not cover, mention it in the pull request body and leave it alone.
- If the description conflicts with what the code allows, or an acceptance criterion cannot be met as written, stop and tell the engineer what you found. Do not quietly build something different from the task.

## 3. Verify with unit tests

The acceptance criteria are the definition of done, and the unit tests are the evidence for it.

- Write unit tests so that each acceptance criterion is covered by at least one test that would fail if the criterion did not hold. Put them where the repository's existing tests live and write them in the same style.
- If the repository has no test setup, add the standard test runner for its language with the least configuration that works, and say so in the pull request body.
- Run the whole unit test suite with the repository's own command, not only the new tests, so that you find anything the change broke.
- When a test fails, fix the code. Change a test only when the test itself is wrong, and say why in the pull request body. Do not skip, delete or weaken a test to get a passing run, and do not special-case the code for the test's inputs.
- Run the linter and formatter as well if the repository has them.

A criterion that a unit test cannot check, such as one about visual appearance, is verified another way. Record how in the pull request body.

Do not open the pull request while tests are failing. If you cannot get them to pass, stop and report what fails, what you tried and what you think the cause is.

## 4. Create a pull request

Commit the change, push the branch and open a pull request against the default branch with `gh pr create`.

- Stage the files you changed by name, so that `tasks.json` stays out of the commit. Write commit messages that say what changed and why, in the style of the repository's history.
- Use the task's title as the pull request title, with the task id in front when there is one: `T3: Add rate limiting to the login endpoint`.
- Write the body for a reviewer who has not seen the task or this conversation:

```markdown
## Task

T3: Add rate limiting to the login endpoint

<One or two sentences on what the task asked for and why.>

## Changes

<What you changed and where, and any decision a reviewer would otherwise have to ask about.>

## Acceptance criteria

- [x] A sixth login attempt for the same account within one minute returns 429
      (`login.test.ts`: "rejects the sixth attempt within a minute")
- [x] The attempt count resets one minute after the first attempt
      (`login.test.ts`: "allows attempts again after the window")

## Test run

<The command you ran and the summary lines of its output.>

## Notes

<Anything outside the task that you noticed and left alone, a test setup you added, or a test you changed and why. Leave this section out when there is nothing to say.>
```

Every acceptance criterion from the task appears in the list, each with the test or other check that verifies it.

Once the pull request is open, set the task's status to `in_review` and its `pr` field to the pull request URL. Do not set it to `done`: that happens only after the pull request merges. Do not merge the pull request yourself.

If you stop before opening a pull request, leave the status at `in_progress` and tell the engineer, so that they can decide whether to continue the task or reset it.

Finish by giving the engineer the pull request URL and one line on the test result.
