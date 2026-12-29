/** The decisions behind `deploy-app.ts` that need no workspace. */

/** The workspace folder that holds `folder`. */
export const parentOf = (folder: string) =>
  folder.slice(0, folder.lastIndexOf("/"));

/**
 * The folder one app is uploaded to. It is deleted before each upload, so both
 * parts are checked to be a single, ordinary path segment.
 */
export function workspaceAppPath(userName: string, appName: string): string {
  for (const part of [userName, appName]) {
    if (!part || part.includes("/") || part === "." || part === "..") {
      throw new Error(
        "Refusing to build a workspace path from an empty or malformed name.",
      );
    }
  }
  return `/Workspace/Users/${userName}/databricks-apps-monorepo/${appName}`;
}

/**
 * The fields of a deployment that are read, of `databricks apps
 * list-deployments -o json` and of the active one in `apps get`.
 */
export interface Deployment {
  deployment_id: string;
  create_time?: string;
  update_time?: string;
  /** What was deployed from: the app's folder, or another's snapshot folder. */
  source_code_path?: string;
  /** The deployment's own snapshot folder. */
  deployment_artifacts?: { source_code_path?: string };
  status?: { state?: string; message?: string };
}

/** The fields of `databricks apps get -o json` that are read. */
export interface AppInfo {
  app_status?: { state?: string; message?: string };
  compute_status?: { state?: string; message?: string };
  active_deployment?: Partial<Deployment>;
}

/** An app's active deployment, if it has one with an id. */
export function activeOf({
  active_deployment: active,
}: AppInfo): Deployment | undefined {
  const id = active?.deployment_id;
  return id === undefined ? undefined : { ...active, deployment_id: id };
}

/**
 * What is safe to print about an app: no URL, user or path. It counts as
 * running only if the deployment just made is the active one, so that an older
 * deployment left running by a failed one does not pass.
 */
export function deploymentReport(
  app: AppInfo,
  deploymentId: string | undefined,
) {
  const active = app.active_deployment;
  const report = {
    appState: app.app_status?.state,
    computeState: app.compute_status?.state,
    deploymentState: active?.status?.state,
    deploymentId: active?.deployment_id,
    updateTime: active?.update_time,
  };
  return {
    running:
      deploymentId !== undefined &&
      report.deploymentId === deploymentId &&
      report.deploymentState === "SUCCEEDED" &&
      report.appState === "RUNNING" &&
      report.computeState === "ACTIVE",
    ...report,
  };
}

/**
 * A package's version after an `@`, as in `zod@4.3.6` or `react@18.x`, which
 * has the shape of an email address's domain. Four numbers are an IP address.
 */
const VERSION = /^\d+\.(\d+|x)(\.(\d+|x))?(-[\w.-]+)?$/i;

/** The profile name where it stands alone, not inside another word. */
function profileToken(profile: string): RegExp {
  const literal = profile.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(?<![\\w-])${literal}(?![\\w-])`, "g");
}

/** Takes what identifies the workspace or its user out of CLI output. */
export function redact(text: string, profile: string | undefined): string {
  return (profile ? text.replace(profileToken(profile), "<profile>") : text)
    .replace(/https?:\/\/[^\s"']*databricks[^\s"']*/gi, "<url>")
    .replace(/\/Workspace\/Users\/[^/\s"']+/g, "/Workspace/Users/<user>")
    .replace(/[\w.+-]+@([\w-]+(?:\.[\w-]+)+)/g, (match, domain: string) =>
      VERSION.test(domain) ? match : "<user>",
    )
    .replace(
      /[\w-]+(\.[\w-]+)*\.(databricks\.com|databricksapps\.com)/gi,
      "<host>",
    )
    .replace(/\b[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}\b/gi, "<id>")
    .replace(/\b\d{12,}\b/g, "<id>");
}

/**
 * A deployment id as it may be printed. Ids are printed as they are, because
 * `redact` takes out UUIDs and long numbers, which an id may be. Only letters,
 * digits, `_` and `-` get through, so no path, URL, host or email address does.
 */
export const shownId = (id: string) => (/^[\w-]+$/.test(id) ? id : "<id>");

/** An app's active deployment, as far as it can be read. */
export function activeDeployment(app: AppInfo | undefined) {
  const active = app?.active_deployment;
  return {
    deploymentId: active?.deployment_id,
    updateTime: active?.update_time,
  };
}

/**
 * Whether an app's active deployment is the same after as before. An app that
 * is missing or has no active deployment proves nothing, so it does not count.
 */
export function compareDeployment(
  before: AppInfo | undefined,
  after: AppInfo | undefined,
) {
  const was = activeDeployment(before);
  const is = activeDeployment(after);
  return {
    unchanged:
      was.deploymentId !== undefined &&
      was.updateTime !== undefined &&
      was.deploymentId === is.deploymentId &&
      was.updateTime === is.updateTime,
    before: was,
    after: is,
  };
}
