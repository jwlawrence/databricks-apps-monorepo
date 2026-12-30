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
 * snapshot. Any other failure to read it stops the command. A file that is not
 * build info is `"damaged"`: read as "no build info", it would hide a build
 * that is marked bad by its hash.
 */
export function readBuildInfo(
  deployment: Deployment,
): BuildInfo | "damaged" | undefined {
  const snapshot = deployment.deployment_artifacts?.source_code_path;
  if (!snapshot) return undefined;
  const text = readWorkspaceFile(`${snapshot}/${BUILD_INFO_FILE}`);
  return text === undefined ? undefined : (parseBuildInfo(text) ?? "damaged");
}

/** What is said of each deployment whose build info is damaged. */
const damagedNotes = (damaged: ReadonlySet<string>) =>
  [...damaged].map(
    // An id is printed as it is, where `fail` would redact it.
    (id) =>
      `The ${BUILD_INFO_FILE} of deployment ${shownId(id)} cannot be read: it is not a build info file. Whether that build is marked bad cannot be told.`,
  );

/**
 * Says which builds cannot be told good from bad, for a command that only
 * reads.
 */
export function warnOfDamaged(damaged: ReadonlySet<string>): void {
  for (const note of damagedNotes(damaged)) console.error(note);
}

/**
 * Stops a command that marks or deploys where any build info is damaged,
 * before it changes anything.
 */
export function stopIfDamaged(damaged: ReadonlySet<string>, app: string): void {
  if (damaged.size === 0) return;
  warnOfDamaged(damaged);
  console.error(
    `Nothing was changed. \`pnpm run rollback:app ${app} --list\` still shows the history, and \`pnpm run deploy:app ${app}\` from a good commit still deploys.`,
  );
  process.exit(1);
}

/**
 * What `historyRows` shows of the app `name`: its deployments, the id of the
 * active one, the build info of each that has it, by deployment id, and the
 * ids of those whose build info is damaged. `app` is what `apps get` said of
 * it.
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
  const damaged = new Set<string>();
  // The active deployment may have dropped out of the history, and its build
  // hash still says what else runs its build.
  const active = activeOf(app);
  const dropped =
    active &&
    !deployments.some((each) => each.deployment_id === active.deployment_id);
  for (const deployment of dropped ? [...deployments, active] : deployments) {
    const build = readBuildInfo(deployment);
    if (build === "damaged") damaged.add(deployment.deployment_id);
    else if (build) builds.set(deployment.deployment_id, build);
  }
  return {
    app,
    deployments,
    activeId: app.active_deployment?.deployment_id,
    builds,
    damaged,
  };
}
