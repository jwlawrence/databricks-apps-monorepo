/**
 * `pnpm run deploy:app <name> [--force]` builds one app's deployable app folder,
 * uploads it, deploys it as the Databricks App of the same name and reports
 * whether it is running. No other app is built, uploaded or deployed. A build
 * that is marked bad for the app is not uploaded, unless `--force` is given.
 *
 * It signs in as the Databricks CLI does, with `--profile <profile>` or
 * DATABRICKS_CONFIG_PROFILE. What it prints is meant to be safe to paste into
 * the repo: no profile, host, user or app URL.
 */
import { spawnSync } from "node:child_process";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { buildHash } from "./build-info.ts";
import {
  clean,
  databricks,
  deployArgs,
  fail,
  failSafely,
  isMissing,
  must,
  repo,
} from "./cli.ts";
import { type AppInfo, deploymentReport, workspaceAppPath } from "./deploy.ts";
import { marksAgainst } from "./deploy-guard.ts";
import { readMarks } from "./marks-store.ts";
import { shownId } from "./rollback.ts";

failSafely();
const { name, values } = deployArgs("deploy:app", {
  options: { force: { type: "boolean" } },
  usage: "[--force] [--profile <profile>]",
});

const step = (message: string) => console.log(`\n> ${message}`);

step(`Building ${name}`);
const build = spawnSync(
  process.execPath,
  [path.join(repo, "scripts", "build-app.ts"), name],
  { cwd: repo, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 },
);
// Shown once the build ends, not as it runs: pnpm and the build tools print
// local paths, and those are taken out first.
process.stdout.write(clean(build.stdout ?? ""));
process.stderr.write(clean(build.stderr ?? ""));
if (build.status !== 0) process.exit(1);
const folder = path.join(repo, "build", "apps", name);

if (!values.force) {
  step("Checking the build against the marks");
  const bad = marksAgainst(buildHash(folder), readMarks(name));
  if (bad.length > 0) {
    // Not through `fail`, whose redaction could take a deployment id out.
    const ids = bad.map((mark) => shownId(mark.originId)).join(", ");
    console.error(
      `\nNot deployed: this build of ${name} is marked bad. It is the same as the build of deployment ${ids}. Nothing was uploaded.\nFix the app and deploy again, or ship this build anyway with \`pnpm run deploy:app ${name} --force\`.`,
    );
    process.exit(1);
  }
}

step("Uploading the deployable app folder");
const user: { userName?: string } = JSON.parse(
  must(["current-user", "me", "-o", "json"]),
);
const target = workspaceAppPath(user.userName ?? "", name);
// Emptied first: an upload only adds and overwrites, so a file that the build
// no longer writes would otherwise stay and be deployed.
const removal = databricks(["workspace", "delete", target, "--recursive"]);
if (removal.status !== 0 && !isMissing(removal.stderr)) {
  fail(`Could not empty the app's workspace folder.\n${removal.stderr}`);
}
// Not `databricks sync`: it skips gitignored files, which the folder is.
must(["workspace", "import-dir", folder, target, "--overwrite"]);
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
  const logs = databricks(["apps", "logs", name, "--tail-lines", "100"], {
    timeout: 60_000,
  });
  console.error(clean(`${logs.stdout}${logs.stderr}`));
  fail(
    `\n${name} is NOT running this deployment. ${app.app_status?.message ?? ""} ${app.active_deployment?.status?.message ?? ""}`,
  );
}
console.log(`\n${name} is running.`);
