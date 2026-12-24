import { parseArgs } from "node:util";

export const USAGE = `Usage: node src/cli.js [options] [-- <extra claude arguments>]

Works through tasks.json one task at a time: starts Claude Code with the
factory-dev-task skill, waits for the pull request to merge, then picks the
next task whose dependencies are done. When there is no task to run, it keeps
checking tasks.json for new ones until it is stopped with Ctrl+C.

Options:
  --tasks <path>            tasks file (default: tasks.json in the current directory)
  --poll-seconds <n>        wait between pull request checks (default: 60)
  --idle-seconds <n>        wait between checks for new tasks (default: 60)
  --permission-mode <mode>  Claude Code permission mode (default: auto)
  -h, --help                show this help`;

/**
 * @typedef {object} Options
 * @property {string} tasks
 * @property {number} pollMs
 * @property {number} idleMs
 * @property {string} permissionMode
 * @property {string[]} extraArgs
 */

/**
 * Reads the command line arguments. Exactly one of `help`, `error` and
 * `options` is set in the result.
 *
 * @param {string[]} args the arguments after the script name
 * @returns {{help: true, error?: undefined, options?: undefined} |
 *   {help?: undefined, error: string, options?: undefined} |
 *   {help?: undefined, error?: undefined, options: Options}}
 */
export function parseOptions(args) {
	const { values, positionals } = parseArgs({
		args,
		options: {
			tasks: { type: "string", default: "tasks.json" },
			"poll-seconds": { type: "string", default: "60" },
			"idle-seconds": { type: "string", default: "60" },
			"permission-mode": { type: "string", default: "auto" },
			help: { type: "boolean", short: "h" },
		},
		allowPositionals: true,
	});

	if (values.help) return { help: true };

	for (const name of /** @type {const} */ (["poll-seconds", "idle-seconds"])) {
		if (!(Number(values[name]) > 0)) {
			return {
				error: `--${name} must be a positive number, got "${values[name]}"`,
			};
		}
	}

	return {
		options: {
			tasks: values.tasks,
			pollMs: Number(values["poll-seconds"]) * 1000,
			idleMs: Number(values["idle-seconds"]) * 1000,
			permissionMode: values["permission-mode"],
			extraArgs: positionals,
		},
	};
}
