/**
 * Asks the task runner which tasks an edit would make it run again, without
 * running any. It works on a copy of the repo, so the checkout is never edited,
 * and a task whose hash is the same before and after would be restored.
 *
 *   const repo = copyRepo();
 *   const before = repo.tasks("build", "typecheck");
 *   repo.edit("apps/<app>/client/src/App.tsx", (text) => `${text}// x\n`);
 *   changed(before, repo.tasks("build", "typecheck")); // ["<app>#build", ...]
 *   repo.cleanup();
 *
 * A dry run reads the manifests, the lockfile and the files, so the copy has no
 * `node_modules` and no git history.
 */
import { spawnSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const checkout = path.resolve(import.meta.dirname, "..", "..");
const turbo = path.join(checkout, "node_modules", ".bin", "turbo");

export interface Task {
  hash: string;
  /** The tasks that have to finish first, as `<project>#<task>`. */
  dependencies: string[];
}

export type Tasks = Record<string, Task>;

/** The files of the checkout that git does not ignore, committed or not. */
function files(): string[] {
  const list = spawnSync(
    "git",
    ["ls-files", "-z", "--cached", "--others", "--exclude-standard"],
    { cwd: checkout, encoding: "utf8" },
  );
  if (list.status !== 0) throw new Error(list.stderr);
  return list.stdout
    .split("\0")
    .filter((file) => file && existsSync(path.join(checkout, file)));
}

export function copyRepo() {
  const temp = realpathSync(
    mkdtempSync(path.join(tmpdir(), "task-selection-")),
  );
  const root = path.join(temp, "repo");
  for (const file of files()) {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    cpSync(path.join(checkout, file), path.join(root, file));
  }

  return {
    root,
    /** Replaces a file of the copy, or makes it. */
    edit(file: string, change: (text: string) => string) {
      const target = path.join(root, file);
      const text = existsSync(target) ? readFileSync(target, "utf8") : "";
      mkdirSync(path.dirname(target), { recursive: true });
      writeFileSync(target, change(text));
    },
    /**
     * The tasks `turbo run <names>` would run, keyed `<project>#<task>`. A
     * project without the script for a task is left out. The run gets `env` and
     * a `PATH`, so nothing else set on this machine or in CI changes a hash.
     */
    tasks(names: string[], env: Record<string, string> = {}): Tasks {
      const run = spawnSync(turbo, ["run", ...names, "--dry=json"], {
        cwd: root,
        encoding: "utf8",
        env: {
          PATH: process.env.PATH,
          // Where the runner keeps its own settings.
          HOME: temp,
          XDG_CONFIG_HOME: temp,
          XDG_CACHE_HOME: temp,
          XDG_DATA_HOME: temp,
          TURBO_TELEMETRY_DISABLED: "1",
          ...env,
        },
      });
      if (run.status !== 0) {
        throw new Error(`turbo failed:\n${run.stdout}${run.stderr}`);
      }
      const { tasks } = JSON.parse(run.stdout) as {
        tasks: (Task & { taskId: string; command: string })[];
      };
      return Object.fromEntries(
        tasks
          .filter((task) => task.command !== "<NONEXISTENT>")
          .map(({ taskId, hash, dependencies }) => [
            taskId,
            { hash, dependencies },
          ]),
      );
    },
    cleanup: () => rmSync(temp, { recursive: true, force: true }),
  };
}

/** The tasks that would run again, and any that appeared or went, sorted. */
export function changed(before: Tasks, after: Tasks): string[] {
  return Object.keys({ ...before, ...after })
    .filter((task) => before[task]?.hash !== after[task]?.hash)
    .sort();
}
