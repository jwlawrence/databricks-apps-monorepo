/**
 * Puts an app on the build in a workspace folder, the one `deploy:app` uploaded
 * or a deployment's snapshot, and holds it to the success rule.
 */
import { setTimeout as sleep } from "node:timers/promises";
import { clean, databricks, fail, must, readJson } from "./cli.ts";
import { type AppInfo, deploymentReport } from "./deploy.ts";
import { shownId } from "./rollback.ts";

/**
 * The app once it is neither deploying nor unavailable, or as it is after five
 * minutes of being so.
 */
export async function waitUntilSettled(
  read: () => AppInfo,
  pause: () => Promise<unknown> = () => sleep(10_000),
): Promise<AppInfo> {
  let app = read();
  for (
    let attempt = 0;
    attempt < 30 &&
    ["DEPLOYING", "UNAVAILABLE"].includes(app.app_status?.state ?? "");
    attempt++
  ) {
    await pause();
    app = read();
  }
  return app;
}

/** The id of the deployment `apps deploy` made, if it says it made one. */
function madeId(args: string[]): string | undefined {
  const deploy = databricks(args);
  if (deploy.status !== 0) {
    console.error(clean(deploy.stderr));
    return undefined;
  }
  try {
    return JSON.parse(deploy.stdout)?.deployment_id;
  } catch {
    // Not quoted: redaction might not recognise a piece of it.
    console.error("`databricks apps deploy` did not print JSON.");
    return undefined;
  }
}

/**
 * Deploys `folder` as the app `name`, starting it first if `app`, which is what
 * the CLI said of it, is stopped. It returns once the app is running the new
 * deployment. If it is not, it prints the app's logs and exits with an error.
 */
export async function deployFolder(
  name: string,
  app: AppInfo,
  folder: string,
): Promise<void> {
  if (app.compute_status?.state === "STOPPED") {
    console.log(`\n> Starting the app ${name}`);
    must(["apps", "start", name, "-o", "json"]);
  }

  console.log(`\n> Deploying ${name}`);
  // The name is passed so that the CLI deploys the folder, and does not run its
  // bundle pipeline.
  const deploymentId = madeId([
    "apps",
    "deploy",
    name,
    "--source-code-path",
    folder,
    "-o",
    "json",
  ]);

  console.log("\n> Reading the app's state");
  const read = () => readJson(["apps", "get", name, "-o", "json"]) as AppInfo;
  const after = deploymentId ? await waitUntilSettled(read) : read();

  const { running, ...report } = deploymentReport(after, deploymentId);
  console.log(
    JSON.stringify(
      {
        app: name,
        ...report,
        deploymentId: report.deploymentId && shownId(report.deploymentId),
        checkedAt: new Date().toISOString(),
      },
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
      `\n${name} is NOT running this deployment. ${after.app_status?.message ?? ""} ${after.active_deployment?.status?.message ?? ""}`,
    );
  }
}
