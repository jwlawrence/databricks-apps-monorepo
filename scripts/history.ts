/** Reads an app's deployment history from the workspace. It changes nothing. */
import {
  BUILD_INFO_FILE,
  type BuildInfo,
  parseBuildInfo,
} from "./build-info.ts";
import { readJson, readWorkspaceFile } from "./cli.ts";
import { type AppInfo, activeOf, type Deployment, shownId } from "./deploy.ts";

/**
 * The `build-info.json` in a deployment's own snapshot folder. There is none
 * for a build from before the file was written, or for a deployment without a
 * snapshot. Any other failure to read it stops the command, and so does a file
 * that is not build info.
 */
export function readBuildInfo(deployment: Deployment): BuildInfo | undefined {
  const snapshot = deployment.deployment_artifacts?.source_code_path;
  if (!snapshot) return undefined;
  const text = readWorkspaceFile(`${snapshot}/${BUILD_INFO_FILE}`);
  if (text === undefined) return undefined;
  const build = parseBuildInfo(text);
  if (build) return build;
  // Read as "no build info", a damaged file would hide a build that is marked
  // bad by its hash. An id is printed as it is, where `fail` would redact it.
  console.error(
    `The ${BUILD_INFO_FILE} of deployment ${shownId(deployment.deployment_id)} cannot be read: it is not a build info file. Whether that build is marked bad cannot be told, so nothing was changed.`,
  );
  process.exit(1);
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
  const active = activeOf(app);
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
