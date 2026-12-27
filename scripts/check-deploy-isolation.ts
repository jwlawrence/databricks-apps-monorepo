/**
 * `pnpm run check:deploy-isolation <name>` deploys one app with `deploy:app`
 * and checks that every other app's active deployment id and update time are
 * the same before and after, as the Databricks CLI reports them.
 *
 * Exit status 0 means the deploy worked and no other app changed. What it
 * prints is meant to be safe to paste into the repo.
 */
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { parseArgs } from "node:util";
import {
  type AppInfo,
  activeDeployment,
  compareDeployment,
  redact,
} from "./deploy.ts";

const repo = path.resolve(import.meta.dirname, "..");
const apps = readdirSync(path.join(repo, "apps")).filter((name) =>
  existsSync(path.join(repo, "apps", name, "package.json")),
);

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { profile: { type: "string", short: "p" } },
});
const [name, ...rest] = positionals;
if (!name || rest.length > 0 || !apps.includes(name)) {
  fail(
    `Usage: pnpm run check:deploy-isolation <name> [--profile <profile>], where <name> is one of: ${apps.join(", ")}`,
  );
}
const others = apps.filter((app) => app !== name);

const env = { ...process.env };
if (values.profile) env.DATABRICKS_CONFIG_PROFILE = values.profile;

const clean = (text: string) =>
  redact(text, env.DATABRICKS_CONFIG_PROFILE).replaceAll(homedir(), "~");

function readApps(): Map<string, AppInfo> {
  const result = spawnSync("databricks", ["apps", "list", "-o", "json"], {
    cwd: repo,
    env,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });
  if (result.error || result.status !== 0) {
    fail(
      clean(
        `\`databricks apps list\` failed.\n${result.error?.message ?? result.stderr}`,
      ),
    );
  }
  const listed: (AppInfo & { name: string })[] = JSON.parse(
    result.stdout || "[]",
  );
  return new Map(listed.map((app) => [app.name, app]));
}

const readBeforeAt = new Date().toISOString();
const before = readApps();
for (const other of others) {
  const { deploymentId } = activeDeployment(before.get(other));
  if (!deploymentId) {
    fail(
      `${other} has no active deployment, so nothing could be shown about it. Nothing was deployed.`,
    );
  }
}

console.log(`Deploying ${name} with deploy:app (output shown if it fails).`);
const deploy = spawnSync(
  process.execPath,
  [path.join(repo, "scripts", "deploy-app.ts"), name],
  { cwd: repo, env, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 },
);
if (deploy.status !== 0) {
  console.error(clean(`${deploy.stdout}${deploy.stderr}`));
}

const after = readApps();
const compared = others.map((app) => ({
  app,
  ...compareDeployment(before.get(app), after.get(app)),
}));
console.log(
  JSON.stringify(
    {
      deployed: {
        app: name,
        succeeded: deploy.status === 0,
        before: activeDeployment(before.get(name)),
        after: activeDeployment(after.get(name)),
      },
      others: compared,
      readBeforeAt,
      readAfterAt: new Date().toISOString(),
    },
    null,
    2,
  ),
);

const changed = compared.filter((app) => !app.unchanged).map(({ app }) => app);
if (changed.length > 0) {
  fail(`\nChanged while ${name} was deployed: ${changed.join(", ")}.`);
}
if (deploy.status !== 0) fail(`\nThe deploy of ${name} failed.`);
console.log(`\n${name} was deployed. Unchanged: ${others.join(", ")}.`);
