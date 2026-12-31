/**
 * Seam 3, the hermetic build: what a developer's shell has set reaches neither
 * the app build task nor its output. It builds the real apps, in a temporary
 * copy of the repo with its own task cache.
 */
import {
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { listApps } from "../scripts/apps.ts";
import { cleanEnv, copyRepo, git, run } from "./repo-copy.ts";

const APPS = listApps(path.resolve(import.meta.dirname, ".."));
const MINUTE = 60_000;

let root: string;

/**
 * Put ahead of each app's pre-build step in the copy. Without it a variable that
 * got through would go unseen, or send the pre-build step to a workspace: the
 * apps have no query files, so a warehouse id alone does nothing.
 */
const probe = `
const leaked = Object.keys(process.env).filter((name) => /^(DATABRICKS|VITE)_/.test(name));
if (leaked.length) {
  console.error("leaked into the build: " + leaked.join(", "));
  process.exit(1);
}
console.log("probe: nothing leaked");
`;

beforeAll(() => {
  const copy = copyRepo();
  root = copy.root;
  writeFileSync(path.join(root, "probe.mjs"), probe);
  for (const app of APPS) {
    const file = path.join(root, "apps", app, "package.json");
    const manifest = JSON.parse(readFileSync(file, "utf8"));
    manifest.scripts.prebuild = `node ../../probe.mjs && ${manifest.scripts.prebuild}`;
    writeFileSync(file, `${JSON.stringify(manifest, null, 2)}\n`);
  }
  git(root, "add", "--all");
  git(root, "commit", "--quiet", "--message", "probe");
  return copy.remove;
}, 10 * MINUTE);

/** Runs the root `turbo` script in the copy, with `env` as the shell's. */
function turbo(args: string[], env: Record<string, string> = {}): string {
  const scratch = realpathSync(mkdtempSync(path.join(tmpdir(), "hermetic-")));
  const config = path.join(scratch, ".databrickscfg");
  writeFileSync(config, "");
  try {
    const result = run(
      "pnpm",
      ["--silent", "run", "turbo", ...args],
      root,
      cleanEnv({ DATABRICKS_CONFIG_FILE: config, ...env }),
    );
    if (result.status !== 0) {
      throw new Error(`turbo ${args.join(" ")} failed:\n${result.output}`);
    }
    return result.output;
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

/** Each app's build hash, as the runner would key it in this shell. */
function hashes(env: Record<string, string> = {}): Record<string, string> {
  const output = turbo(["run", "build", "--dry=json"], env);
  const { tasks } = JSON.parse(output.slice(output.indexOf("{"))) as {
    tasks: { taskId: string; command: string; hash: string }[];
  };
  return Object.fromEntries(
    tasks
      .filter((task) => task.command !== "<NONEXISTENT>")
      .map((task) => [task.taskId, task.hash]),
  );
}

/** The bytes of every file the apps' builds wrote. */
function builtOutput(): Record<string, string> {
  const files: Record<string, string> = {};
  for (const app of APPS) {
    for (const output of ["dist", "client/dist"]) {
      const folder = path.join(root, "apps", app, output);
      for (const entry of readdirSync(folder, {
        recursive: true,
        withFileTypes: true,
      })) {
        if (!entry.isFile()) continue;
        const file = path.join(entry.parentPath, entry.name);
        files[path.relative(root, file)] =
          readFileSync(file).toString("base64");
      }
    }
  }
  return files;
}

/** Builds every app for real, ignoring the cache, from no earlier output. */
function build(env: Record<string, string> = {}) {
  for (const app of APPS) {
    for (const output of ["dist", "client/dist"]) {
      rmSync(path.join(root, "apps", app, output), {
        recursive: true,
        force: true,
      });
    }
  }
  const log = turbo(["run", "build", "--force"], env);
  return { log, files: builtOutput() };
}

describe("the app build task", () => {
  let plain: ReturnType<typeof build>;
  beforeAll(() => {
    plain = build();
  }, 5 * MINUTE);

  const shell = {
    DATABRICKS_WAREHOUSE_ID: "made-up-warehouse",
    DATABRICKS_SERVING_ENDPOINT_NAME: "made-up-endpoint",
    VITE_UNDECLARED: "made-up",
  };

  it(
    "has the same hash and output with a warehouse and a serving endpoint set",
    () => {
      expect(hashes(shell)).toEqual(hashes());

      const withShell = build(shell);
      // Said by each app's pre-build step: the probe, then AppKit's own.
      for (const app of APPS) {
        expect(withShell.log).toContain(`${app}:build: probe: nothing leaked`);
        expect(withShell.log).toContain(
          `${app}:build: Skipping query type generation: no warehouse ID`,
        );
      }
      expect(withShell.files).toEqual(plain.files);
    },
    5 * MINUTE,
  );

  it(
    "is a production build in a shell that has asked for a development one",
    () => {
      const development = build({ NODE_ENV: "development" });

      expect(
        Object.keys(development.files).filter((file) => file.endsWith(".map")),
      ).toEqual(
        Object.keys(plain.files).filter((file) => file.endsWith(".map")),
      );
      expect(development.files).toEqual(plain.files);
    },
    5 * MINUTE,
  );

  it(
    "leaves no tracked file modified and keeps its hash",
    () => {
      // The build also rewrites each plugin manifest, an input of the task.
      expect(git(root, "status", "--porcelain")).toBe("");
      const before = hashes();
      build();
      expect(hashes()).toEqual(before);
    },
    5 * MINUTE,
  );
});
