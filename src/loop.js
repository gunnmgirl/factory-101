import { readFile, rename, writeFile } from 'node:fs/promises';

const statusOf = (task) => task.status ?? 'todo';

const unmetDependencies = (task, tasks) =>
  (task.dependencies ?? []).filter(
    (id) => statusOf(tasks.find((t) => t.id === id) ?? {}) !== 'done',
  );

/** The first todo task, in file order, whose dependencies are all done. */
export function nextTask(tasks) {
  return (
    tasks.find(
      (task) => statusOf(task) === 'todo' && unmetDependencies(task, tasks).length === 0,
    ) ?? null
  );
}

/** A missing file is an empty task list: no plan has been approved yet. */
async function readTasks(tasksPath) {
  let content;
  try {
    content = await readFile(tasksPath, 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') return [];
    throw error;
  }
  const tasks = JSON.parse(content);
  if (!Array.isArray(tasks)) {
    throw new Error(`${tasksPath} must contain a JSON array of tasks`);
  }
  return tasks;
}

// The Claude Code process edits tasks.json too, so every update re-reads the
// file and changes one field, and never writes back a copy held in memory.
async function setStatus(tasksPath, id, status) {
  const tasks = await readTasks(tasksPath);
  tasks.find((task) => task.id === id).status = status;
  const tmpPath = `${tasksPath}.tmp`;
  await writeFile(tmpPath, `${JSON.stringify(tasks, null, 2)}\n`);
  await rename(tmpPath, tasksPath);
}

/**
 * Works through tasks.json one task at a time. A task is started only when
 * its dependencies are done, and the next one is not picked until the pull
 * request of the current one has merged. When no task can be picked the loop
 * keeps checking the file for new ones, so it returns only on an error or
 * once `signal` is aborted.
 *
 * @param {object} options
 * @param {string} options.tasksPath
 * @param {(task: object) => Promise<number>} options.runDevTask runs the
 *   dev-task process for a task and resolves with its exit code
 * @param {(prUrl: string) => Promise<string>} options.getPrState resolves
 *   with OPEN, MERGED or CLOSED
 * @param {(ms: number) => Promise<void>} options.sleep
 * @param {number} [options.pollMs] wait between pull request checks
 * @param {number} [options.idleMs] wait between checks for new tasks
 * @param {AbortSignal} [options.signal] ends the run when aborted
 * @param {(message: string) => void} [options.log]
 * @returns {Promise<{ok: true, completed: string[]} | {ok: false, completed: string[], reason: string}>}
 */
export async function runLoop({
  tasksPath,
  runDevTask,
  getPrState,
  sleep,
  pollMs = 60_000,
  idleMs = 60_000,
  signal,
  log = console.log,
}) {
  const completed = [];
  const stop = (reason) => ({ ok: false, completed, reason });
  const aborted = { ok: true, completed };
  // What was logged when the loop started waiting, so that later checks stay
  // quiet until there is something new to say.
  let waitingNote = null;

  while (true) {
    if (signal?.aborted) return aborted;
    const tasks = await readTasks(tasksPath);

    const inProgress = tasks.find((task) => statusOf(task) === 'in_progress');
    if (inProgress) {
      return stop(
        `${inProgress.id} is in_progress from an earlier run. ` +
          `Set it to todo to run it again, or to in_review with its pr if a pull request is open.`,
      );
    }

    const inReview = tasks.find((task) => statusOf(task) === 'in_review');
    if (inReview) {
      if (!inReview.pr) {
        return stop(`${inReview.id} is in_review but has no pull request recorded in pr.`);
      }
      log(`${inReview.id}: waiting for ${inReview.pr} to merge`);
      let state = await getPrState(inReview.pr);
      while (state === 'OPEN') {
        await sleep(pollMs);
        if (signal?.aborted) return aborted;
        state = await getPrState(inReview.pr);
      }
      if (state !== 'MERGED') {
        return stop(`${inReview.id}: ${inReview.pr} was closed without merging.`);
      }
      await setStatus(tasksPath, inReview.id, 'done');
      completed.push(inReview.id);
      log(`${inReview.id}: done`);
      continue;
    }

    const task = nextTask(tasks);
    if (!task) {
      const blocked = tasks
        .filter((t) => statusOf(t) === 'todo')
        .map((t) => `${t.id} (waiting on ${unmetDependencies(t, tasks).join(', ')})`);
      const note =
        blocked.length > 0
          ? `No task can run until these are unblocked: ${blocked.join(', ')}. Waiting.`
          : 'No tasks to run. Waiting for new ones.';
      if (note !== waitingNote) {
        log(note);
        waitingNote = note;
      }
      await sleep(idleMs);
      continue;
    }

    waitingNote = null;
    log(`${task.id}: starting "${task.title}"`);
    await setStatus(tasksPath, task.id, 'in_progress');
    const exitCode = await runDevTask(task);
    if (exitCode !== 0) {
      return stop(`${task.id}: the dev-task process exited with code ${exitCode}.`);
    }

    const after = (await readTasks(tasksPath)).find((t) => t.id === task.id);
    if (!after?.pr) {
      return stop(`${task.id}: the dev-task process finished without recording a pull request.`);
    }
    if (statusOf(after) !== 'in_review') {
      await setStatus(tasksPath, task.id, 'in_review');
    }
  }
}
