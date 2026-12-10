#!/usr/bin/env node
import { dirname, resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

import { getPrState, runClaude } from './claude.js';
import { runLoop } from './loop.js';

const USAGE = `Usage: node src/cli.js [options] [-- <extra claude arguments>]

Works through tasks.json one task at a time: starts Claude Code with the
factory-dev-task skill, waits for the pull request to merge, then picks the
next task whose dependencies are done.

Options:
  --tasks <path>            tasks file (default: tasks.json in the current directory)
  --poll-seconds <n>        wait between pull request checks (default: 60)
  --permission-mode <mode>  Claude Code permission mode (default: auto)
  -h, --help                show this help`;

const { values, positionals } = parseArgs({
  options: {
    tasks: { type: 'string', default: 'tasks.json' },
    'poll-seconds': { type: 'string', default: '60' },
    'permission-mode': { type: 'string', default: 'auto' },
    help: { type: 'boolean', short: 'h' },
  },
  allowPositionals: true,
});

if (values.help) {
  console.log(USAGE);
  process.exit(0);
}

const pollSeconds = Number(values['poll-seconds']);
if (!(pollSeconds > 0)) {
  console.error(`--poll-seconds must be a positive number, got "${values['poll-seconds']}"`);
  process.exit(2);
}

const tasksPath = resolve(values.tasks);
const skillPath = fileURLToPath(
  new URL('../skills/factory-dev-task/SKILL.md', import.meta.url),
);

try {
  const result = await runLoop({
    tasksPath,
    runDevTask: (task) =>
      runClaude(task, {
        cwd: dirname(tasksPath),
        skillPath,
        permissionMode: values['permission-mode'],
        extraArgs: positionals,
      }),
    getPrState,
    sleep,
    pollMs: pollSeconds * 1000,
  });

  const completed = result.completed.join(', ') || 'none';
  if (result.ok) {
    console.log(`All tasks are done. Completed in this run: ${completed}.`);
  } else {
    console.error(`Stopped: ${result.reason}\nCompleted in this run: ${completed}.`);
    process.exitCode = 1;
  }
} catch (error) {
  console.error(`Stopped: ${error.message}`);
  process.exitCode = 1;
}
