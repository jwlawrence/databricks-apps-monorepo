/**
 * `pnpm run build:app <name>` builds one app and writes its deployable app
 * folder to build/apps/<name>. The folder is prebuilt: the server and client
 * output with the shared packages compiled in, a manifest of what the platform
 * has to install, and `build-info.json`, which says which build it is. It
 * builds no other app and needs no credentials.
 *
 * The app's own build goes through the task runner, which restores it from the
 * task cache when its inputs are unchanged. Everything else here is done on
 * every run.
 */
import { spawnSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import {
  BUILD_INFO_FILE,
  type BuildInfo,
  buildHash,
  gitState,
} from "./build-info.ts";
import { apps, fail, failSafely, repo } from "./cli.ts";

failSafely();

const name = process.argv[2];
if (!name || !apps.includes(name)) {
  fail(
    `Unknown app "${name ?? ""}". Usage: pnpm run build:app <name>, where <name> is one of: ${apps.join(", ")}`,
  );
}

const app = path.join(repo, "apps", name);
const folder = path.join(repo, "build", "apps", name);

// Removed first, so a failed build leaves no stale folder to deploy.
rmSync(folder, { recursive: true, force: true });

// The command is replaced line for line, so it has to be all on one line: a
// block list would leave its items behind, and the YAML would not parse.
const appYaml = readFileSync(path.join(app, "app.yaml"), "utf8");
const command = /^command:[ \t]*\[.*\][ \t]*(#.*)?$/m;
if (!command.test(appYaml)) {
  fail(
    `apps/${name}/app.yaml must give its command as a one-line list, such as command: ["pnpm", "run", "start"].`,
  );
}

// Read before the build, so that nothing it writes counts as a change.
const state = gitState(repo);

const outputs = ["dist", "client/dist"];

// The task is the one the `check` command runs, so the two share a cache entry:
// the root `turbo` script (which keys the Node version) and, below, a
// production NODE_ENV. A repo with no task runner, such as one made up by a
// test, has the app's build run in its folder.
const hasTaskRunner = existsSync(path.join(repo, "turbo.json"));
if (hasTaskRunner) {
  // A cache hit writes its files and deletes no others.
  for (const output of outputs) {
    rmSync(path.join(app, output), { recursive: true, force: true });
  }
}
const build = spawnSync(
  "pnpm",
  hasTaskRunner
    ? ["run", "turbo", "run", "build", `--filter=./apps/${name}`]
    : ["run", "build"],
  {
    cwd: hasTaskRunner ? repo : app,
    stdio: "inherit",
    env: { ...process.env, NODE_ENV: "production" },
  },
);
if (build.status !== 0) fail(`The build of ${name} failed.`);

mkdirSync(folder, { recursive: true });
for (const output of outputs) {
  cpSync(path.join(app, output), path.join(folder, output), {
    recursive: true,
  });
}

interface Manifest {
  name: string;
  version: string;
  type: string;
  scripts: Record<string, string>;
  dependencies: Record<string, string>;
  optionalDependencies?: Record<string, string>;
  overrides?: Record<string, string>;
}
const source: Manifest = JSON.parse(
  readFileSync(path.join(app, "package.json"), "utf8"),
);

const published = (dependencies: Record<string, string> = {}) =>
  Object.fromEntries(
    Object.entries(dependencies).filter(
      ([, range]) => !range.startsWith("workspace:"),
    ),
  );

// No `build` script (the platform would run it) and no workspace packages
// (they are compiled in). Without a pnpm lockfile the platform runs
// `npm install`, which reads `overrides` from here.
const manifest = {
  name: source.name,
  version: source.version,
  private: true,
  type: source.type,
  scripts: { start: source.scripts.start },
  dependencies: published(source.dependencies),
  // Holds the platform's native binaries, which the template pins for Linux.
  optionalDependencies: published(source.optionalDependencies),
  overrides: source.overrides,
};
writeFileSync(
  path.join(folder, "package.json"),
  `${JSON.stringify(manifest, null, 2)}\n`,
);

writeFileSync(
  path.join(folder, "app.yaml"),
  appYaml.replace(command, 'command: ["npm", "run", "start"]'),
);

// Written last: the hash covers every other file in the folder.
const info: BuildInfo = {
  ...state,
  buildHash: buildHash(folder),
  builtAt: new Date().toISOString(),
};
writeFileSync(
  path.join(folder, BUILD_INFO_FILE),
  `${JSON.stringify(info, null, 2)}\n`,
);

console.log(`Deployable app folder: ${path.relative(repo, folder)}`);
