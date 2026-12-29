/**
 * `pnpm run rollback:app`: the command run as a process against a stand-in
 * Databricks CLI, and the decisions behind it that need no workspace.
 */
import { afterEach, describe, expect, it } from "vitest";
import {
  formatHistory,
  historyRows,
  parseBuildInfo,
  shownId,
  traceOrigin,
} from "../scripts/rollback.ts";
import {
  appFolder,
  appUrl,
  deployment,
  type Fixture,
  SERVICE_PRINCIPAL,
  snapshotFolder,
  standIn,
  USER,
} from "./stand-in/harness.ts";

const APP = "sample-app";
const PROFILE = "orchard-profile";

// Made-up ids in the shapes an id might have. Redaction would take out the
// last two, so the history must not put ids through it.
const A = "01f0aaaa0000000000000000000000a1";
const B = "00000000-aaaa-bbbb-cccc-0000000000b2";
const C = "123456789012345678";
const D = "01f0aaaa0000000000000000000000d4";

const at = (day: number) => `2026-01-0${day}T10:00:00Z`;
const COMMIT = "0123456789abcdef0123456789abcdef01234567";
const buildInfo = (id: string, commit = COMMIT, dirty = false) => ({
  [`${snapshotFolder(id)}/build-info.json`]: JSON.stringify({
    commit,
    dirty,
    buildHash: "f".repeat(64),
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
  // Cut where the headings start, so that an empty cell stays a cell.
  const rowsOf = (stdout: string) => {
    const lines = stdout.trimEnd().split("\n");
    const starts = [...lines[0].matchAll(/(?<=^| {2})\S/g)].map(
      (heading) => heading.index,
    );
    return lines.map((line) =>
      starts.map((from, column) => line.slice(from, starts[column + 1]).trim()),
    );
  };
  const expectSafe = (output: string, home: string) => {
    for (const identifying of [
      home,
      USER,
      SERVICE_PRINCIPAL,
      appUrl(APP),
      PROFILE,
      "/Workspace",
    ]) {
      expect(output).not.toContain(identifying);
    }
    expect(output).not.toMatch(/^\s+at /m);
  };

  it("prints every deployment, newest first, with what it copied", () => {
    const { project, status, stdout, output } = list(app());

    expect(rowsOf(stdout)).toEqual([
      ["ID", "CREATED", "COMMIT", "STATE", "ACTIVE", "ROLLBACK OF"],
      [D, at(4), "0123456789ab (dirty)", "FAILED", "", ""],
      // C has no build-info.json, and copies a copy of A.
      [C, at(3), "commit unknown", "SUCCEEDED", "active", A],
      [B, at(2), "0123456789ab", "SUCCEEDED", "", A],
      [A, at(1), "0123456789ab", "SUCCEEDED", "", ""],
    ]);
    expect(status).toBe(0);
    expectSafe(output, project.home);
  });

  it("only reads: the app, its history and each snapshot", () => {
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

  const said = `${USER} at ${appUrl(APP)}, ${SERVICE_PRINCIPAL}, profile ${PROFILE}\n`;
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
    [[APP]],
    [["no-such-app", "--list"]],
    [[APP, "--list", "--no-such"]],
    [[APP, "--list", "another"]],
  ])("prints usage for %j and calls nothing", (args: string[]) => {
    const { project, status, output } = run(app(), ...args);
    expect(status).toBe(1);
    expect(output).toContain(
      "Usage: pnpm run rollback:app <name> --list [--profile <profile>]",
    );
    expect(project.calls()).toEqual([]);
    expectSafe(output, project.home);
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
    expect(historyRows([odd, a], { builds })).toEqual([
      {
        id: "a",
        createdAt: "2026-01-01T10:00:00.5Z",
        commit: undefined,
        state: "SUCCEEDED",
        active: false,
        rollbackOf: undefined,
      },
      {
        id: "<id>",
        createdAt: "unknown",
        commit: undefined,
        state: "UNKNOWN",
        active: false,
        rollbackOf: undefined,
      },
    ]);
  });

  it("lines its columns up", () => {
    const b = deployment(APP, "bbbbbbbbbb", at(2), { copies: "a" });
    const rows = historyRows([a, b], {
      activeId: "a",
      builds: new Map(),
    });
    expect(formatHistory(rows).split("\n")).toEqual([
      "ID          CREATED                 COMMIT          STATE      ACTIVE  ROLLBACK OF",
      "bbbbbbbbbb  2026-01-02T10:00:00Z    commit unknown  SUCCEEDED          a",
      "a           2026-01-01T10:00:00.5Z  commit unknown  SUCCEEDED  active",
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
    JSON.stringify({ ...parsed, builtAt: undefined }),
  ])("is not taken from %j", (text) => {
    expect(parseBuildInfo(text)).toBeUndefined();
  });
});
