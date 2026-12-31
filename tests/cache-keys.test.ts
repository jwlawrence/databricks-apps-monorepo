/**
 * Seam 1, cache keys: what moves a task's hash, so that a cache hit is never a
 * stale result, and what does not, because it never reaches the task.
 */
import { spawnSync } from "node:child_process";
import { chmodSync, readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { listApps } from "../scripts/apps.ts";
import { changed, copyRepo } from "./task-selection/harness.ts";

const checkout = path.resolve(import.meta.dirname, "..");
const APPS = listApps(checkout);
const builds = APPS.map((app) => `${app}#build`).sort();
/** Every task the runner is configured with, so ones added later count too. */
const names: string[] = [
  ...new Set(
    Object.keys(
      // turbo.json has whole-line comments only.
      JSON.parse(
        readFileSync(path.join(checkout, "turbo.json"), "utf8").replace(
          /^\s*\/\/.*$/gm,
          "",
        ),
      ).tasks,
    ).map((task) => task.replace(/^.*#/, "")),
  ),
].filter((task) => task !== "transit");

let repo: ReturnType<typeof copyRepo>;
beforeEach(() => {
  repo = copyRepo();
});
afterEach(() => repo.cleanup());

/** Every task's hash. */
const all = (env: Record<string, string> = {}) => repo.tasks(names, env);

/** The hashes the root `turbo` script gives, run as a developer would run it. */
function throughScript(env: Record<string, string> = {}) {
  const { scripts } = JSON.parse(
    readFileSync(path.join(repo.root, "package.json"), "utf8"),
  );
  const run = spawnSync(
    "sh",
    ["-c", `${scripts.turbo} run ${names.join(" ")} --dry=json`],
    {
      cwd: repo.root,
      encoding: "utf8",
      env: {
        HOME: repo.root,
        XDG_CONFIG_HOME: repo.root,
        XDG_CACHE_HOME: repo.root,
        XDG_DATA_HOME: repo.root,
        ...env,
        PATH: [
          env.PATH,
          path.join(checkout, "node_modules", ".bin"),
          process.env.PATH,
        ]
          .filter(Boolean)
          .join(path.delimiter),
      },
    },
  );
  if (run.status !== 0) throw new Error(`${run.stdout}${run.stderr}`);
  const { tasks } = JSON.parse(run.stdout) as {
    tasks: { taskId: string; command: string; hash: string }[];
  };
  return Object.fromEntries(
    tasks
      .filter((task) => task.command !== "<NONEXISTENT>")
      .map(({ taskId, hash }) => [taskId, { hash, dependencies: [] }]),
  );
}

describe("what every task's key covers", () => {
  test.each(["pnpm-lock.yaml", "tsconfig.base.json"])(
    "a change to %s changes every hash",
    (file) => {
      const before = all();
      repo.edit(file, (text) => `${text}\n`);

      expect(changed(before, all())).toEqual(Object.keys(before).sort());
    },
  );

  test("the root turbo script keys every task by the Node that runs it", () => {
    // A `node` that reports another version and is otherwise the real one.
    repo.edit("other-node/node", () =>
      [
        "#!/bin/sh",
        '[ "$1" = --version ] && echo v0.0.1 && exit',
        `exec "${process.execPath}" "$@"`,
        "",
      ].join("\n"),
    );
    chmodSync(path.join(repo.root, "other-node/node"), 0o755);
    const before = throughScript();
    const other = throughScript({
      PATH: path.join(repo.root, "other-node"),
    });

    expect(Object.keys(before).length).toBeGreaterThan(0);
    expect(changed(before, other)).toEqual(Object.keys(before).sort());
  });
});

describe("the variables a task is passed", () => {
  test("the build mode is part of every build's key", () => {
    const changedByMode = changed(
      all({ NODE_ENV: "production" }),
      all({ NODE_ENV: "development" }),
    );

    expect(changedByMode).toEqual(builds);
  });

  test.each([
    "DATABRICKS_WAREHOUSE_ID",
    "DATABRICKS_SERVING_ENDPOINT_NAME",
    "DATABRICKS_HOST",
    // Vite's prefix, which the runner would add by itself for the apps.
    "VITE_UNDECLARED",
    "UNDECLARED",
  ])("%s, declared for no task, changes no hash", (name) => {
    expect(changed(all(), all({ [name]: "made-up" }))).toEqual([]);
  });

  test("a shell that asks for loose env mode does not get it", () => {
    expect(
      changed(throughScript(), throughScript({ TURBO_ENV_MODE: "loose" })),
    ).toEqual([]);
  });
});

describe("files an app's build reads", () => {
  const app = "cider-tally";

  test.each([
    "appkit.plugins.json",
    // Ignored by git, but the pre-build step and Vite read them.
    ".env",
    "client/.env.production",
  ])("a change to %s changes that app's build", (file) => {
    const before = all();
    repo.edit(`apps/${app}/${file}`, (text) => `${text}\n`);

    expect(changed(before, all())).toContain(`${app}#build`);
    expect(changed(before, all())).not.toContain("harvest-board#build");
  });
});
