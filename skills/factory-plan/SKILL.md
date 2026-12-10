---
name: factory-plan
description: Use when an engineer wants to plan a feature before building it, says "plan this", "let's plan", "break this down into tasks", or describes something they want to build without a task breakdown yet. Interviews the engineer, designs the feature with them, and appends the approved tasks to tasks.json.
---

# Factory plan

Turn what an engineer wants to build into a designed feature and a set of tasks that the rest of the factory can pick up one at a time. The output is a list of tasks appended to `tasks.json` in the root of the repository the engineer is working in.

Planning is a conversation. The engineer knows the goal and the constraints that are not in the code; you know what the code looks like today. Nothing is written to `tasks.json` until the engineer has approved the plan.

## 1. Understand what they want to build

Start by asking the engineer what they want to build, unless they have already said. Then read the parts of the codebase the feature touches before asking anything else, so that you do not ask questions the code already answers.

Ask questions until you could explain the feature to another engineer without guessing. Ask one or two at a time, and offer concrete options where you can, because a question with options is quicker to answer than an open one. The things you usually need to know are:

- The problem being solved and who has it.
- What done looks like: the behaviour someone can observe when the feature works.
- What is out of scope.
- Constraints: existing code that must be reused or left alone, interfaces that must stay compatible, deadlines, performance or security requirements.
- Edge cases and failure behaviour where the answer is not obvious.

Stop asking when further answers would no longer change the design. If the engineer says "you decide", decide, and say what you chose.

## 2. Design the feature

Propose a design in the conversation: the approach, the parts of the system that change, the data and interfaces involved, and any decision where you chose between real alternatives, with the reason for the choice. Keep it as short as the feature allows.

Ask the engineer whether the design is right, and revise it until they agree. Do not break the work into tasks before then, because a task list built on a design the engineer rejects is wasted.

## 3. Break the design into tasks

Each task is one unit of work that someone with no access to this conversation can pick up, complete and verify. That reader has only the task and the repository, so the task has to carry everything else they need.

Every task has these fields:

| Field | Type | Content |
|---|---|---|
| `id` | string | Unique in `tasks.json`. `T` followed by a number, continuing from the highest number already in the file (`T1` when the file is new). |
| `title` | string | A short imperative phrase naming the outcome, such as "Add rate limiting to the login endpoint". |
| `description` | string | What to build and why, where in the codebase it goes, and the design decisions that apply to it. |
| `acceptance_criteria` | array of strings | Conditions that can each be checked as true or false. Describe observable behaviour, not implementation steps: "A sixth login attempt within one minute returns 429", not "Add a counter". |
| `dependencies` | array of strings | The `id`s of tasks that must be finished before this one can start. Empty when there are none. |
| `status` | string | Where the task is in its life. Always `"todo"` for a task you create. `factory-dev-task` moves it to `in_progress`, `in_review` and `done` later. |

When you split the work:

- Make each task small enough to finish and review in one sitting, and large enough to leave the codebase working when it is done.
- Record a dependency only where one task truly cannot start before another finishes. Unnecessary dependencies stop tasks from being worked on in parallel.
- A dependency may point to a task already in `tasks.json` as well as to one in this plan.
- The dependencies must not form a cycle.
- Together, the tasks' acceptance criteria should cover everything the engineer said done looks like. If something is not covered, a task is missing.

## 4. Get approval

Show the engineer the full task list in a readable form, in the order the tasks would be worked on: for each task its id, title, description, acceptance criteria and dependencies. Leave the status out, since it is the same for every new task. Then ask whether they approve it.

If they ask for changes, make them and show the updated list again. Only a clear yes to the task list counts as approval. Agreement with the design in step 2 does not.

## 5. Append to tasks.json

After approval, add the tasks to `tasks.json` in the repository root.

- If the file does not exist, create it with the approved tasks as a JSON array.
- If it exists, read it first and add the new tasks to the end of the array. Leave the existing tasks exactly as they are, including their status.
- If it exists but is not a JSON array of tasks, stop and tell the engineer. Do not overwrite it.

The file is a single JSON array, indented with two spaces:

```json
[
  {
    "id": "T1",
    "title": "Add rate limiting to the login endpoint",
    "description": "Limit login attempts per account so that passwords cannot be guessed by brute force. Add the check in the login handler in src/auth/login.ts, before the password comparison, and count attempts in the existing Redis client.",
    "acceptance_criteria": [
      "A sixth login attempt for the same account within one minute returns 429",
      "The attempt count resets one minute after the first attempt",
      "Attempts for one account do not affect another account"
    ],
    "dependencies": [],
    "status": "todo"
  },
  {
    "id": "T2",
    "title": "Show a lockout message on the login form",
    "description": "When the login endpoint returns 429, the login form in src/ui/LoginForm.tsx tells the user how long to wait, in place of the generic error.",
    "acceptance_criteria": [
      "A 429 response shows a message that says when the user can try again",
      "Other error responses still show the existing error message"
    ],
    "dependencies": ["T1"],
    "status": "todo"
  }
]
```

Before you finish, read the file back and check that it parses as JSON, that every `id` is unique, that every new task has the status `todo`, and that every entry in `dependencies` is the `id` of a task in the file. Then tell the engineer how many tasks were added and their ids.
