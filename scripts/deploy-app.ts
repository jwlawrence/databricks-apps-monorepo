/**
 * `pnpm run deploy:app <name>` builds one app's deployable app folder, uploads
 * it, deploys it as the Databricks App of the same name and reports whether it
 * is running. No other app is built, uploaded or deployed.
 *
 * It signs in as the Databricks CLI does, with `--profile <profile>` or
 * DATABRICKS_CONFIG_PROFILE. What it prints is meant to be safe to paste into
 * the repo: no profile, host, user or app URL.
 */
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { parseArgs } from "node:util";
import {
  type AppInfo,
  deploymentReport,
  redact,
  workspaceAppPath,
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
    `Usage: pnpm run deploy:app <name> [--profile <profile>], where <name> is one of: ${apps.join(", ")}`,
  );
}

const env = { ...process.env };
if (values.profile) env.DATABRICKS_CONFIG_PROFILE = values.profile;

const clean = (text: string) => redact(text, env.DATABRICKS_CONFIG_PROFILE);

function databricks(args: string[], timeout?: number) {
  const result = spawnSync("databricks", args, {
    cwd: repo,
    env,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
    timeout,
  });
  // A command cut off by `timeout` still returns what it printed.
  if (result.error && !(timeout && result.pid)) {
    fail(`Could not run the Databricks CLI: ${result.error.message}`);
  }
  return result;
}

/** Runs a CLI command that has to work, and returns what it printed. */
function must(args: string[]): string {
  const result = databricks(args);
  if (result.status !== 0) {
    fail(
      clean(
        `\`databricks ${args.slice(0, 2).join(" ")}\` failed.\n${result.stderr}`,
      ),
    );
  }
  return result.stdout;
}

const step = (message: string) => console.log(`\n> ${message}`);

step(`Building ${name}`);
const build = spawnSync(
  process.execPath,
  [path.join(repo, "scripts", "build-app.ts"), name],
  { cwd: repo, stdio: "inherit" },
);
if (build.status !== 0) process.exit(1);

step("Uploading the deployable app folder");
const user: { userName?: string } = JSON.parse(
  must(["current-user", "me", "-o", "json"]),
);
const target = workspaceAppPath(user.userName ?? "", name);
// Emptied first: an upload only adds and overwrites, so a file that the build
// no longer writes would otherwise stay and be deployed.
const removal = databricks(["workspace", "delete", target, "--recursive"]);
if (
  removal.status !== 0 &&
  !/does(n't| not) exist|RESOURCE_DOES_NOT_EXIST/i.test(removal.stderr)
) {
  fail(clean(`Could not empty the app's workspace folder.\n${removal.stderr}`));
}
// Not `databricks sync`: it skips gitignored files, which the folder is.
must([
  "workspace",
  "import-dir",
  path.join(repo, "build", "apps", name),
  target,
  "--overwrite",
]);
console.log("Uploaded to the app's own folder under your workspace user.");

const listed: (AppInfo & { name: string })[] = JSON.parse(
  must(["apps", "list", "-o", "json"]) || "[]",
);
const existing = listed.find((app) => app.name === name);
if (!existing) {
  step(`Creating the app ${name} (this starts its compute)`);
  must(["apps", "create", name, "-o", "json"]);
} else if (existing.compute_status?.state === "STOPPED") {
  step(`Starting the app ${name}`);
  must(["apps", "start", name, "-o", "json"]);
}

step(`Deploying ${name}`);
// The name is passed so that the CLI deploys the uploaded folder, and does not
// run its bundle pipeline.
const deploy = databricks([
  "apps",
  "deploy",
  name,
  "--source-code-path",
  target,
  "-o",
  "json",
]);
let deploymentId: string | undefined;
if (deploy.status === 0) {
  deploymentId = JSON.parse(deploy.stdout).deployment_id;
} else {
  console.error(clean(deploy.stderr));
}

step("Reading the app's state");
const read = (): AppInfo =>
  JSON.parse(must(["apps", "get", name, "-o", "json"]));
let app = read();
for (
  let attempt = 0;
  attempt < 30 &&
  deploymentId &&
  ["DEPLOYING", "UNAVAILABLE"].includes(app.app_status?.state ?? "");
  attempt++
) {
  await sleep(10_000);
  app = read();
}

const { running, ...report } = deploymentReport(app, deploymentId);
console.log(
  JSON.stringify(
    { app: name, ...report, checkedAt: new Date().toISOString() },
    null,
    2,
  ),
);

if (!running) {
  const logs = databricks(
    ["apps", "logs", name, "--tail-lines", "100"],
    60_000,
  );
  console.error(clean(`${logs.stdout}${logs.stderr}`));
  fail(
    clean(
      `\n${name} is NOT running this deployment. ${app.app_status?.message ?? ""} ${app.active_deployment?.status?.message ?? ""}`,
    ),
  );
}
console.log(`\n${name} is running.`);
