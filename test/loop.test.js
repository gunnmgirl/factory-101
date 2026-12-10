import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeEach, describe, it } from 'node:test';

import { buildClaudeArgs, buildPrompt } from '../src/claude.js';
import { nextTask, runLoop } from '../src/loop.js';

const task = (id, overrides = {}) => ({
  id,
  title: `Task ${id}`,
  description: `Description of ${id}`,
  acceptance_criteria: [`${id} works`],
  dependencies: [],
  status: 'todo',
  ...overrides,
});

const prUrl = (id) => `https://github.com/acme/app/pull/${id.slice(1)}`;

describe('nextTask', () => {
  it('picks the first todo task in file order', () => {
    const tasks = [task('T1', { status: 'done' }), task('T2'), task('T3')];
    assert.equal(nextTask(tasks).id, 'T2');
  });

  it('treats a task without a status as todo', () => {
    const tasks = [task('T1', { status: undefined })];
    assert.equal(nextTask(tasks).id, 'T1');
  });

  it('skips a task whose dependency is not done', () => {
    const tasks = [
      task('T1', { dependencies: ['T2'] }),
      task('T2', { status: 'in_review' }),
      task('T3'),
    ];
    assert.equal(nextTask(tasks).id, 'T3');
  });

  it('picks a task once all its dependencies are done', () => {
    const tasks = [
      task('T1', { status: 'done' }),
      task('T2', { status: 'done' }),
      task('T3', { dependencies: ['T1', 'T2'] }),
    ];
    assert.equal(nextTask(tasks).id, 'T3');
  });

  it('skips a task that depends on an id that is not in the file', () => {
    assert.equal(nextTask([task('T1', { dependencies: ['T9'] })]), null);
  });

  it('returns null when nothing is todo', () => {
    assert.equal(nextTask([task('T1', { status: 'done' })]), null);
  });
});

describe('runLoop', () => {
  let tasksPath;
  let events;

  const read = async () => JSON.parse(await readFile(tasksPath, 'utf8'));
  const write = (tasks) => writeFile(tasksPath, JSON.stringify(tasks, null, 2));
  const statuses = async () =>
    Object.fromEntries((await read()).map((t) => [t.id, t.status]));

  // Stands in for the Claude Code process: opens a "pull request" the way the
  // dev-task skill does, by recording it in tasks.json.
  const opensPr = async (t) => {
    events.push(`run ${t.id}`);
    const tasks = await read();
    const mine = tasks.find((x) => x.id === t.id);
    mine.status = 'in_review';
    mine.pr = prUrl(t.id);
    await write(tasks);
    return 0;
  };

  const merged = async (url) => {
    events.push(`check ${url}`);
    return 'MERGED';
  };

  const run = (overrides = {}) =>
    runLoop({
      tasksPath,
      runDevTask: opensPr,
      getPrState: merged,
      sleep: async () => {
        events.push('sleep');
      },
      log: () => {},
      ...overrides,
    });

  beforeEach(async () => {
    tasksPath = join(await mkdtemp(join(tmpdir(), 'factory-loop-')), 'tasks.json');
    events = [];
  });

  it('runs every task in dependency order and marks each one done', async () => {
    await write([
      task('T1', { dependencies: ['T2'] }),
      task('T2'),
      task('T3', { dependencies: ['T1'] }),
    ]);

    const result = await run();

    assert.deepEqual(result, { ok: true, completed: ['T2', 'T1', 'T3'] });
    assert.deepEqual(await statuses(), { T1: 'done', T2: 'done', T3: 'done' });
  });

  it('marks a task in_progress before the process starts', async () => {
    await write([task('T1')]);
    let seen;

    await run({
      runDevTask: async (t) => {
        seen = await statuses();
        return opensPr(t);
      },
    });

    assert.deepEqual(seen, { T1: 'in_progress' });
  });

  it('does not start the next task until the previous pull request has merged', async () => {
    await write([task('T1'), task('T2')]);
    const states = ['OPEN', 'OPEN', 'MERGED', 'MERGED'];

    await run({
      getPrState: async (url) => {
        const state = states.shift();
        events.push(`${url} ${state}`);
        return state;
      },
    });

    assert.deepEqual(events, [
      'run T1',
      `${prUrl('T1')} OPEN`,
      'sleep',
      `${prUrl('T1')} OPEN`,
      'sleep',
      `${prUrl('T1')} MERGED`,
      'run T2',
      `${prUrl('T2')} MERGED`,
    ]);
  });

  it('waits the configured interval between pull request checks', async () => {
    await write([task('T1')]);
    const states = ['OPEN', 'MERGED'];
    const waits = [];

    await run({
      pollMs: 5000,
      getPrState: async () => states.shift(),
      sleep: async (ms) => {
        waits.push(ms);
      },
    });

    assert.deepEqual(waits, [5000]);
  });

  it('keeps the pull request and the other fields the process wrote', async () => {
    await write([task('T1')]);

    await run();

    assert.deepEqual(await read(), [
      { ...task('T1'), status: 'done', pr: prUrl('T1') },
    ]);
  });

  it('sets in_review itself when the process recorded a pull request but not the status', async () => {
    await write([task('T1')]);
    let seenAtCheck;

    await run({
      runDevTask: async (t) => {
        const tasks = await read();
        tasks[0].pr = prUrl(t.id);
        await write(tasks);
        return 0;
      },
      getPrState: async () => {
        seenAtCheck = await statuses();
        return 'MERGED';
      },
    });

    assert.deepEqual(seenAtCheck, { T1: 'in_review' });
  });

  it('stops and leaves the task in_progress when the process fails', async () => {
    await write([task('T1'), task('T2')]);

    const result = await run({
      runDevTask: async (t) => {
        events.push(`run ${t.id}`);
        return 1;
      },
    });

    assert.equal(result.ok, false);
    assert.match(result.reason, /T1/);
    assert.match(result.reason, /exited with code 1/);
    assert.deepEqual(events, ['run T1']);
    assert.deepEqual(await statuses(), { T1: 'in_progress', T2: 'todo' });
  });

  it('stops when the process succeeds without recording a pull request', async () => {
    await write([task('T1'), task('T2')]);

    const result = await run({ runDevTask: async () => 0 });

    assert.equal(result.ok, false);
    assert.match(result.reason, /T1/);
    assert.match(result.reason, /pull request/);
    assert.deepEqual(await statuses(), { T1: 'in_progress', T2: 'todo' });
  });

  it('stops when a pull request is closed without merging', async () => {
    await write([task('T1'), task('T2')]);

    const result = await run({ getPrState: async () => 'CLOSED' });

    assert.equal(result.ok, false);
    assert.match(result.reason, /T1/);
    assert.match(result.reason, /closed without merging/);
    assert.deepEqual(events, ['run T1']);
    assert.deepEqual(await statuses(), { T1: 'in_review', T2: 'todo' });
  });

  it('refuses to start while a task is already in_progress', async () => {
    await write([task('T1', { status: 'in_progress' }), task('T2')]);

    const result = await run();

    assert.equal(result.ok, false);
    assert.match(result.reason, /T1/);
    assert.match(result.reason, /in_progress/);
    assert.deepEqual(events, []);
  });

  it('waits for a task that is already in_review before picking a new one', async () => {
    await write([
      task('T1', { status: 'in_review', pr: prUrl('T1') }),
      task('T2', { dependencies: ['T1'] }),
    ]);

    const result = await run();

    assert.deepEqual(events, [`check ${prUrl('T1')}`, 'run T2', `check ${prUrl('T2')}`]);
    assert.deepEqual(result, { ok: true, completed: ['T1', 'T2'] });
  });

  it('stops when a task in_review has no pull request recorded', async () => {
    await write([task('T1', { status: 'in_review' })]);

    const result = await run();

    assert.equal(result.ok, false);
    assert.match(result.reason, /T1/);
  });

  it('reports the tasks that can never run', async () => {
    await write([
      task('T1', { dependencies: ['T2'] }),
      task('T2', { dependencies: ['T1'] }),
      task('T3', { dependencies: ['T9'] }),
    ]);

    const result = await run();

    assert.equal(result.ok, false);
    assert.match(result.reason, /T1 \(waiting on T2\)/);
    assert.match(result.reason, /T2 \(waiting on T1\)/);
    assert.match(result.reason, /T3 \(waiting on T9\)/);
    assert.deepEqual(events, []);
  });

  it('finishes straight away when every task is done', async () => {
    await write([task('T1', { status: 'done' })]);

    assert.deepEqual(await run(), { ok: true, completed: [] });
    assert.deepEqual(events, []);
  });

  it('fails when tasks.json is not an array', async () => {
    await writeFile(tasksPath, '{"tasks": []}');

    await assert.rejects(run(), /JSON array/);
  });
});

describe('claude command', () => {
  it('tells the process which task to do and which skill file to follow', () => {
    const prompt = buildPrompt(task('T7'), '/factory/skills/factory-dev-task/SKILL.md');

    assert.match(prompt, /task T7 /);
    assert.match(prompt, /\/factory\/skills\/factory-dev-task\/SKILL\.md/);
  });

  it('runs claude non-interactively with the permission mode and extra arguments', () => {
    assert.deepEqual(
      buildClaudeArgs('the prompt', { permissionMode: 'auto', extraArgs: ['--model', 'sonnet'] }),
      ['-p', 'the prompt', '--permission-mode', 'auto', '--model', 'sonnet'],
    );
  });
});
