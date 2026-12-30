/**
 * What the stand-in Databricks CLI answers from. Deployments have the shape the
 * platform returns. Every id, user and host here is made up.
 */
export const USER = "ada@example.test";
export const SERVICE_PRINCIPAL = "11111111-2222-3333-4444-555555555555";

/** The workspace folder `deploy:app` uploads one app to. */
export const appFolder = (app: string) =>
  `/Workspace/Users/${USER}/databricks-apps-monorepo/${app}`;

/** The file the marks of one app are kept in, beside the app's folder. */
export const marksPath = (app: string) => `${appFolder(app)}.marks.json`;

/** The folder the platform keeps the source of one deployment in. */
export const snapshotFolder = (deploymentId: string) =>
  `/Workspace/Users/${SERVICE_PRINCIPAL}/src/${deploymentId}`;

/** The app URL the stand-in reports, which no command may print. */
export const appUrl = (app: string) =>
  `https://${app}-1234567890123456.example.databricksapps.com`;

/** The profile the tests pass, which no command may print. */
export const PROFILE = "orchard-profile";

/** What a CLI might say that identifies the workspace and who is using it. */
export const said = `${USER} at ${appUrl("sample-app")}, ${SERVICE_PRINCIPAL}, profile ${PROFILE}\n`;

/**
 * Deployment ids of the shapes the platform uses. Redaction would take out B
 * and C.
 */
export const A = "01f0aaaa0000000000000000000000a1";
export const B = "00000000-aaaa-bbbb-cccc-0000000000b2";
export const C = "123456789012345678";

export interface Deployment {
  deployment_id: string;
  create_time: string;
  update_time: string;
  creator: string;
  mode: string;
  /** What was deployed from: the app's folder, or another's snapshot folder. */
  source_code_path: string;
  /** The deployment's own snapshot folder. */
  deployment_artifacts: { source_code_path: string };
  status: { state: string; message?: string };
}

/**
 * One deployment of `app`. It is an original build, or with `copies` a rollback
 * deployment of that deployment id.
 */
export function deployment(
  app: string,
  id: string,
  createTime: string,
  { copies, state = "SUCCEEDED" }: { copies?: string; state?: string } = {},
): Deployment {
  return {
    deployment_id: id,
    create_time: createTime,
    update_time: createTime,
    creator: USER,
    mode: "SNAPSHOT",
    source_code_path: copies ? snapshotFolder(copies) : appFolder(app),
    deployment_artifacts: { source_code_path: snapshotFolder(id) },
    status: { state },
  };
}

export interface FixtureApp {
  /** `STOPPED` for an app the platform has stopped. Default `ACTIVE`. */
  computeState?: string;
  /**
   * Default `RUNNING` with compute active and an active deployment, else
   * `UNAVAILABLE`.
   */
  appState?: string;
  activeDeploymentId?: string;
  /** `list-deployments` returns these in this order, and new ones at the end. */
  deployments?: Deployment[];
  /** What `apps logs` prints. */
  logs?: string;
  /**
   * Makes `apps deploy` fail with this message. It leaves a `FAILED`
   * deployment in the history and the active one as it was.
   */
  deployError?: string;
}

export interface Fixture {
  apps: Record<string, FixtureApp>;
  /** Workspace files: path to content. */
  files?: Record<string, string>;
  /**
   * Answers that replace the stand-in's own, keyed by the first two words of
   * the command, such as `apps list`. Nothing else is done for that command.
   */
  answers?: Record<
    string,
    { status?: number; stdout?: string; stderr?: string }
  >;
}
