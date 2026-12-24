#!/usr/bin/env node
import { dirname, resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";

import { getPrState, runClaude } from "./claude.js";
import { runLoop } from "./loop.js";
import { USAGE, parseOptions } from "./options.js";

const { help, error, options } = parseOptions(process.argv.slice(2));

if (help) {
	console.log(USAGE);
	process.exit(0);
}

if (error !== undefined) {
	console.error(error);
	process.exit(2);
}

const tasksPath = resolve(options.tasks);
const skillPath = fileURLToPath(
	new URL("../skills/factory-dev-task/SKILL.md", import.meta.url),
);

try {
	const result = await runLoop({
		tasksPath,
		runDevTask: (task) =>
			runClaude(task, {
				cwd: dirname(tasksPath),
				skillPath,
				permissionMode: options.permissionMode,
				extraArgs: options.extraArgs,
			}),
		getPrState,
		sleep,
		pollMs: options.pollMs,
		idleMs: options.idleMs,
	});

	const completed = result.completed.join(", ") || "none";
	if (result.ok) {
		console.log(`Stopped. Completed in this run: ${completed}.`);
	} else {
		console.error(
			`Stopped: ${result.reason}\nCompleted in this run: ${completed}.`,
		);
		process.exitCode = 1;
	}
} catch (error) {
	console.error(
		`Stopped: ${error instanceof Error ? error.message : String(error)}`,
	);
	process.exitCode = 1;
}
