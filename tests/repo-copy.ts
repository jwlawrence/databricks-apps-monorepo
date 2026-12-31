/**
 * A temporary copy of this repo with a real install, for tests that build real
 * apps and so cannot use the stand-in harness's made-up repos. Whatever the
 * test edits, builds or deletes is in the copy, so the checkout is only read.
 *
 *   const copy = copyRepo(); // takes a while: give the hook a long timeout
 *   run("pnpm", ["run", "build:app", "sample-app"], copy.root);
 *   copy.remove();
 *
 * The copy holds the files of the working tree that git tracks, or would track:
 * nothing ignored, so no installed packages, build output or `.env`. It is a git
 * repo of its own with those files in one commit. Its packages are installed
 * from this machine's pnpm store.
 */
import { spawnSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const checkout = path.resolve(import.meta.dirname, "..");
const MINUTE = 60_000;

/**
 * The caller's environment without what would tie a child process to this
 * checkout (package scripts, git, the task runner's cache) or to a Databricks
 * workspace.
 */
export function cleanEnv(
  extra: Record<string, string> = {},
): NodeJS.ProcessEnv {
  const env = Object.fromEntries(
    Object.entries(process.env).filter(
      ([key]) =>
        !/^(npm_|pnpm_|GIT_|TURBO_(?!TELEMETRY_)|DATABRICKS_|NODE_ENV$|INIT_CWD$|GITHUB_ACTIONS$)/i.test(
          key,
        ),
    ),
  );
  return { ...env, ...extra };
}

/** Runs a command to its end. `output` is stdout and then stderr. */
export function run(
  command: string,
  args: string[],
  cwd: string,
  env = cleanEnv(),
): { status: number | null; output: string } {
  const result = spawnSync(command, args, {
    cwd,
    env,
    encoding: "utf8",
    timeout: 8 * MINUTE,
    maxBuffer: 64 * 1024 * 1024,
  });
  const failure = result.error ? `\n${result.error.message}` : "";
  return {
    status: result.status,
    output: `${result.stdout}${result.stderr}${failure}`,
  };
}

/** Runs a command that has to succeed, and returns its output. */
function mustRun(...[command, args, cwd, env]: Parameters<typeof run>): string {
  const { status, output } = run(command, args, cwd, env);
  if (status !== 0) {
    throw new Error(`${command} ${args.join(" ")} failed:\n${output}`);
  }
  return output;
}

/**
 * Runs git with a made-up identity and none of this machine's hooks or commit
 * signing, and returns its output.
 */
export function git(cwd: string, ...args: string[]): string {
  const config = [
    "user.name=t",
    "user.email=t@example.test",
    "commit.gpgsign=false",
    "core.hooksPath=/dev/null",
  ].flatMap((setting) => ["-c", setting]);
  return mustRun("git", [...config, ...args], cwd).trim();
}

/**
 * Copies to `root` the files of the working tree that git tracks, or would
 * track.
 */
export function copyFiles(root: string): void {
  const files = git(
    checkout,
    "ls-files",
    "-z",
    "--cached",
    "--others",
    "--exclude-standard",
  )
    .split("\0")
    // The build output and the task runner's cache, ignored or not.
    .filter((file) => file && !/^build\/|(^|\/)\.turbo\//.test(file));
  for (const file of files) {
    const source = path.join(checkout, file);
    // Tracked, but deleted in the working tree.
    if (!existsSync(source)) continue;
    cpSync(source, path.join(root, file), { verbatimSymlinks: true });
  }
}

/** A task of `turbo run <names> --dry=json`. */
export interface Task {
  hash: string;
  /** The tasks that have to finish first, as `<project>#<task>`. */
  dependencies: string[];
}

export type Tasks = Record<string, Task>;

/**
 * The tasks in the output of a `--dry=json` run, keyed `<project>#<task>`. A
 * project without the script for a task is left out.
 */
export function dryRunTasks(output: string): Tasks {
  // Whatever ran the runner may have printed ahead of the JSON.
  const { tasks } = JSON.parse(output.slice(output.indexOf("{"))) as {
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
}

/**
 * Writes an empty Databricks CLI config in `folder` and returns its path, so
 * that a signed-in profile on this machine is not seen by what is run with it.
 */
export function emptyDatabricksConfig(folder: string): string {
  const config = path.join(folder, ".databrickscfg");
  writeFileSync(config, "");
  return config;
}

/**
 * Puts `command` ahead of the pre-build step of each of `apps` in the copy at
 * `root`, and commits the copy.
 */
export function prependToPrebuild(
  root: string,
  apps: string[],
  command: string,
): void {
  for (const app of apps) {
    const file = path.join(root, "apps", app, "package.json");
    const manifest = JSON.parse(readFileSync(file, "utf8"));
    manifest.scripts.prebuild = `${command} && ${manifest.scripts.prebuild}`;
    writeFileSync(file, `${JSON.stringify(manifest, null, 2)}\n`);
  }
  git(root, "add", "--all");
  git(root, "commit", "--quiet", "--message", "add to the pre-build step");
}

export function copyRepo(): { root: string; remove: () => void } {
  const scratch = realpathSync(mkdtempSync(path.join(tmpdir(), "repo-copy-")));
  const root = path.join(scratch, "repo");
  const remove = () => rmSync(scratch, { recursive: true, force: true });
  try {
    copyFiles(root);

    git(root, "init", "--quiet");
    git(root, "add", "--all", "--force");
    git(root, "commit", "--quiet", "--message", "copy");

    // Asked of the checkout with its own environment: the store can be set by
    // a variable that `cleanEnv` drops.
    const store = mustRun(
      "pnpm",
      ["store", "path"],
      checkout,
      process.env,
    ).trim();
    mustRun(
      "pnpm",
      [
        "install",
        "--frozen-lockfile",
        "--prefer-offline",
        "--store-dir",
        store,
      ],
      root,
    );
  } catch (error) {
    remove();
    throw error;
  }
  return { root, remove };
}
