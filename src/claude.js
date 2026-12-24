import { execFile, spawn } from "node:child_process";
import { promisify } from "node:util";

/** @import { Task } from "./loop.js" */

/**
 * @param {Task} task
 * @param {string} skillPath path of the dev-task skill file
 */
export function buildPrompt(task, skillPath) {
	return [
		`Follow the instructions in ${skillPath} to implement task ${task.id} from tasks.json in this repository.`,
		`The factory loop started you and has already set the task's status to in_progress, so go ahead with it.`,
		`Nobody is available to answer questions. If the instructions tell you to stop or to ask the engineer, stop and explain why in your final message.`,
	].join("\n");
}

/**
 * @param {string} prompt
 * @param {object} options
 * @param {string} options.permissionMode
 * @param {string[]} [options.extraArgs]
 * @returns {string[]}
 */
export function buildClaudeArgs(prompt, { permissionMode, extraArgs = [] }) {
	return ["-p", prompt, "--permission-mode", permissionMode, ...extraArgs];
}

/**
 * Runs Claude Code on one task in `cwd` and resolves with its exit code.
 *
 * @param {Task} task
 * @param {object} options
 * @param {string} options.cwd
 * @param {string} options.skillPath
 * @param {string} options.permissionMode
 * @param {string[]} [options.extraArgs]
 * @returns {Promise<number>}
 */
export function runClaude(task, { cwd, skillPath, permissionMode, extraArgs }) {
	const args = buildClaudeArgs(buildPrompt(task, skillPath), {
		permissionMode,
		extraArgs,
	});
	return new Promise((resolve, reject) => {
		const child = spawn("claude", args, { cwd, stdio: "inherit" });
		child.on("error", reject);
		child.on("close", (code) => resolve(code ?? 1));
	});
}

/**
 * Resolves with the pull request's state: OPEN, MERGED or CLOSED.
 *
 * @param {string} prUrl
 */
export async function getPrState(prUrl) {
	const { stdout } = await promisify(execFile)("gh", [
		"pr",
		"view",
		prUrl,
		"--json",
		"state",
		"--jq",
		".state",
	]);
	return stdout.trim();
}
