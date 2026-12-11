---
name: factory-plan
description: Use when an engineer wants to plan a feature before building it, says "plan this", "let's plan", "break this down into tasks", or describes something they want to build without a task breakdown yet. Reads the code, writes a design for the engineer to approve, and appends the resulting tasks to tasks.json.
---

# Factory plan

Turn an engineer's brief into tasks that the rest of the factory can pick up one at a time. The input is the brief: what the engineer wants to build, in whatever detail they give it. The output is a list of tasks appended to `tasks.json` in the root of the repository the engineer is working in, and a design file that those tasks point to.

Planning has four stages: look, design, approve, slice. The engineer approves once, and what they approve is the written design. The tasks follow from the design, so they are written to `tasks.json` without a second approval.

The engineer knows the goal and the constraints that are not in the code. You know what the code looks like today. The design is where the two meet, which is why nothing is saved and no task is drafted until the engineer has said yes to it.

## 1. Look

Find out what is already planned, what the engineer means and what the code looks like, before you propose anything. If the engineer has not said what they want to build, ask.

### Read tasks.json

When `tasks.json` exists in the repository root, read it first. A task is open when its status is anything but `done`.

- Do not plan work that an open task already covers. If the brief overlaps an open task, tell the engineer which one and plan only the rest.
- A new task may depend on an open task from an earlier plan. Note the ones this feature builds on, so that you can name them as dependencies when you slice.

### Read the code

Read each layer the feature touches before you ask the engineer anything, so that you do not ask what the code already answers. The layers are usually some of: interface, logic, data, configuration and CI, tests.

From what you read, make two lists:

- **Reuse**: the existing code the feature will build on.
- **New**: what does not exist yet and has to be written.

Name only files and functions that you have checked exist. A design that names something from memory or by guess sends every task after it to the wrong place.

### Ask about the gaps

Ask the engineer about what the brief and the code leave open. Ask one or two questions at a time and give options to choose from, because a question with options is quicker to answer than an open one. The things you usually need to know are:

- The problem being solved and who has it.
- What done looks like: the behaviour someone can observe when the feature works.
- What is out of scope.
- Constraints: existing code that must be reused or left alone, interfaces that must stay compatible, deadlines, performance or security requirements.
- Edge cases and failure behaviour where the answer is not obvious.

Stop asking when further answers would no longer change the design. Everything you decide without asking is an assumption: write it down as you go, because it goes into the design where the engineer can correct it. That includes what you decide when the engineer says "you decide".

### Flag complexity

Before you design, tell the engineer about any complexity that could change the plan. A change that sounds small but touches a module many others share is the usual case. Others are a data format that existing files already use, or behaviour that the tests pin down in many places. Say what you found and what it means for the size of the work, so that the engineer can narrow the brief before you design the wrong thing.

## 2. Design

Write the design as a short document in the conversation. It has an assumptions list and four sections:

```markdown
# <Feature name>

## Assumptions

- <Each thing you decided without asking the engineer.>

## Approach

<What we will do.>

Reuse:
- <Existing file or function, and what it is used for.>

New:
- <What has to be written, and where it goes.>

## Rejected

- <An option we did not choose, and why.>

## Risks

- <What could go wrong, and what limits the damage.>

## Breaking

- <Interface that changes>
  - `<file>:<line>`: <the consumer and how it uses the interface>
```

Keep each section as short as the feature allows. Write "None" under a heading that has nothing to list, so that the engineer can see you checked.

### The Breaking section

This section says who depends on what the change alters. Fill it in by searching, not from memory:

1. Find every interface the change alters: exported functions, command-line options, file formats, endpoints, configuration, names.
2. For each one, search for its consumers in code, tests, CI workflows, scripts, scheduled jobs and docs.
3. List each hit with its file and line.

Each hit must later be covered by an acceptance criterion that would fail if that consumer broke. You write those criteria when you slice, so keep the list exact.

## 3. Approve

Show the engineer the design and ask whether they approve it.

- Only a clear yes counts. A question, a "looks fine but" or silence does not.
- If the engineer corrects an assumption or rejects the approach, revise the design and show it again. Repeat until they approve.
- Draft no task before approval, because a task list built on a design the engineer rejects is wasted.

On approval, save the design to `designs/<feature-slug>.md` in the repository root, where the slug is the feature name in lower case with hyphens, such as `designs/login-rate-limiting.md`. Create the `designs/` directory if it does not exist.

- Do not overwrite an existing file. If the name is taken, choose another, such as `designs/login-rate-limiting-2.md`.
- Do not stage or commit the file. Like `tasks.json` it is local working state.

## 4. Slice

Split the approved design into tasks. Each task is one unit of work that someone with no access to this conversation can pick up, complete and verify. That reader has only the task, the design file and the repository.

Every task has these fields:

| Field | Type | Content |
|---|---|---|
| `id` | string | Unique in `tasks.json`. `T` followed by a number, continuing from the highest number already in the file (`T1` when the file is new). |
| `title` | string | A short imperative phrase naming the outcome, such as "Add rate limiting to the login endpoint". |
| `description` | string | What to build and why, where in the codebase it goes, and the design decisions that apply to it. |
| `acceptance_criteria` | array of strings | Conditions that can each be checked as true or false. Describe observable behaviour, not implementation steps: "A sixth login attempt within one minute returns 429", not "Add a counter". |
| `dependencies` | array of strings | The `id`s of tasks that must be finished before this one can start. Empty when there are none. |
| `status` | string | Where the task is in its life. Always `"todo"` for a task you create. `factory-dev-task` moves it to `in_progress`, `in_review` and `done` later. |
| `design` | string | Path of the saved design file, relative to the repository root, such as `designs/login-rate-limiting.md`. Set it on every task of the plan, with the same value. |
| `tests` | object | Optional. `{ "adds": [...], "retires": [...] }`. `adds` describes in words the tests the task is expected to add. `retires` describes in words the existing tests the task removes. Leave out a list that is empty, and leave out the field when both are. |
| `human` | boolean | Optional. `true` only when the task needs a person. Leave it out of every other task. |

When you split the work:

- Make each task small enough to finish and review in one sitting, and large enough to leave the codebase working when it is done.
- Record a dependency only where one task truly cannot start before another finishes. Unnecessary dependencies stop tasks from being worked on in parallel.
- A dependency may point to an open task already in `tasks.json` as well as to one in this plan.
- The dependencies must not form a cycle.
- Together, the tasks' acceptance criteria should cover everything the engineer said done looks like. If something is not covered, a task is missing.
- Every hit in the design's Breaking section is covered by an acceptance criterion, in the task that makes the change, that would fail if that consumer broke.
- `factory-dev-task` deletes an existing test only when the task's `tests.retires` names it. If a task makes an existing test wrong, name that test in `retires`, or the agent doing the task will stop.

### Replacing something existing

Where the design replaces something that exists, order the tasks in three steps, each depending on the one before:

1. **Add** the new thing beside the old one.
2. **Migrate** the users of the old thing to the new one.
3. **Remove** the old thing.

Each task merges on its own, so the repository has to work after every merge. Removing the old thing in the same task that adds the new one breaks every user that has not moved yet.

### Work only a person can do

Check each task for work an agent cannot do, such as creating a secret or changing production data. Make that work its own task with `human: true`, and write its description as the list of steps the person takes. Tasks that need the result depend on it.

The factory loop skips such a task and waits for a person to set its status to `done` in `tasks.json`.

### Append to tasks.json

Add the tasks to `tasks.json` in the repository root. Do not ask for a second approval: the engineer approved the design, and the tasks are that design in pieces.

- If the file does not exist, create it with the new tasks as a JSON array.
- If it exists, read it first and add the new tasks to the end of the array. Leave the existing tasks exactly as they are, including their status.
- If it exists but is not a JSON array of tasks, stop and tell the engineer. Do not overwrite it.

The file is a single JSON array, indented with two spaces:

```json
[
  {
    "id": "T1",
    "title": "Create the Redis instance for login attempt counts",
    "description": "The rate limiter needs a Redis instance in production, and only a person with access to the cloud console can create one. Steps: 1. Create a Redis instance in the production project. 2. Store its URL in the secret manager as REDIS_URL. 3. Set this task's status to done in tasks.json.",
    "acceptance_criteria": [
      "The production secret manager has a REDIS_URL secret that points to a running Redis instance"
    ],
    "dependencies": [],
    "status": "todo",
    "design": "designs/login-rate-limiting.md",
    "human": true
  },
  {
    "id": "T2",
    "title": "Add rate limiting to the login endpoint",
    "description": "Limit login attempts per account so that passwords cannot be guessed by brute force. Add the check in the login handler in src/auth/login.ts, before the password comparison, and count attempts in Redis using the REDIS_URL secret.",
    "acceptance_criteria": [
      "A sixth login attempt for the same account within one minute returns 429",
      "The attempt count resets one minute after the first attempt",
      "Attempts for one account do not affect another account"
    ],
    "dependencies": ["T1"],
    "status": "todo",
    "design": "designs/login-rate-limiting.md",
    "tests": {
      "adds": [
        "The sixth attempt for one account within a minute is rejected with 429",
        "Attempts are allowed again one minute after the first attempt",
        "Attempts for one account do not count against another"
      ],
      "retires": [
        "The login test that expects unlimited attempts to be allowed"
      ]
    }
  },
  {
    "id": "T3",
    "title": "Show a lockout message on the login form",
    "description": "When the login endpoint returns 429, the login form in src/ui/LoginForm.tsx tells the user how long to wait, in place of the generic error.",
    "acceptance_criteria": [
      "A 429 response shows a message that says when the user can try again",
      "Other error responses still show the existing error message"
    ],
    "dependencies": ["T2"],
    "status": "todo",
    "design": "designs/login-rate-limiting.md",
    "tests": {
      "adds": [
        "The form shows the wait time when the endpoint returns 429"
      ]
    }
  }
]
```

Before you finish, read the file back and check that it parses as JSON, that every `id` is unique, that every new task has the status `todo`, that every entry in `dependencies` is the `id` of a task in the file, and that every new task's `design` is the path of the design file you saved.

Then tell the engineer what was added:

- The id and title of each task, with its dependencies.
- Which tasks are for a person.
- The path of the design file.
