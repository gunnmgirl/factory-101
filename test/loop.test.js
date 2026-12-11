import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeEach, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

import { buildClaudeArgs, buildPrompt } from '../src/claude.js';
import { nextTask, runLoop } from '../src/loop.js';
import { parseOptions } from '../src/options.js';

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

  it('returns null when the only todo task is for a person', () => {
    assert.equal(nextTask([task('T1', { human: true })]), null);
  });

  it('skips a todo task for a person and picks a later one that can run', () => {
    const tasks = [
      task('T1', { status: 'done' }),
      task('T2', { human: true }),
      task('T3', { dependencies: ['T1'] }),
    ];
    assert.equal(nextTask(tasks).id, 'T3');
  });

  it('does not pick a task that depends on a todo task for a person', () => {
    const tasks = [task('T1', { human: true }), task('T2', { dependencies: ['T1'] })];
    assert.equal(nextTask(tasks), null);
  });

  it('picks a task that depends on a done task for a person', () => {
    const tasks = [
      task('T1', { human: true, status: 'done' }),
      task('T2', { dependencies: ['T1'] }),
    ];
    assert.equal(nextTask(tasks).id, 'T2');
  });

  it('picks a task whose human field is false', () => {
    assert.equal(nextTask([task('T1', { human: false })]).id, 'T1');
  });
});

describe('runLoop', () => {
  const POLL = 1000;
  const IDLE = 30_000;

  let tasksPath;
  let events;
  let waits;
  let logs;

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

  // The loop never returns on its own, so every run is ended through its
  // signal. `onIdle` is called each time the loop waits for new tasks, with
  // the number of waits so far, and by default ends the run on the first one.
  const run = ({ onIdle, ...overrides } = {}) => {
    const controller = new AbortController();
    const stopRun = () => controller.abort();
    const pollMs = overrides.pollMs ?? POLL;
    let idleChecks = 0;
    return runLoop({
      tasksPath,
      runDevTask: opensPr,
      getPrState: merged,
      sleep: async (ms) => {
        waits.push(ms);
        if (ms === pollMs) {
          events.push('sleep');
          return;
        }
        idleChecks += 1;
        await (onIdle ?? stopRun)(idleChecks, stopRun);
      },
      pollMs,
      idleMs: IDLE,
      signal: controller.signal,
      log: (message) => {
        logs.push(message);
      },
      ...overrides,
    });
  };

  const stopOnCheck = (last) => (check, stopRun) => {
    if (check === last) stopRun();
  };

  beforeEach(async () => {
    tasksPath = join(await mkdtemp(join(tmpdir(), 'factory-loop-')), 'tasks.json');
    events = [];
    waits = [];
    logs = [];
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

    await run({ pollMs: 5000, getPrState: async () => states.shift() });

    assert.deepEqual(waits, [5000, IDLE]);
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

  it('waits and reads the file again when every task is done', async () => {
    await write([task('T1', { status: 'done' })]);

    const result = await run({ onIdle: stopOnCheck(3) });

    assert.deepEqual(result, { ok: true, completed: [] });
    assert.deepEqual(waits, [IDLE, IDLE, IDLE]);
    assert.deepEqual(events, []);
  });

  it('waits when tasks.json does not exist and runs a task once it is created', async () => {
    const result = await run({
      onIdle: async (check, stopRun) => {
        if (check === 2) await write([task('T1')]);
        if (check === 3) stopRun();
      },
    });

    assert.deepEqual(result, { ok: true, completed: ['T1'] });
    assert.deepEqual(waits, [IDLE, IDLE, IDLE]);
    assert.deepEqual(events, ['run T1', `check ${prUrl('T1')}`]);
    assert.deepEqual(await statuses(), { T1: 'done' });
  });

  it('waits and reads the file again when tasks.json is an empty array', async () => {
    await write([]);

    const result = await run({ onIdle: stopOnCheck(3) });

    assert.deepEqual(result, { ok: true, completed: [] });
    assert.deepEqual(waits, [IDLE, IDLE, IDLE]);
    assert.deepEqual(events, []);
  });

  it('starts a task that is added while the loop is waiting', async () => {
    await write([task('T1', { status: 'done' })]);

    const result = await run({
      onIdle: async (check, stopRun) => {
        if (check === 1) await write([...(await read()), task('T2', { dependencies: ['T1'] })]);
        if (check === 2) stopRun();
      },
    });

    assert.deepEqual(events, ['run T2', `check ${prUrl('T2')}`]);
    assert.deepEqual(result, { ok: true, completed: ['T2'] });
    assert.deepEqual(await statuses(), { T1: 'done', T2: 'done' });
  });

  it('waits on blocked tasks and runs them once their dependencies are fixed', async () => {
    await write([
      task('T1', { dependencies: ['T2'] }),
      task('T2', { dependencies: ['T1'] }),
      task('T3', { dependencies: ['T9'] }),
    ]);

    const result = await run({
      onIdle: async (check, stopRun) => {
        if (check === 1) assert.deepEqual(events, []);
        if (check === 2) {
          await write([task('T1', { dependencies: ['T2'] }), task('T2'), task('T3')]);
        }
        if (check === 3) stopRun();
      },
    });

    assert.deepEqual(result, { ok: true, completed: ['T2', 'T1', 'T3'] });
    assert.deepEqual(await statuses(), { T1: 'done', T2: 'done', T3: 'done' });
  });

  it('logs each blocked task and the ids it is waiting on', async () => {
    await write([
      task('T1', { dependencies: ['T2'] }),
      task('T2', { dependencies: ['T1'] }),
      task('T3', { dependencies: ['T9', 'T1'] }),
    ]);

    await run();

    assert.equal(logs.length, 1);
    assert.match(logs[0], /T1 \(waiting on T2\)/);
    assert.match(logs[0], /T2 \(waiting on T1\)/);
    assert.match(logs[0], /T3 \(waiting on T9, T1\)/);
  });

  it('logs once across several checks with nothing to run', async () => {
    await write([task('T1', { status: 'done' })]);

    await run({ onIdle: stopOnCheck(4) });

    assert.equal(waits.length, 4);
    assert.equal(logs.length, 1);
  });

  it('logs once across several checks without a tasks file', async () => {
    await run({ onIdle: stopOnCheck(4) });

    assert.equal(waits.length, 4);
    assert.equal(logs.length, 1);
  });

  it('logs the blocked tasks again only when the list changes', async () => {
    await write([task('T1', { dependencies: ['T8'] })]);

    await run({
      onIdle: async (check, stopRun) => {
        if (check === 3) await write([task('T1', { dependencies: ['T9'] })]);
        if (check === 6) stopRun();
      },
    });

    assert.equal(logs.length, 2);
    assert.match(logs[0], /T1 \(waiting on T8\)/);
    assert.match(logs[1], /T1 \(waiting on T9\)/);
  });

  it('never runs a task for a person and leaves its status alone', async () => {
    await write([
      task('T1', { human: true }),
      task('T2'),
      task('T3', { dependencies: ['T1'] }),
    ]);

    const result = await run({ onIdle: stopOnCheck(3) });

    assert.deepEqual(events, ['run T2', `check ${prUrl('T2')}`]);
    assert.deepEqual(result, { ok: true, completed: ['T2'] });
    assert.deepEqual(await statuses(), { T1: 'todo', T2: 'done', T3: 'todo' });
  });

  it('runs a dependent task once a person has set their task to done', async () => {
    await write([task('T1', { human: true }), task('T2', { dependencies: ['T1'] })]);

    const result = await run({
      onIdle: async (check, stopRun) => {
        if (check === 1) assert.deepEqual(events, []);
        if (check === 2) {
          const tasks = await read();
          tasks[0].status = 'done';
          await write(tasks);
        }
        if (check === 3) stopRun();
      },
    });

    assert.deepEqual(events, ['run T2', `check ${prUrl('T2')}`]);
    assert.deepEqual(result, { ok: true, completed: ['T2'] });
    assert.deepEqual(await statuses(), { T1: 'done', T2: 'done' });
  });

  it('logs that it is waiting for a person, with the id and title of their task', async () => {
    await write([
      task('T1', { human: true, title: 'Create the deploy secret' }),
      task('T2', { dependencies: ['T1'] }),
    ]);

    await run();

    assert.equal(logs.length, 1);
    assert.match(logs[0], /T1/);
    assert.match(logs[0], /Create the deploy secret/);
    assert.match(logs[0], /waiting for a person/i);
    assert.match(logs[0], /status to done in tasks\.json/);
    assert.match(logs[0], /T2 \(waiting on T1\)/);
  });

  it('does not say it is waiting for a person whose task has an unmet dependency', async () => {
    await write([task('T1', { human: true, dependencies: ['T9'] })]);

    await run();

    assert.equal(logs.length, 1);
    assert.doesNotMatch(logs[0], /person/i);
    assert.match(logs[0], /T1 \(waiting on T9\)/);
  });

  it('logs once that it is waiting for a person across several checks', async () => {
    await write([task('T1', { human: true })]);

    await run({ onIdle: stopOnCheck(4) });

    assert.equal(waits.length, 4);
    assert.equal(logs.length, 1);
    assert.match(logs[0], /waiting for a person/i);
  });

  it('keeps running when a person has marked their own task in_progress', async () => {
    await write([task('T1', { human: true, status: 'in_progress' }), task('T2')]);

    const result = await run();

    assert.deepEqual(events, ['run T2', `check ${prUrl('T2')}`]);
    assert.deepEqual(result, { ok: true, completed: ['T2'] });
    assert.deepEqual(await statuses(), { T1: 'in_progress', T2: 'done' });
  });

  it('does not wait for a pull request on a task for a person that is in_review', async () => {
    await write([task('T1', { human: true, status: 'in_review' }), task('T2')]);

    const result = await run();

    assert.deepEqual(events, ['run T2', `check ${prUrl('T2')}`]);
    assert.deepEqual(result, { ok: true, completed: ['T2'] });
    assert.deepEqual(await statuses(), { T1: 'in_review', T2: 'done' });
  });

  it('leaves the human, design and tests fields as they were when it changes a status', async () => {
    const extras = {
      design: 'designs/secrets.md',
      tests: { adds: ['rotates the secret'], retires: ['uses the old secret'] },
    };
    const before = [
      task('T1', { human: true, ...extras }),
      task('T2', { human: false, ...extras }),
      task('T3', extras),
    ];
    await write(before);

    await run({ onIdle: stopOnCheck(2) });

    assert.deepEqual(await read(), [
      before[0],
      { ...before[1], status: 'done', pr: prUrl('T2') },
      { ...before[2], status: 'done', pr: prUrl('T3') },
    ]);
  });

  it('waits 60 seconds between checks for new tasks by default', async () => {
    await write([]);

    await run({ idleMs: undefined });

    assert.deepEqual(waits, [60_000]);
  });

  it('returns without starting a task when the signal is already aborted', async () => {
    await write([task('T1')]);

    const result = await run({ signal: AbortSignal.abort() });

    assert.deepEqual(result, { ok: true, completed: [] });
    assert.deepEqual(events, []);
    assert.deepEqual(await statuses(), { T1: 'todo' });
  });

  it('returns what it completed and starts nothing else once the signal is aborted', async () => {
    await write([task('T1'), task('T2')]);
    const controller = new AbortController();

    const result = await run({
      signal: controller.signal,
      getPrState: async () => {
        controller.abort();
        return 'MERGED';
      },
    });

    assert.deepEqual(result, { ok: true, completed: ['T1'] });
    assert.deepEqual(events, ['run T1']);
    assert.deepEqual(await statuses(), { T1: 'done', T2: 'todo' });
  });

  it('stops waiting for a pull request once the signal is aborted', async () => {
    await write([task('T1')]);
    const controller = new AbortController();

    const result = await run({
      signal: controller.signal,
      getPrState: async () => 'OPEN',
      sleep: async () => controller.abort(),
    });

    assert.deepEqual(result, { ok: true, completed: [] });
    assert.deepEqual(await statuses(), { T1: 'in_review' });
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

describe('command line options', () => {
  const cliPath = fileURLToPath(new URL('../src/cli.js', import.meta.url));
  const cli = (...args) =>
    promisify(execFile)(process.execPath, [cliPath, ...args]).then(
      ({ stdout, stderr }) => ({ code: 0, stdout, stderr }),
      ({ code, stdout, stderr }) => ({ code, stdout, stderr }),
    );

  it('waits 60 seconds between checks, for pull requests and for new tasks, by default', () => {
    const { options } = parseOptions([]);

    assert.equal(options.pollMs, 60_000);
    assert.equal(options.idleMs, 60_000);
  });

  it('turns --idle-seconds into the wait between checks for new tasks', () => {
    const { options } = parseOptions(['--idle-seconds', '5']);

    assert.equal(options.idleMs, 5000);
    assert.equal(options.pollMs, 60_000);
  });

  it('turns --poll-seconds into the wait between pull request checks', () => {
    const { options } = parseOptions(['--poll-seconds', '5']);

    assert.equal(options.pollMs, 5000);
    assert.equal(options.idleMs, 60_000);
  });

  it('keeps the tasks file, the permission mode and the extra claude arguments', () => {
    const { options } = parseOptions([
      '--tasks', 'work/tasks.json', '--permission-mode', 'plan', '--', '--model', 'sonnet',
    ]);

    assert.equal(options.tasks, 'work/tasks.json');
    assert.equal(options.permissionMode, 'plan');
    assert.deepEqual(options.extraArgs, ['--model', 'sonnet']);
  });

  for (const value of ['0', '-5', 'soon', '']) {
    it(`rejects --idle-seconds "${value}"`, () => {
      const { error } = parseOptions([`--idle-seconds=${value}`]);

      assert.match(error, /--idle-seconds must be a positive number/);
    });
  }

  it('rejects --poll-seconds that is not a positive number', () => {
    const { error } = parseOptions(['--poll-seconds', '0']);

    assert.match(error, /--poll-seconds must be a positive number/);
  });

  it('prints an error and exits with code 2 for a bad --idle-seconds', async () => {
    const { code, stderr } = await cli('--idle-seconds', 'soon');

    assert.equal(code, 2);
    assert.match(stderr, /--idle-seconds must be a positive number, got "soon"/);
  });

  it('lists --idle-seconds with its default in --help', async () => {
    const { code, stdout } = await cli('--help');

    assert.equal(code, 0);
    assert.match(stdout, /--idle-seconds <n>.*\(default: 60\)/);
    assert.match(stdout, /Ctrl\+C/);
  });
});
