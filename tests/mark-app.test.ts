/**
 * `pnpm run mark:app`: the command run as a process against a stand-in
 * Databricks CLI.
 */
import { afterEach, describe, expect, it } from "vitest";
import {
  A,
  appFolder,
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
const OTHER = "other-app";

const at = (day: number) => `2026-01-0${day}T10:00:00Z`;
const COMMIT = "0123456789abcdef0123456789abcdef01234567";
const HASH = "f".repeat(64);
const buildInfo = (id: string) => ({
  [`${snapshotFolder(id)}/build-info.json`]: JSON.stringify({
    commit: COMMIT,
    dirty: false,
    buildHash: HASH,
    builtAt: at(1),
  }),
});

/**
 * A is an original build, B copies it and C, the active one, is an original
 * build from before build info.
 */
const fixture = (files: Record<string, string> = {}): Fixture => ({
  apps: {
    [APP]: {
      activeDeploymentId: C,
      deployments: [
        deployment(APP, A, at(1)),
        deployment(APP, B, at(2), { copies: A }),
        deployment(APP, C, at(3)),
      ],
    },
    [OTHER]: {
      activeDeploymentId: A,
      deployments: [deployment(OTHER, A, at(1))],
    },
  },
  files: { ...buildInfo(A), ...buildInfo(B), ...files },
});

let project: ReturnType<typeof standIn> | undefined;
afterEach(() => project?.cleanup());

const start = (state: Fixture) => {
  project = standIn(state);
  return project;
};
const mark = (...args: string[]) =>
  (project as ReturnType<typeof standIn>).run(
    "mark-app",
    ...args,
    "--profile",
    PROFILE,
  );
const list = (app = APP) =>
  (project as ReturnType<typeof standIn>).run("rollback-app", app, "--list");
/** The marks as the command left them in the workspace. */
const stored = (app = APP) => {
  const text = project?.state().files?.[marksPath(app)];
  return text === undefined ? undefined : JSON.parse(text);
};
/** The ids of the rows marked bad. */
const bad = (stdout: string) => {
  const [headings, ...rows] = rowsOf(stdout.slice(stdout.indexOf("ID ")));
  const column = headings.indexOf("BAD");
  expect(column).toBeGreaterThan(0);
  return rows.filter((row) => row[column] === "bad").map((row) => row[0]);
};

describe("mark:app against the stand-in CLI", () => {
  it("marks the active deployment's build bad and prints the history", () => {
    const { home } = start(fixture());

    const { status, stdout, output } = mark(APP, "--bad");

    expect(status).toBe(0);
    expect(bad(stdout)).toEqual([C]);
    expect(stored()).toEqual({
      version: 1,
      marks: [{ originId: C, markedAt: expect.any(String) }],
    });
    expect(Date.parse(stored().marks[0].markedAt)).not.toBeNaN();
    expectSafe(output, home);
  });

  it("marks the origin of the given deployment, with its commit and hash", () => {
    start(fixture());

    const { status, stdout } = mark(APP, "--bad", B);

    expect(status).toBe(0);
    expect(bad(stdout)).toEqual([B, A]);
    expect(stored().marks).toEqual([
      {
        originId: A,
        commit: COMMIT,
        buildHash: HASH,
        markedAt: expect.any(String),
      },
    ]);
    expect(bad(list().stdout)).toEqual([B, A]);
  });

  it("removes the mark of the origin with --good", () => {
    start(fixture());
    mark(APP, "--bad", A);
    mark(APP, "--bad", C);

    const { status, stdout } = mark(APP, "--good", B);

    expect(status).toBe(0);
    expect(bad(stdout)).toEqual([C]);
    expect(stored().marks).toEqual([
      { originId: C, markedAt: expect.any(String) },
    ]);
  });

  it("removes with --good every mark that makes the build bad", () => {
    const marks = [
      { originId: "gone", buildHash: HASH, markedAt: at(1) },
      { originId: A, markedAt: at(1) },
      { originId: C, markedAt: at(1) },
    ];
    start(fixture({ [marksPath(APP)]: JSON.stringify({ version: 1, marks }) }));
    expect(bad(list().stdout)).toEqual([C, B, A]);

    const { status, stdout } = mark(APP, "--good", B);

    expect(status).toBe(0);
    expect(bad(stdout)).toEqual([C]);
    expect(stored().marks).toEqual([marks[2]]);
  });

  it("keeps one mark for a build marked twice", () => {
    start(fixture());
    mark(APP, "--bad", A);
    mark(APP, "--bad", B);

    expect(stored().marks).toHaveLength(1);
  });

  it("has no effect on another app", () => {
    start(fixture());
    mark(APP, "--bad", A);

    expect(bad(list(OTHER).stdout)).toEqual([]);
    expect(stored(OTHER)).toBeUndefined();
    mark(OTHER, "--bad", A);
    mark(OTHER, "--good", A);
    expect(bad(list().stdout)).toEqual([B, A]);
  });

  it("only reads, then writes the marks file beside the app's folder", () => {
    const { calls, commands } = start(fixture());

    mark(APP, "--bad");

    expect(commands()).toEqual([
      "apps get",
      "apps list-deployments",
      "workspace export",
      "workspace export",
      "workspace export",
      "current-user me",
      "workspace export",
      "workspace mkdirs",
      "workspace import",
    ]);
    const [mkdirs, write] = calls().slice(-2);
    expect(mkdirs).toEqual([
      "workspace",
      "mkdirs",
      appFolder(APP).slice(0, appFolder(APP).lastIndexOf("/")),
    ]);
    expect(write.slice(0, 3)).toEqual(["workspace", "import", marksPath(APP)]);
    expect(write).toContain("--overwrite");
  });

  it.each([
    [[]],
    [[APP]],
    [[APP, A]],
    [[APP, "--bad", "--good"]],
    [["no-such-app", "--bad"]],
    [[APP, "--bad", "--no-such"]],
    [[APP, "--bad", A, B]],
  ])("prints usage for %j and calls nothing", (args: string[]) => {
    const { home, calls } = start(fixture());

    const { status, output } = mark(...args);

    expect(status).toBe(1);
    expect(output).toContain(
      "Usage: pnpm run mark:app <name> (--bad | --good) [<deployment-id>] [--profile <profile>]",
    );
    expect(calls()).toEqual([]);
    expectSafe(output, home);
  });

  it.each(["--bad", "--good"])(
    "refuses an id that is not in the history, with %s",
    (flag) => {
      const { home, commands } = start(fixture());

      const { status, output } = mark(APP, flag, "01f0none");

      expect(status).toBe(1);
      expect(output).toContain("not in the history of sample-app");
      expect(commands()).not.toContain("workspace import");
      expect(stored()).toBeUndefined();
      expectSafe(output, home);
    },
  );

  it.each(["--bad", "--good"])(
    "stops when a snapshot's build info is damaged, with %s",
    (flag) => {
      const { home, commands } = start(
        fixture({
          [`${snapshotFolder(B)}/build-info.json`]: '{"commit": "0123',
        }),
      );

      const { status, output } = mark(APP, flag, A);

      expect(status).toBe(1);
      expect(output).toContain(`build-info.json of deployment ${B}`);
      expect(output).toContain("cannot be read");
      expect(commands()).not.toContain("workspace import");
      expect(stored()).toBeUndefined();
      expectSafe(output, home);
    },
  );

  /** A mark for a build none of whose deployments the history still has. */
  const orphan = {
    originId: "01f0gone",
    buildHash: "9".repeat(64),
    markedAt: at(5),
  };
  const withOrphan = () =>
    fixture({
      [marksPath(APP)]: JSON.stringify({
        version: 1,
        marks: [orphan, { originId: A, markedAt: at(6) }],
      }),
    });

  it("removes with --good the mark of a build that has left the history", () => {
    const { home } = start(withOrphan());

    const { status, stdout, output } = mark(APP, "--good", orphan.originId);

    expect(status).toBe(0);
    expect(stored().marks).toEqual([{ originId: A, markedAt: at(6) }]);
    expect(bad(stdout)).toEqual([B, A]);
    expectSafe(output, home);
  });

  it("does not mark a build that has left the history, marked before or not", () => {
    const { commands } = start(withOrphan());

    const { status, output } = mark(APP, "--bad", orphan.originId);

    expect(status).toBe(1);
    expect(output).toContain("not in the history of sample-app");
    expect(commands()).not.toContain("workspace import");
  });

  it("marks the active build though the history no longer has it", () => {
    const gone = deployment(APP, "01f0gone", at(4));
    start({
      ...fixture(buildInfo("01f0gone")),
      answers: {
        "apps get": {
          stdout: JSON.stringify({ active_deployment: gone }),
        },
      },
    });

    const { status } = mark(APP, "--bad");

    expect(status).toBe(0);
    expect(stored().marks).toEqual([
      {
        originId: "01f0gone",
        commit: COMMIT,
        buildHash: HASH,
        markedAt: expect.any(String),
      },
    ]);
  });

  it("asks for an id when nothing is active", () => {
    const state = fixture();
    state.apps[APP].activeDeploymentId = undefined;
    const { commands } = start(state);

    const { status, output } = mark(APP, "--bad");

    expect(status).toBe(1);
    expect(output).toContain("sample-app has no active deployment");
    expect(commands()).not.toContain("workspace import");
  });

  it.each([
    ["empty", ""],
    ["not JSON", `${USER} oops`],
    ["of the wrong shape", `{ "marks": "${USER}" }`],
  ])("stops, and writes nothing, on a marks file that is %s", (_, content) => {
    const { home, commands, state } = start(
      fixture({ [marksPath(APP)]: content }),
    );

    for (const run of [
      () => mark(APP, "--bad"),
      () => mark(APP, "--good"),
      list,
    ]) {
      const { status, output, stdout } = run();
      expect(status).toBe(1);
      expect(output).toContain("sample-app.marks.json");
      expect(stdout).toBe("");
      expectSafe(output, home);
    }
    expect(commands()).not.toContain("workspace import");
    expect(state().files?.[marksPath(APP)]).toBe(content);
  });

  it.each(["current-user me", "workspace mkdirs", "workspace import"])(
    "fails, without naming the workspace, when %s fails",
    (command) => {
      const { home } = start({
        ...fixture(),
        answers: { [command]: { status: 1, stderr: said } },
      });

      const { status, output, stdout } = mark(APP, "--bad");

      expect(status).toBe(1);
      expect(output).toContain(`\`databricks ${command}\` failed.`);
      expect(stdout).toBe("");
      expectSafe(output, home);
    },
  );
});
