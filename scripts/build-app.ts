/**
 * `pnpm run build:app <name>` builds one app and writes its deployable app
 * folder to build/apps/<name>. The folder is prebuilt: the server and client
 * output with the shared packages compiled in, plus a manifest of what the
 * platform has to install. It builds no other app and needs no credentials.
 */
import { spawnSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";

const repo = path.resolve(import.meta.dirname, "..");
const apps = readdirSync(path.join(repo, "apps")).filter((name) =>
  existsSync(path.join(repo, "apps", name, "package.json")),
);

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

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

const build = spawnSync("pnpm", ["run", "build"], {
  cwd: app,
  stdio: "inherit",
  env: { ...process.env, NODE_ENV: "production" },
});
if (build.status !== 0) fail(`The build of ${name} failed.`);

mkdirSync(folder, { recursive: true });
for (const output of ["dist", "client/dist"]) {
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

const appYaml = readFileSync(path.join(app, "app.yaml"), "utf8");
const command = /^command:.*$/m;
if (!command.test(appYaml)) fail(`apps/${name}/app.yaml has no command line.`);
writeFileSync(
  path.join(folder, "app.yaml"),
  appYaml.replace(command, 'command: ["npm", "run", "start"]'),
);

console.log(`Deployable app folder: ${path.relative(repo, folder)}`);
