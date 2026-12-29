/** Reads an app's deployment history from the workspace. It changes nothing. */
import { BUILD_INFO_FILE, type BuildInfo } from "./build-info.ts";
import { databricks, fail, isMissing, readJson } from "./cli.ts";
import type { AppInfo } from "./deploy.ts";
import { type Deployment, parseBuildInfo } from "./rollback.ts";

/**
 * The `build-info.json` in a deployment's own snapshot folder. There is none
 * for a build from before the file was written, or for a deployment without a
 * snapshot. Any other failure to read it stops the command.
 */
export function readBuildInfo(deployment: Deployment): BuildInfo | undefined {
  const snapshot = deployment.deployment_artifacts?.source_code_path;
  if (!snapshot) return undefined;
  // `-o text`, or a setting for JSON output would wrap the file's contents.
  const result = databricks([
    "workspace",
    "export",
    `${snapshot}/${BUILD_INFO_FILE}`,
    "-o",
    "text",
  ]);
  if (result.status === 0) return parseBuildInfo(result.stdout);
  if (isMissing(result.stderr)) return undefined;
  return fail(`\`databricks workspace export\` failed.\n${result.stderr}`);
}

/**
 * What `historyRows` shows of the app `name`: its deployments, the id of the
 * active one, and the build info of each that has it, by deployment id. `app`
 * is what `apps get` said of it.
 */
export function readHistory(name: string) {
  const app = readJson(["apps", "get", name, "-o", "json"]) as AppInfo;
  // The CLI may print nothing at all for an empty list.
  const listed = readJson(
    ["apps", "list-deployments", name, "-o", "json"],
    "[]",
  ) as Deployment[] | null;
  const deployments = listed ?? [];
  const builds = new Map<string, BuildInfo>();
  // The active deployment may have dropped out of the history, and its build
  // hash still says what else runs its build.
  const active = app.active_deployment as Deployment | undefined;
  const dropped =
    active &&
    !deployments.some((each) => each.deployment_id === active.deployment_id);
  for (const deployment of dropped ? [...deployments, active] : deployments) {
    const build = readBuildInfo(deployment);
    if (build) builds.set(deployment.deployment_id, build);
  }
  return {
    app,
    deployments,
    activeId: app.active_deployment?.deployment_id,
    builds,
  };
}
