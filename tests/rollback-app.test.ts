/**
 * `pnpm run rollback:app`: the command run as a process against a stand-in
 * Databricks CLI, and the decisions behind it that need no workspace.
 */
import { afterEach, describe, expect, it } from "vitest";
import { parseBuildInfo } from "../scripts/build-info.ts";
import { shownId } from "../scripts/deploy.ts";
import { waitUntilSettled } from "../scripts/deploy-folder.ts";
import {
  afterFailedDeploy,
  chooseNamed,
  chooseRollback,
  formatHistory,
  historyRows,
  planNamed,
  planRollback,
  traceOrigin,
} from "../scripts/rollback.ts";
import {
  A,
  appFolder,
  appUrl,
  B,
  C,
  deployment,
  type Fixture,
  marksPath,
  PROFILE,
  said,
  snapshotFolder,
  standIn,
  USER,
} from "./stand-in/harness.ts";
import { expectSafe, rowsOf } from "./stand-in/output.ts";

const APP = "sample-app";

// Made-up like A, B and C. Redaction would take out B and C, so the history must
// not put ids through it.
const D = "01f0aaaa0000000000000000000000d4";

const at = (day: number) => `2026-01-0${day}T10:00:00Z`;
const COMMIT = "0123456789abcdef0123456789abcdef01234567";
/** Each build has its own; the same hash would make two of them one build. */
const HASHES: Record<string, string> = {
  [A]: "a".repeat(64),
  [B]: "b".repeat(64),
};
const buildInfo = (
  id: string,
  commit = COMMIT,
  dirty = false,
  buildHash = HASHES[id] ?? "f".repeat(64),
) => ({
  [`${snapshotFolder(id)}/build-info.json`]: JSON.stringify({
    commit,
    dirty,
    buildHash,
    builtAt: at(1),
  }),
});

describe("rollback:app --list against the stand-in CLI", () => {
  let project: ReturnType<typeof standIn> | undefined;
  afterEach(() => project?.cleanup());

  const run = (fixture: Fixture, ...args: string[]) => {
    project = standIn(fixture);
    return { project, ...project.run("rollback-app", ...args) };
  };
  const list = (fixture: Fixture) =>
    run(fixture, APP, "--list", "--profile", PROFILE);
  const app = (over: Fixture["apps"][string] = {}): Fixture => ({
    apps: {
      [APP]: {
        activeDeploymentId: C,
        deployments: [
          // Not in the order they were made.
          deployment(APP, B, at(2), { copies: A }),
          deployment(APP, A, at(1)),
          deployment(APP, C, at(3), { copies: B }),
          deployment(APP, D, at(4), { state: "FAILED" }),
        ],
        ...over,
      },
    },
    files: { ...buildInfo(A), ...buildInfo(B), ...buildInfo(D, COMMIT, true) },
  });
  it("prints every deployment, newest first, with what it copied", () => {
    const { project, status, stdout, output } = list(app());

    expect(rowsOf(stdout)).toEqual([
      ["ID", "CREATED", "COMMIT", "BAD", "STATE", "ACTIVE", "ROLLBACK OF"],
      [D, at(4), "0123456789ab (dirty)", "", "FAILED", "", ""],
      // C has no build-info.json, and copies a copy of A.
      [C, at(3), "commit unknown", "", "SUCCEEDED", "active", A],
      [B, at(2), "0123456789ab", "", "SUCCEEDED", "", A],
      [A, at(1), "0123456789ab", "", "SUCCEEDED", "", ""],
    ]);
    expect(status).toBe(0);
    expectSafe(output, project.home);
  });

  it("only reads: the app, its history, each snapshot and the marks", () => {
    const { project } = list(app());

    const exported = (id: string) => [
      "workspace",
      "export",
      `${snapshotFolder(id)}/build-info.json`,
      "-o",
      "text",
    ];
    expect(project.calls()).toEqual([
      ["apps", "get", APP, "-o", "json"],
      ["apps", "list-deployments", APP, "-o", "json"],
      exported(B),
      exported(A),
      exported(C),
      exported(D),
      ["current-user", "me", "-o", "json"],
      ["workspace", "export", marksPath(APP), "-o", "text"],
    ]);
  });

  it.each([B, C])("keeps the id %s readable as the origin", (origin) => {
    const { stdout } = list(
      app({
        deployments: [deployment(APP, A, at(2), { copies: origin })],
      }),
    );
    // The origin has dropped out of the history, and is still named.
    expect(rowsOf(stdout)[1]).toEqual([
      A,
      at(2),
      "0123456789ab",
      "",
      "SUCCEEDED",
      "",
      origin,
    ]);
  });

  it("names nothing from a source path that is not a snapshot folder", () => {
    const other = deployment(APP, A, at(1));
    other.source_code_path = `/Workspace/Users/${USER}/src/scratch`;
    const { project, output } = list(app({ deployments: [other] }));

    expect(output).not.toContain("scratch");
    expectSafe(output, project.home);
  });

  it("says so when the app has never been deployed", () => {
    const { status, stdout } = list(app({ deployments: [] }));
    expect(stdout).toBe("sample-app has no deployments.\n");
    expect(status).toBe(0);
  });

  it("takes no output from list-deployments for an empty history", () => {
    const { status, stdout } = list({
      ...app(),
      answers: { "apps list-deployments": { stdout: "" } },
    });
    expect(stdout).toBe("sample-app has no deployments.\n");
    expect(status).toBe(0);
  });

  it.each(["apps get", "apps list-deployments", "workspace export"])(
    "fails, without naming the workspace, when %s fails",
    (command) => {
      const { project, status, stdout, output } = list({
        ...app(),
        answers: { [command]: { status: 1, stderr: said } },
      });
      expect(status).toBe(1);
      expect(output).toContain(`\`databricks ${command}\` failed.`);
      expect(output).toContain("<user> at <url>");
      expect(stdout).toBe("");
      expectSafe(output, project.home);
    },
  );

  it.each(["apps get", "apps list-deployments"])(
    "does not quote what %s printed when it is not JSON",
    (command) => {
      const { status, stderr } = list({
        ...app(),
        answers: { [command]: { stdout: `${appFolder(APP)} oops` } },
      });
      expect(status).toBe(1);
      expect(stderr).toBe(`\`databricks ${command}\` did not print JSON.\n`);
    },
  );

  it.each([
    [[]],
    [["no-such-app"]],
    [["no-such-app", "--list"]],
    [[APP, "--no-such"]],
    [[APP, "--to"]],
    [[APP, "--force"]],
    [[APP, "another"]],
  ])("prints usage for %j and calls nothing", (args: string[]) => {
    const { project, status, output } = run(app(), ...args);
    expect(status).toBe(1);
    expect(output).toContain(
      "Usage: pnpm run rollback:app <name> [--to <deployment-id>] [--no-mark] [--list] [--force] [--profile <profile>]",
    );
    expect(project.calls()).toEqual([]);
    expectSafe(output, project.home);
  });
});

describe("rollback:app against the stand-in CLI", () => {
  const OTHER = "other-app";
  const marksFile = marksPath(APP);

  let project: ReturnType<typeof standIn> | undefined;
  afterEach(() => project?.cleanup());

  /** A, B and C are original builds, made in that order, and C is active. */
  const fixture = (
    over: Fixture["apps"][string] = {},
    rest: Partial<Fixture> = {},
  ): Fixture => ({
    apps: {
      [APP]: {
        activeDeploymentId: C,
        deployments: [
          deployment(APP, A, at(1)),
          deployment(APP, B, at(2)),
          deployment(APP, C, at(3)),
        ],
        ...over,
      },
      [OTHER]: {
        activeDeploymentId: D,
        deployments: [deployment(OTHER, D, at(4))],
      },
    },
    files: { ...buildInfo(B), ...buildInfo(C) },
    ...rest,
  });
  const start = (state: Fixture) => {
    project = standIn(state);
    return project;
  };
  const rollBack = (...args: string[]) => {
    const made = project as ReturnType<typeof standIn>;
    return made.run("rollback-app", APP, "--profile", PROFILE, ...args);
  };
  /** The snapshot folder of each deploy made so far. */
  const deployed = () =>
    project
      ?.calls()
      .filter((call) => call[1] === "deploy")
      .map((call) => call[call.indexOf("--source-code-path") + 1]);
  const marks = () => {
    const text = project?.state().files?.[marksFile];
    return text === undefined ? undefined : JSON.parse(text).marks;
  };
  /** The origins marked in the workspace. */
  const marked = () =>
    marks()?.map((mark: { originId: string }) => mark.originId);
  const changes = () =>
    project
      ?.commands()
      .filter((command) =>
        ["workspace import", "apps start", "apps deploy"].includes(command),
      );

  it("deploys the snapshot of the build before, and marks the one left", () => {
    const made = start(fixture());
    const { status, stdout, output } = rollBack();

    expect(status).toBe(0);
    expect(deployed()).toEqual([snapshotFolder(B)]);
    expect(marked()).toEqual([C]);
    expect(changes()).toEqual(["workspace import", "apps deploy"]);
    expect(stdout).toContain(
      `${APP} now runs the build of deployment ${B}, commit 0123456789ab.`,
    );
    expect(stdout).toContain(`Marked the build of deployment ${C} bad.`);
    expect(stdout).toContain("`main` is unchanged");
    expectSafe(output, made.home);
  });

  it("records the commit and build hash with the mark", () => {
    const made = start(fixture());
    rollBack();
    const [mark] = JSON.parse(made.state().files?.[marksFile] ?? "").marks;
    expect(mark).toMatchObject({
      originId: C,
      commit: COMMIT,
      buildHash: "f".repeat(64),
    });
  });

  it("names no other app and leaves it as it was", () => {
    const made = start(fixture());
    const before = made.state().apps[OTHER];
    rollBack();
    expect(made.calls().flat().join("\n")).not.toContain(OTHER);
    expect(made.state().apps[OTHER]).toEqual(before);
  });

  it("goes from C to B, and then from B to A", () => {
    start(fixture());
    expect(rollBack().status).toBe(0);
    const second = rollBack();

    expect(second.status).toBe(0);
    expect(deployed()).toEqual([snapshotFolder(B), snapshotFolder(A)]);
    expect(marked()).toEqual([C, B]);
    expect(second.stdout).toContain(
      `${APP} now runs the build of deployment ${A}, commit unknown.`,
    );
  });

  it("marks nothing with --no-mark", () => {
    start(fixture());
    const { status, stdout } = rollBack("--no-mark");
    expect(status).toBe(0);
    expect(deployed()).toEqual([snapshotFolder(B)]);
    expect(marked()).toBeUndefined();
    expect(stdout).not.toContain("Marked");
  });

  it("starts a stopped app before it deploys", () => {
    start(fixture({ computeState: "STOPPED" }));
    expect(rollBack().status).toBe(0);
    expect(changes()).toEqual([
      "workspace import",
      "apps start",
      "apps deploy",
    ]);
  });

  const noTarget: [string, Fixture][] = [
    ["a history of one", fixture({ deployments: [deployment(APP, C, at(3))] })],
    [
      "all else marked bad or failed",
      fixture(
        {
          computeState: "STOPPED",
          deployments: [
            deployment(APP, A, at(1)),
            deployment(APP, B, at(2), { state: "FAILED" }),
            deployment(APP, C, at(3)),
          ],
        },
        {
          files: {
            [marksFile]: JSON.stringify({
              version: 1,
              marks: [{ originId: A, markedAt: at(1) }],
            }),
          },
        },
      ),
    ],
  ];
  it.each(noTarget)("changes nothing with %s", (_, state) => {
    const made = start(state);
    const { status, stderr, output } = rollBack();

    expect(status).toBe(1);
    expect(stderr).toContain("no build to roll back to");
    expect(stderr).toContain(
      `Check out a good commit and run \`pnpm run deploy:app ${APP}\``,
    );
    expect(changes()).toEqual([]);
    expectSafe(output, made.home);
  });

  // B's build is marked bad by its hash, under an origin the history has
  // lost. Read as "no build info", B would pass for a good build.
  const withDamaged = (damaged: string) =>
    fixture(
      {},
      {
        files: {
          ...buildInfo(C),
          [`${snapshotFolder(B)}/build-info.json`]: damaged,
          [marksFile]: JSON.stringify({
            version: 1,
            marks: [{ originId: D, buildHash: HASHES[B], markedAt: at(5) }],
          }),
        },
      },
    );

  it("lists a build whose build info is damaged as unknown, not as good", () => {
    const made = start(withDamaged('{"commit": "0123'));

    const { status, stdout, output } = rollBack("--list");

    expect(status).toBe(0);
    const [headings, ...rows] = rowsOf(stdout);
    const column = headings.indexOf("BAD");
    expect(
      Object.fromEntries(rows.map((row) => [row[0], row[column]])),
    ).toMatchObject({ [B]: "unknown", [C]: "" });
    expect(output).toContain(`build-info.json of deployment ${B}`);
    expect(output).toContain("cannot be read");
    expect(changes()).toEqual([]);
    expectSafe(output, made.home);
  });

  it.each([
    ["plain", [], '{"commit": "0123'],
    ["--to", ["--to", B], '{"commit": "0123'],
    [
      "plain, with no hash",
      [],
      JSON.stringify({
        commit: COMMIT,
        dirty: false,
        buildHash: "",
        builtAt: at(1),
      }),
    ],
  ])(
    "stops when a snapshot's build info is damaged (%s)",
    (_, args, damaged) => {
      const made = start(withDamaged(damaged));
      const { status, output } = rollBack(...args);
      expect(status).toBe(1);
      expect(output).toContain(`build-info.json of deployment ${B}`);
      expect(output).toContain("cannot be read");
      expect(changes()).toEqual([]);
      expectSafe(output, made.home);
    },
  );

  it("deploys nothing when the marks file cannot be read", () => {
    const made = start(fixture({}, { files: { [marksFile]: "{ oops" } }));
    const { status, output } = rollBack();
    expect(status).toBe(1);
    expect(output).toContain("cannot be read");
    expect(changes()).toEqual([]);
    expectSafe(output, made.home);
  });

  /** A, then the same build deployed twice by `deploy:app`, as B and C. */
  const builtTwice = (files: Record<string, string> = {}) =>
    fixture(
      {},
      {
        files: {
          ...buildInfo(B, COMMIT, false, "f".repeat(64)),
          ...buildInfo(C),
          ...files,
        },
      },
    );

  it("passes over another deployment of the build it leaves", () => {
    const made = start(builtTwice());
    const { status, stdout } = rollBack();

    expect(status).toBe(0);
    expect(deployed()).toEqual([snapshotFolder(A)]);
    expect(marked()).toEqual([C]);
    const rows = rowsOf(made.run("rollback-app", APP, "--list").stdout);
    expect(rows.filter((row) => row[3] === "bad").map((row) => row[0])).toEqual(
      [C, B],
    );
    expect(stdout).toContain(`now runs the build of deployment ${A},`);
  });

  it("refuses --to another deployment of the running build", () => {
    start(builtTwice());
    const { status, stderr } = rollBack("--to", B, "--force");

    expect(status).toBe(1);
    expect(stderr).toContain(`already has the build of deployment ${B}.`);
    expect(changes()).toEqual([]);
  });

  it("still knows a bad build once the mark's deployment has gone", () => {
    const made = start(
      fixture(
        {
          deployments: [
            deployment(APP, B, at(2), { copies: "gone" }),
            deployment(APP, C, at(3)),
          ],
        },
        {
          files: {
            ...buildInfo(B),
            [marksFile]: JSON.stringify({
              version: 1,
              marks: [{ originId: A, buildHash: HASHES[B], markedAt: at(1) }],
            }),
          },
        },
      ),
    );
    expect(rollBack().stderr).toContain("no build to roll back to");
    expect(rollBack("--to", B).stderr).toContain("is marked bad");
    expect(changes()).toEqual([]);
    const rows = rowsOf(made.run("rollback-app", APP, "--list").stdout);
    expect(rows[2].slice(0, 1)).toEqual([B]);
    expect(rows[2][3]).toBe("bad");
  });

  it("knows the build it leaves when the history no longer has it", () => {
    const gone = deployment(APP, D, at(9));
    start(
      fixture(
        {},
        {
          files: {
            ...buildInfo(B),
            ...buildInfo(C),
            ...buildInfo(D, COMMIT, false, "f".repeat(64)),
          },
          answers: {
            "apps get": {
              stdout: JSON.stringify({
                app_status: { state: "RUNNING" },
                compute_status: { state: "ACTIVE" },
                active_deployment: gone,
              }),
            },
          },
        },
      ),
    );
    rollBack();
    expect(deployed()).toEqual([snapshotFolder(B)]);
    expect(marks()).toMatchObject([{ originId: D, buildHash: "f".repeat(64) }]);
  });

  it("deploys an older build that is named with --to", () => {
    const made = start(fixture());
    const { status, stdout, output } = rollBack("--to", A);

    expect(status).toBe(0);
    expect(deployed()).toEqual([snapshotFolder(A)]);
    expect(marked()).toEqual([C]);
    expect(stdout).toContain(`${APP} now runs the build of deployment ${A},`);
    expectSafe(output, made.home);
  });

  it("deploys a build made after the active one", () => {
    // B was deployed again, so C is newer than the build that is running.
    start(
      fixture({
        activeDeploymentId: D,
        deployments: [
          deployment(APP, B, at(2)),
          deployment(APP, C, at(3)),
          deployment(APP, D, at(4), { copies: B }),
        ],
      }),
    );
    expect(rollBack("--to", C).status).toBe(0);
    expect(deployed()).toEqual([snapshotFolder(C)]);
    expect(marked()).toEqual([B]);
  });

  it("goes to the origin's build by a rollback deployment's id", () => {
    start(
      fixture({
        deployments: [
          deployment(APP, A, at(1)),
          deployment(APP, B, at(2), { copies: A }),
          deployment(APP, C, at(3)),
        ],
      }),
    );
    const { status, stdout } = rollBack("--to", B);

    expect(status).toBe(0);
    // Its own snapshot, which is a copy of A's.
    expect(deployed()).toEqual([snapshotFolder(B)]);
    expect(stdout).toContain(`${APP} now runs the build of deployment ${A},`);
  });

  /** C is active, A is older and marked bad, and B failed. */
  const withBadAndFailed = () =>
    fixture(
      {
        computeState: "STOPPED",
        deployments: [
          deployment(APP, A, at(1)),
          deployment(APP, B, at(2), { state: "FAILED" }),
          deployment(APP, C, at(3)),
        ],
      },
      {
        files: {
          [marksFile]: JSON.stringify({
            version: 1,
            marks: [{ originId: A, markedAt: at(1) }],
          }),
        },
      },
    );

  const bad = `The build of deployment ${A} is marked bad. Add --force`;
  // B and C are ids that redaction would take out.
  const failed = `Deployment ${B} did not succeed`;
  const running = `already has the build of deployment ${C}.`;
  const unknown = "That id is not in the history";
  it.each([
    ["a bad build", [A], bad],
    ["a failed deployment", [B], failed],
    ["a failed deployment, forced", [B, "--force"], failed],
    ["the active deployment", [C], running],
    ["the active deployment, forced", [C, "--force"], running],
    // What was typed is not repeated: it could be anything.
    ["an id that is not in the history", [PROFILE, "--force"], unknown],
  ])("refuses %s and changes nothing", (_, args, message) => {
    const made = start(withBadAndFailed());
    const before = rollBack("--list").stdout;
    const marksBefore = made.state().files?.[marksFile];
    const { status, stderr, output } = rollBack("--to", ...args);

    expect(status).toBe(1);
    expect(stderr).toContain(message);
    expect(stderr).toContain("Nothing was changed.");
    expect(changes()).toEqual([]);
    expect(made.state().files?.[marksFile]).toBe(marksBefore);
    expect(rollBack("--list").stdout).toBe(before);
    expectSafe(output, made.home);
  });

  it("deploys a bad build with --force, and leaves its mark", () => {
    const made = start(withBadAndFailed());
    const { status, output } = rollBack("--to", A, "--force");

    expect(status).toBe(0);
    expect(changes()).toEqual([
      "workspace import",
      "apps start",
      "apps deploy",
    ]);
    expect(deployed()).toEqual([snapshotFolder(A)]);
    expect(marked()).toEqual([A, C]);
    expectSafe(output, made.home);
  });

  it("marks nothing with --to and --no-mark", () => {
    start(fixture());
    expect(rollBack("--to", A, "--no-mark").status).toBe(0);
    expect(deployed()).toEqual([snapshotFolder(A)]);
    expect(marked()).toBeUndefined();
  });

  it("keeps the mark, and prints the logs, when the deploy fails", () => {
    const made = start(
      fixture({ deployError: said, logs: `crashed: ${said}` }),
    );
    const { status, stdout, stderr, output } = rollBack();

    expect(status).toBe(1);
    expect(marked()).toEqual([C]);
    expect(stderr).toContain("crashed: <user> at <url>");
    expect(stderr).toContain(`${APP} is NOT running this deployment.`);
    expect(stdout).not.toContain("now runs");
    expectSafe(output, made.home);
  });

  it.each([
    ["the new deployment is not the active one", '{"deployment_id":"x"}'],
    ["the deploy did not print JSON", appFolder(APP)],
  ])("fails, with the logs, when %s", (_, printed) => {
    const made = start(
      fixture(
        { logs: "crashed\n" },
        { answers: { "apps deploy": { stdout: printed } } },
      ),
    );
    const { status, stderr, output } = rollBack();

    expect(status).toBe(1);
    expect(stderr).toContain("crashed");
    expect(stderr).toContain("NOT running");
    expectSafe(output, made.home);
  });

  it.each(["workspace import", "apps start"])(
    "does not deploy when %s fails",
    (command) => {
      const made = start(
        fixture(
          { computeState: "STOPPED" },
          { answers: { [command]: { status: 1, stderr: said } } },
        ),
      );
      const { status, output } = rollBack();
      expect(status).toBe(1);
      expect(deployed()).toEqual([]);
      expectSafe(output, made.home);
    },
  );
});

describe("rollback:app after a failed deploy, against the stand-in CLI", () => {
  const marksFile = marksPath(APP);
  // An id that redaction would take out, for the build that failed.
  const F = B;
  const FAILED_COMMIT = "fedcba9876543210fedcba9876543210fedcba98";
  const failedBuild = {
    [`${snapshotFolder(F)}/build-info.json`]: JSON.stringify({
      commit: FAILED_COMMIT,
      dirty: false,
      buildHash: "e".repeat(64),
      builtAt: at(3),
    }),
  };

  let project: ReturnType<typeof standIn> | undefined;
  afterEach(() => project?.cleanup());

  /** A and D ran, D is active, and F, made after them, failed. */
  const fixture = (over: Fixture["apps"][string] = {}): Fixture => ({
    apps: {
      [APP]: {
        activeDeploymentId: D,
        deployments: [
          deployment(APP, A, at(1)),
          deployment(APP, D, at(2)),
          deployment(APP, F, at(3), { state: "FAILED" }),
        ],
        ...over,
      },
    },
    files: { ...buildInfo(A), ...buildInfo(D), ...failedBuild },
  });
  const start = (state: Fixture) => {
    project = standIn(state);
    return project;
  };
  const rollBack = (...args: string[]) => {
    const made = project as ReturnType<typeof standIn>;
    return made.run("rollback-app", APP, "--profile", PROFILE, ...args);
  };
  const marks = () => {
    const text = project?.state().files?.[marksFile];
    return text === undefined ? undefined : JSON.parse(text).marks;
  };
  const marked = () =>
    marks()?.map((mark: { originId: string }) => mark.originId);
  /** The snapshot folder of each deploy made so far. */
  const deployed = () =>
    project
      ?.calls()
      .filter((call) => call[1] === "deploy")
      .map((call) => call[call.indexOf("--source-code-path") + 1]);
  const changes = () =>
    project
      ?.commands()
      .filter((command) =>
        ["workspace import", "apps start", "apps deploy"].includes(command),
      );

  it("marks the failed build and deploys nothing while the app runs", () => {
    const made = start(fixture());
    const { status, stdout, output } = rollBack();

    expect(status).toBe(0);
    expect(changes()).toEqual(["workspace import"]);
    expect(marked()).toEqual([F]);
    expect(stdout).toContain(`Marked the build of deployment ${F} bad.`);
    expect(stdout).toContain(
      `${APP} is still running the build of deployment ${D}. Nothing was deployed.`,
    );
    expect(stdout).toContain("`main` is unchanged");
    expectSafe(output, made.home);
  });

  it("redeploys the active build of an app that is stopped", () => {
    const made = start(fixture({ computeState: "STOPPED" }));
    const { status, stdout, output } = rollBack();

    expect(status).toBe(0);
    expect(changes()).toEqual([
      "workspace import",
      "apps start",
      "apps deploy",
    ]);
    expect(deployed()).toEqual([snapshotFolder(D)]);
    expect(marked()).toEqual([F]);
    expect(stdout).toContain(`${APP} now runs the build of deployment ${D},`);
    expectSafe(output, made.home);
  });

  it("redeploys it when the app is not running, though compute is", () => {
    start(fixture({ appState: "CRASHED" }));
    expect(rollBack().status).toBe(0);
    expect(changes()).toEqual(["workspace import", "apps deploy"]);
    expect(deployed()).toEqual([snapshotFolder(D)]);
  });

  it("records the failed build's commit and hash with the mark", () => {
    start(fixture());
    rollBack();
    expect(marks()).toEqual([
      {
        originId: F,
        commit: FAILED_COMMIT,
        buildHash: "e".repeat(64),
        markedAt: expect.any(String),
      },
    ]);
  });

  it.each([
    ["while the app runs", "ACTIVE", []],
    ["when it redeploys", "STOPPED", [snapshotFolder(D)]],
  ])("marks nothing with --no-mark %s", (_, computeState, deploys) => {
    start(fixture({ computeState }));
    const { status, stdout } = rollBack("--no-mark");

    expect(status).toBe(0);
    expect(deployed()).toEqual(deploys);
    expect(marks()).toBeUndefined();
    expect(stdout).not.toContain("Marked");
  });

  it("deploys the build named with --to, and marks the failed one and the one left", () => {
    const made = start(fixture());
    const { status, stdout, output } = rollBack("--to", A);

    expect(status).toBe(0);
    expect(deployed()).toEqual([snapshotFolder(A)]);
    expect(marked()).toEqual([F, D]);
    expect(stdout).toContain(`Marked the build of deployment ${F} bad.`);
    expect(stdout).toContain(`Marked the build of deployment ${D} bad.`);
    expect(stdout).toContain(`${APP} now runs the build of deployment ${A},`);
    expectSafe(output, made.home);
  });

  it("marks nothing with --to and --no-mark", () => {
    start(fixture());
    expect(rollBack("--to", A, "--no-mark").status).toBe(0);
    expect(deployed()).toEqual([snapshotFolder(A)]);
    expect(marks()).toBeUndefined();
  });

  /** The fixture with the active build, D, marked bad already. */
  const activeMarked = (over: Fixture["apps"][string] = {}): Fixture => {
    const state = fixture(over);
    return {
      ...state,
      files: {
        ...state.files,
        [marksFile]: JSON.stringify({
          version: 1,
          marks: [{ originId: D, markedAt: at(5) }],
        }),
      },
    };
  };

  it("leaves an active build that is marked bad, for the build before it", () => {
    const made = start(activeMarked());
    const { status, stdout, output } = rollBack();

    expect(status).toBe(0);
    expect(deployed()).toEqual([snapshotFolder(A)]);
    expect(marked()).toEqual([F, D]);
    expect(stdout).toContain(`${APP} now runs the build of deployment ${A},`);
    expectSafe(output, made.home);
  });

  it("changes nothing when the active build is bad and no other is left", () => {
    start(
      activeMarked({
        deployments: [
          deployment(APP, D, at(2)),
          deployment(APP, F, at(3), { state: "FAILED" }),
        ],
      }),
    );
    const { status, stderr } = rollBack();

    expect(status).toBe(1);
    expect(stderr).toContain("has no build to roll back to");
    expect(changes()).toEqual([]);
    expect(marked()).toEqual([D]);
  });

  it.each([
    ["the active build", D, "already has the build"],
    ["the failed build", F, "did not succeed"],
  ])("still refuses --to %s and marks nothing", (_, id, message) => {
    start(fixture({ computeState: "STOPPED" }));
    const { status, stderr } = rollBack("--to", id);

    expect(status).toBe(1);
    expect(stderr).toContain(message);
    expect(changes()).toEqual([]);
  });

  it("rolls back as usual when only a redeploy of the active build failed", () => {
    const made = start(
      fixture({
        computeState: "STOPPED",
        deployments: [
          deployment(APP, A, at(1)),
          deployment(APP, D, at(2)),
          deployment(APP, F, at(3), { copies: D, state: "FAILED" }),
        ],
      }),
    );
    const { status, output } = rollBack();

    expect(status).toBe(0);
    expect(deployed()).toEqual([snapshotFolder(A)]);
    expect(marked()).toEqual([D]);
    expectSafe(output, made.home);
  });

  it("marks the active build when only a redeploy of the named one failed", () => {
    start(
      fixture({
        deployments: [
          deployment(APP, A, at(1)),
          deployment(APP, D, at(2)),
          deployment(APP, F, at(3), { copies: A, state: "FAILED" }),
        ],
      }),
    );
    expect(rollBack("--to", A).status).toBe(0);
    expect(deployed()).toEqual([snapshotFolder(A)]);
    expect(marked()).toEqual([D]);
  });

  it("tries the same build again after a rollback deploy failed", () => {
    start(
      fixture({
        deployError: "no room\n",
        deployments: [deployment(APP, A, at(1)), deployment(APP, D, at(2))],
      }),
    );
    expect(rollBack().status).toBe(1);
    const second = rollBack();

    expect(second.status).toBe(1);
    expect(second.stderr).toContain("NOT running");
    expect(deployed()).toEqual([snapshotFolder(A), snapshotFolder(A)]);
    expect(marked()).toEqual([D]);
  });

  it("marks nothing when the failed build is the active one again", () => {
    start({
      ...fixture(),
      files: {
        ...buildInfo(A),
        ...buildInfo(D),
        ...buildInfo(F, FAILED_COMMIT, false, "f".repeat(64)),
      },
    });
    const { status, stdout } = rollBack();

    expect(status).toBe(0);
    expect(marks()).toBeUndefined();
    expect(stdout).not.toContain("Marked");
  });

  it("does the same again on a second run", () => {
    start(fixture());
    expect(rollBack().status).toBe(0);
    expect(rollBack().status).toBe(0);
    expect(marked()).toEqual([F]);
    expect(deployed()).toEqual([]);
  });

  it("goes back as usual when the failed deployment is the older one", () => {
    start(
      fixture({
        deployments: [
          deployment(APP, A, at(1)),
          deployment(APP, F, at(2), { state: "FAILED" }),
          deployment(APP, D, at(3)),
        ],
      }),
    );
    expect(rollBack().status).toBe(0);
    expect(deployed()).toEqual([snapshotFolder(A)]);
    expect(marked()).toEqual([D]);
  });

  it("keeps the mark, and names nothing, when the redeploy fails", () => {
    const made = start(
      fixture({
        computeState: "STOPPED",
        deployError: said,
        logs: `crashed: ${said}`,
      }),
    );
    const { status, stdout, stderr, output } = rollBack();

    expect(status).toBe(1);
    expect(marked()).toEqual([F]);
    expect(stderr).toContain("crashed: <user> at <url>");
    expect(stderr).toContain(`${APP} is NOT running this deployment.`);
    expect(stdout).not.toContain("now runs");
    expectSafe(output, made.home);
  });

  it("changes nothing when the active deployment has no snapshot", () => {
    const active = deployment(APP, D, at(2));
    active.deployment_artifacts = {} as never;
    const made = start(
      fixture({
        computeState: "STOPPED",
        deployments: [
          deployment(APP, A, at(1)),
          active,
          deployment(APP, F, at(3), { state: "FAILED" }),
        ],
      }),
    );
    const { status, stderr, output } = rollBack();

    expect(status).toBe(1);
    expect(stderr).toContain(
      `Check out a good commit and run \`pnpm run deploy:app ${APP}\``,
    );
    expect(changes()).toEqual([]);
    expectSafe(output, made.home);
  });
});

describe("waiting for a deployment to settle", () => {
  const states = (...values: string[]) => {
    let reads = 0;
    let pauses = 0;
    const read = () => ({
      app_status: { state: values[Math.min(reads++, values.length - 1)] },
    });
    const pause = async () => {
      pauses++;
    };
    return { read, pause, pauses: () => pauses };
  };

  it("reads until the app is neither deploying nor unavailable", async () => {
    const app = states("DEPLOYING", "UNAVAILABLE", "RUNNING");
    expect(await waitUntilSettled(app.read, app.pause)).toEqual({
      app_status: { state: "RUNNING" },
    });
    expect(app.pauses()).toBe(2);
  });

  it("gives up after thirty pauses", async () => {
    const app = states("DEPLOYING");
    await waitUntilSettled(app.read, app.pause);
    expect(app.pauses()).toBe(30);
  });
});

describe("the origin of a deployment", () => {
  const a = deployment(APP, "a", at(1));
  const b = deployment(APP, "b", at(2), { copies: "a" });
  const c = deployment(APP, "c", at(3), { copies: "b" });
  const failed = { deployment_id: "f", source_code_path: snapshotFolder("a") };

  it.each([
    ["an original build is its own", a, [a, b, c], "a", a],
    ["a rollback deployment has that of its copy", b, [a, b], "a", a],
    ["a rollback of a rollback is traced through", c, [c, b, a], "a", a],
    ["one that dropped out is still named", b, [b], "a", undefined],
    ["tracing stops at a link that dropped out", c, [c], "b", undefined],
    ["one without a snapshot of its own is traced", failed, [a], "a", a],
  ])("%s", (_, of, history, originId, origin) => {
    expect(traceOrigin(of, history)).toEqual({ originId, origin });
  });

  it.each([
    ["the app's own folder", appFolder(APP)],
    [
      "a folder of a user's that is named src",
      `/Workspace/Users/${USER}/src/x`,
    ],
    ["its own snapshot folder", snapshotFolder("x")],
    ["nothing", undefined],
  ])("is itself when it was deployed from %s", (_, source) => {
    const x = { ...deployment(APP, "x", at(2)), source_code_path: source };
    expect(traceOrigin(x, [a, x])).toEqual({ originId: "x", origin: x });
  });

  it("is found when two deployments copy each other", () => {
    const x = deployment(APP, "x", at(1), { copies: "y" });
    const y = deployment(APP, "y", at(2), { copies: "x" });
    expect(traceOrigin(x, [x, y]).originId).toBe("y");
  });
});

describe("the history as it is printed", () => {
  const a = deployment(APP, "a", "2026-01-01T10:00:00.5Z");

  it("shows only what has the expected shape", () => {
    const odd = {
      deployment_id: `${USER}/x`,
      create_time: USER,
      status: { state: appUrl(APP) },
    };
    const builds = new Map([
      [odd.deployment_id, { ...parsed, commit: USER }],
      ["a", { ...parsed, commit: "unknown" }],
    ]);
    expect(historyRows([odd, a], { builds, marks: [] })).toEqual([
      {
        id: "a",
        createdAt: "2026-01-01T10:00:00.5Z",
        commit: undefined,
        bad: false,
        state: "SUCCEEDED",
        active: false,
        rollbackOf: undefined,
      },
      {
        id: "<id>",
        createdAt: "unknown",
        commit: undefined,
        bad: false,
        state: "UNKNOWN",
        active: false,
        rollbackOf: undefined,
      },
    ]);
  });

  it("shows damaged build info as unknown, unless a mark settles it", () => {
    const b = deployment(APP, "b", at(2), { copies: "a" });
    const c = deployment(APP, "c", at(3));
    const rows = (marks: { originId: string; markedAt: string }[]) =>
      historyRows([a, b, c], {
        builds: new Map(),
        marks,
        damaged: new Set(["a"]),
      }).map(({ id, bad }) => [id, bad]);

    // The copy of a damaged build is no better known than the build.
    expect(rows([])).toEqual([
      ["c", false],
      ["b", "unknown"],
      ["a", "unknown"],
    ]);
    expect(rows([{ originId: "a", markedAt: at(4) }])).toEqual([
      ["c", false],
      ["b", true],
      ["a", true],
    ]);
  });

  it("lines its columns up", () => {
    const b = deployment(APP, "bbbbbbbbbb", at(2), { copies: "a" });
    const rows = historyRows([a, b], {
      activeId: "a",
      builds: new Map(),
      marks: [{ originId: "a", markedAt: at(3) }],
    });
    expect(formatHistory(rows).split("\n")).toEqual([
      "ID          CREATED                 COMMIT          BAD  STATE      ACTIVE  ROLLBACK OF",
      "bbbbbbbbbb  2026-01-02T10:00:00Z    commit unknown  bad  SUCCEEDED          a",
      "a           2026-01-01T10:00:00.5Z  commit unknown  bad  SUCCEEDED  active",
    ]);
  });

  it("keeps an id of letters, digits and dashes", () => {
    expect([A, B, C, "a b", "a.b@c.test"].map(shownId)).toEqual([
      A,
      B,
      C,
      "<id>",
      "<id>",
    ]);
  });
});

const parsed = {
  commit: COMMIT,
  dirty: false,
  buildHash: "f".repeat(64),
  builtAt: at(1),
};

describe("a snapshot's build info", () => {
  it("is read", () => {
    expect(parseBuildInfo(`${JSON.stringify(parsed)}\n`)).toEqual(parsed);
  });

  it.each([
    "",
    "not json",
    "null",
    "[]",
    JSON.stringify({ ...parsed, commit: 1 }),
    JSON.stringify({ ...parsed, dirty: "no" }),
    JSON.stringify({ ...parsed, buildHash: undefined }),
    JSON.stringify({ ...parsed, buildHash: "" }),
    JSON.stringify({ ...parsed, buildHash: "f".repeat(63) }),
    JSON.stringify({ ...parsed, buildHash: "F".repeat(64) }),
    JSON.stringify({ ...parsed, buildHash: "g".repeat(64) }),
    JSON.stringify({ ...parsed, builtAt: undefined }),
  ])("is not taken from %j", (text) => {
    expect(parseBuildInfo(text)).toBeUndefined();
  });
});

describe("the build a rollback goes to", () => {
  const a = deployment(APP, "a", at(1));
  const b = deployment(APP, "b", at(2));
  const c = deployment(APP, "c", at(3));
  const bad = (originId: string) => ({ originId, markedAt: at(9) });
  const choose = (
    history: ReturnType<typeof deployment>[],
    active: string,
    ...marked: string[]
  ) => {
    const { leaving, target } = chooseRollback(history, {
      active: history.find((each) => each.deployment_id === active),
      marks: marked.map(bad),
      builds: new Map(),
    });
    return [leaving?.deployment_id, target?.deployment_id];
  };

  it("is the one before the active build", () => {
    // Not in the order they were made.
    expect(choose([b, c, a], "c")).toEqual(["c", "b"]);
  });

  it("goes back one further the second time", () => {
    const again = deployment(APP, "d", at(4), { copies: "b" });
    expect(choose([a, b, c, again], "d", "c")).toEqual(["d", "a"]);
  });

  it("takes the newest succeeded copy of a build that was redeployed", () => {
    const history = [
      a,
      deployment(APP, "a2", at(2), { copies: "a" }),
      deployment(APP, "a3", at(3), { copies: "a2" }),
      deployment(APP, "a4", at(4), { copies: "a", state: "FAILED" }),
      deployment(APP, "x", at(5)),
    ];
    expect(choose(history, "x")).toEqual(["x", "a3"]);
    // Marking the origin leaves no copy of it to go to.
    expect(choose(history, "x", "a")).toEqual(["x", undefined]);
  });

  it("orders builds by when the original was made, not the copy", () => {
    const aAgain = deployment(APP, "a2", at(4), { copies: "a" });
    expect(choose([a, b, c, aAgain], "c")).toEqual(["c", "b"]);
  });

  it("reaches a build whose original has dropped out of the history", () => {
    const copy = deployment(APP, "copy", at(2), { copies: "gone" });
    expect(choose([copy, c], "c")).toEqual(["c", "copy"]);
    expect(choose([copy, c], "c", "gone")).toEqual(["c", undefined]);
  });

  it("orders a build that dropped out by its copy", () => {
    const copy = deployment(APP, "copy", at(4), { copies: "gone" });
    expect(choose([a, b, copy, c], "c")).toEqual(["c", "copy"]);
  });

  it("does not offer the build that is running as a copy", () => {
    const again = deployment(APP, "d", at(4), { copies: "b" });
    expect(choose([a, b, again], "d")).toEqual(["d", "a"]);
  });

  it.each([
    ["a history of one", [c]],
    ["no other build unmarked", [a, c]],
    [
      "no other build that succeeded",
      [
        deployment(APP, "f", at(1), { state: "FAILED" }),
        deployment(APP, "i", at(2), { state: "IN_PROGRESS" }),
        c,
      ],
    ],
    [
      "no other build with a snapshot",
      [{ ...a, deployment_artifacts: {} as never }, c],
    ],
  ])("is none with %s", (_, history) => {
    expect(choose(history, "c", "a")).toEqual(["c", undefined]);
  });

  it("leaves the running build even where the history no longer has it", () => {
    const running = deployment(APP, "z", at(9), { copies: "b" });
    const { leaving, target } = chooseRollback([a, b], {
      active: running,
      marks: [],
      builds: new Map(),
    });
    expect([leaving, target?.deployment_id]).toEqual([running, "a"]);
  });

  it("is the newest good build where none is running", () => {
    const { leaving, target } = chooseRollback([a, b], {
      active: undefined,
      marks: [],
      builds: new Map(),
    });
    expect([leaving, target?.deployment_id]).toEqual([undefined, "b"]);
  });
});

describe("the build a --to rollback goes to", () => {
  const a = deployment(APP, "a", at(1));
  const b = deployment(APP, "b", at(2));
  const c = deployment(APP, "c", at(3));
  const choose = (
    history: ReturnType<typeof deployment>[],
    id: string,
    {
      active,
      marked = [],
      force = false,
    }: { active?: string; marked?: string[]; force?: boolean } = {},
  ) => {
    const choice = chooseNamed(history, id, {
      active: history.find((each) => each.deployment_id === active),
      marks: marked.map((originId) => ({ originId, markedAt: at(9) })),
      builds: new Map(),
      force,
    });
    return (
      choice.refusal ?? [
        choice.leaving?.deployment_id,
        choice.target?.deployment_id,
      ]
    );
  };

  it.each([
    ["an older one", "a", "c", ["c", "a"]],
    ["a newer one than the active one", "c", "a", ["a", "c"]],
  ])("is the one named: %s", (_, id, active, chosen) => {
    expect(choose([a, b, c], id, { active })).toEqual(chosen);
  });

  const failed = deployment(APP, "f", at(4), { state: "FAILED" });
  const running = deployment(APP, "i", at(5), { state: "IN_PROGRESS" });
  const kept = { ...a, deployment_artifacts: {} as never };
  it.each([
    ["an id that is not in the history", "gone", [a, c], "unknown"],
    ["a failed deployment", "f", [a, c, failed], "unsucceeded"],
    ["one still in progress", "i", [a, c, running], "unsucceeded"],
    ["one without a snapshot", "a", [kept, c], "no-snapshot"],
  ])("refuses %s, forced or not", (_, id, history, refusal) => {
    for (const force of [false, true]) {
      expect(choose(history, id, { active: "c", force })).toBe(refusal);
    }
  });

  const copyOfB = deployment(APP, "d", at(4), { copies: "b" });
  const lost = deployment(APP, "e", at(5), { copies: "gone" });
  const lostToo = deployment(APP, "g", at(6), { copies: "gone" });
  it.each([
    ["the active deployment", "c", "c", [a, c]],
    ["what the active one copies", "b", "d", [b, c, copyOfB]],
    ["a copy of the active build", "d", "b", [b, c, copyOfB]],
    ["a copy whose original dropped out", "e", "g", [c, lost, lostToo]],
  ])("refuses the build already running: %s", (_, id, active, history) => {
    expect(choose(history, id, { active, force: true })).toBe("active");
  });

  it("is the one named where none is running", () => {
    expect(choose([a, b], "a")).toEqual([undefined, "a"]);
  });

  it.each([
    ["marked itself", "a", ["a"], [a, c]],
    ["a copy of a marked build", "d", ["b"], [b, c, copyOfB]],
    ["of a marked build that dropped out", "e", ["gone"], [c, lost]],
  ])("refuses a bad build unless forced: %s", (_, id, marked, history) => {
    expect(choose(history, id, { active: "c", marked })).toBe("bad");
    expect(choose(history, id, { active: "c", marked, force: true })).toEqual([
      "c",
      id,
    ]);
  });
});

describe("a rollback after a deploy that failed", () => {
  const a = deployment(APP, "a", at(1));
  const b = deployment(APP, "b", at(2));
  const f = deployment(APP, "f", at(3), { state: "FAILED" });
  const choose = (
    history: ReturnType<typeof deployment>[],
    {
      active = "b",
      running = true,
      named,
    }: { active?: string; running?: boolean; named?: string } = {},
  ) => {
    const byId = (id?: string) =>
      history.find((each) => each.deployment_id === id);
    const choice = afterFailedDeploy(history, {
      active: byId(active),
      running,
      named: byId(named),
      builds: new Map(),
    });
    return (
      choice && [choice.leaving?.deployment_id, choice.target?.deployment_id]
    );
  };

  it.each([
    ["leaves the failed build and goes nowhere", {}, ["f", undefined]],
    ["deploys the active one again", { running: false }, ["f", "b"]],
    ["goes to a named one", { named: "a" }, ["f", "a"]],
    [
      "goes to a named one when not running",
      { running: false, named: "a" },
      ["f", "a"],
    ],
  ])("%s", (_, options, chosen) => {
    // Not in the order they were made.
    expect(choose([f, a, b], options)).toEqual(chosen);
  });

  it.each([
    [
      "the failed one is older than the active one",
      [a, deployment(APP, "f", at(1), { state: "FAILED" }), b],
    ],
    // Listed first, so that sorting leaves it the newest.
    ["it was made at the same time", [{ ...f, create_time: at(2) }, a, b]],
    [
      "a later deployment succeeded",
      [a, b, f, deployment(APP, "c", at(4), { copies: "a" })],
    ],
    [
      "the newest is still in progress",
      [a, b, deployment(APP, "i", at(3), { state: "IN_PROGRESS" })],
    ],
    ["the newest succeeded", [a, b]],
    ["there is no history", []],
  ])("is not the case where %s", (_, history) => {
    expect(choose(history)).toBeUndefined();
  });

  it("is not the case where no deployment is active", () => {
    expect(choose([a, f], { active: "none" })).toBeUndefined();
  });

  it("holds where the history no longer has the active deployment", () => {
    const choice = afterFailedDeploy([a, f], {
      active: b,
      running: false,
      builds: new Map(),
    });
    expect(choice).toEqual({ leaving: f, target: b });
  });

  it("is not the case where the absent active one is the newer", () => {
    const later = deployment(APP, "c", at(4));
    expect(
      afterFailedDeploy([a, f], {
        active: later,
        running: true,
        builds: new Map(),
      }),
    ).toBeUndefined();
  });

  const c = deployment(APP, "c", at(3));
  const copyOfB = deployment(APP, "r", at(4), {
    copies: "b",
    state: "FAILED",
  });
  const later = [
    { running: true },
    { running: false },
    { running: false, named: "a" },
  ];

  it.each(later)(
    "is not the case for a failed copy of an older build: %j",
    (options) => {
      expect(
        choose([a, b, c, copyOfB], { active: "c", ...options }),
      ).toBeUndefined();
    },
  );

  it.each(later)(
    "is not the case for a failed copy of the active build: %j",
    (options) => {
      expect(choose([a, b, copyOfB], options)).toBeUndefined();
    },
  );

  it.each([
    ["while it runs", true, ["f", undefined]],
    ["to redeploy the active build", false, ["f", "b"]],
  ])(
    "holds past a failed redeploy of the active build, %s",
    (_, running, chosen) => {
      expect(choose([a, b, f, copyOfB], { running })).toEqual(chosen);
    },
  );

  // Only a deploy made by hand can put a failed build's snapshot to use.
  it("leaves nothing of the build that is named", () => {
    const ofF = deployment(APP, "m", at(2), { copies: "f" });
    expect(choose([a, ofF, b, f], { named: "m" })).toEqual([undefined, "m"]);
  });
});

describe("what a rollback marks and deploys", () => {
  const a = deployment(APP, "a", at(1));
  const b = deployment(APP, "b", at(2));
  const c = deployment(APP, "c", at(3));
  const f = deployment(APP, "f", at(4), { state: "FAILED" });
  const builds = new Map();
  const bad = (id: string) => [{ originId: id, markedAt: at(9) }];
  const ids = (plan: {
    marking: { deployment_id: string }[];
    target?: { deployment_id: string };
  }) => [
    plan.marking.map((each) => each.deployment_id),
    plan.target?.deployment_id,
  ];

  it.each([
    [
      "the active build, for the one before",
      [a, b, c],
      [],
      true,
      [["c"], "b"],
      false,
    ],
    [
      "the failed build, and stays",
      [a, b, c, f],
      [],
      true,
      [["f"], undefined],
      true,
    ],
    [
      "the failed build, and deploys the active one again",
      [a, b, c, f],
      [],
      false,
      [["f"], "c"],
      true,
    ],
    [
      "both, where the active build is bad",
      [a, b, c, f],
      bad("c"),
      true,
      [["f", "c"], "b"],
      false,
    ],
    [
      "both, though the app is not running",
      [a, b, c, f],
      bad("c"),
      false,
      [["f", "c"], "b"],
      false,
    ],
    [
      "both, with nowhere to go",
      [c, f],
      bad("c"),
      true,
      [["f", "c"], undefined],
      false,
    ],
  ] as const)("marks %s", (_, history, marks, running, chosen, stays) => {
    const plan = planRollback([...history], {
      active: c,
      running,
      marks: [...marks],
      builds,
    });
    expect(ids(plan)).toEqual(chosen);
    expect(plan.stays).toBe(stays);
  });

  it("marks only the active build where the build gone to is the failed one", () => {
    const hashes = new Map(
      ["b", "f"].map((id) => [id, { ...parsed, buildHash: "same" }]),
    );
    const plan = planRollback([a, b, c, f], {
      active: c,
      running: true,
      marks: bad("c"),
      builds: hashes,
    });
    expect(ids(plan)).toEqual([["c"], "b"]);
    expect(plan.stays).toBe(false);
  });

  it("marks the active build with --to", () => {
    const plan = planNamed([a, b, c], "a", {
      active: c,
      marks: [],
      builds,
      force: false,
    });
    expect("refusal" in plan ? plan : ids(plan)).toEqual([["c"], "a"]);
  });

  it("marks the failed build and the active one with --to", () => {
    const plan = planNamed([a, b, c, f], "a", {
      active: c,
      marks: [],
      builds,
      force: false,
    });
    expect("refusal" in plan ? plan : ids(plan)).toEqual([["f", "c"], "a"]);
  });

  it("marks only the active build where the named one is the failed build", () => {
    const hashes = new Map(
      ["a", "f"].map((id) => [id, { ...parsed, buildHash: "same" }]),
    );
    const plan = planNamed([a, b, c, f], "a", {
      active: c,
      marks: [],
      builds: hashes,
      force: false,
    });
    expect("refusal" in plan ? plan : ids(plan)).toEqual([["c"], "a"]);
  });

  it("passes a refusal on", () => {
    expect(
      planNamed([a, b, c, f], "f", {
        active: c,
        marks: [],
        builds,
        force: false,
      }),
    ).toEqual({ refusal: "unsucceeded" });
  });
});

describe("the build a rollback goes to after a failed rollback", () => {
  it("is the same as before, and the active build stays the one left", () => {
    const [a, b, c] = ["a", "b", "c"].map((id, day) =>
      deployment(APP, id, at(day + 1)),
    );
    const failed = deployment(APP, "r", at(4), {
      copies: "b",
      state: "FAILED",
    });
    const { leaving, target } = chooseRollback([a, b, c, failed], {
      active: c,
      marks: [{ originId: "c", markedAt: at(9) }],
      builds: new Map(),
    });
    expect([leaving?.deployment_id, target?.deployment_id]).toEqual(["c", "b"]);
  });
});

describe("a build known by its hash", () => {
  const history = ["a", "x1", "x2"].map((id, day) =>
    deployment(APP, id, at(day + 1)),
  );
  const [, x1, x2] = history;
  const hashed = (hashes: Record<string, string>) =>
    new Map(
      Object.entries(hashes).map(([id, buildHash]) => [
        id,
        { ...parsed, buildHash },
      ]),
    );
  const twice = hashed({ a: "old", x1: "new", x2: "new" });
  const mark = (buildHash?: string) => [
    { originId: "gone", buildHash, markedAt: at(9) },
  ];

  it.each([
    ["is left out as the one being left", twice, [], "a"],
    [
      "is left out as marked",
      hashed({ a: "old", x1: "bad" }),
      mark("bad"),
      "a",
    ],
    ["matches no mark without a hash", new Map(), mark(), "x1"],
    ["matches no mark when it has none", new Map(), mark("new"), "x1"],
  ])("%s", (_, builds, marks, target) => {
    const choice = chooseRollback(history, { active: x2, marks, builds });
    expect(choice.target?.deployment_id).toBe(target);
  });

  it.each([
    ["the running build", [], "active"],
    ["a marked build", mark("new"), "active"],
  ])("is refused by --to as %s", (_, marks, refusal) => {
    const options = { active: x2, marks, builds: twice, force: false };
    expect(chooseNamed(history, "x1", options).refusal).toBe(refusal);
  });

  it("is refused by --to as bad unless forced", () => {
    const options = { active: x2, marks: mark("old"), builds: twice };
    expect(chooseNamed(history, "a", { ...options, force: false })).toEqual({
      refusal: "bad",
    });
    expect(
      chooseNamed(history, "a", { ...options, force: true }),
    ).toMatchObject({ target: history[0] });
  });

  // a was marked, then it and its first copy left the history.
  it("is that of a copy whose links have dropped out", () => {
    const r2 = deployment(APP, "r2", at(4), { copies: "r1" });
    const builds = hashed({ r2: "bad", x2: "new" });
    const rows = historyRows([r2, x2], { builds, marks: mark("bad") });
    expect(rows.map((row) => [row.id, row.bad])).toEqual([
      ["r2", true],
      ["x2", false],
    ]);
  });

  it("is not left where the failed build is the one that stays", () => {
    const failed = deployment(APP, "f", at(4), { state: "FAILED" });
    const choice = afterFailedDeploy([x1, x2, failed], {
      active: x2,
      running: true,
      builds: hashed({ x2: "new", f: "new" }),
    });
    expect(choice?.leaving).toBeUndefined();
  });
});
