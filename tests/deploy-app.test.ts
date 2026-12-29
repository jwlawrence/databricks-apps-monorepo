/**
 * `pnpm run deploy:app <name>` and `check:deploy-isolation`: the commands run
 * as processes against a stand-in Databricks CLI, and the decisions behind
 * them that need no workspace. The real platform is checked only by a live run.
 */
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  compareDeployment,
  deploymentReport,
  redact,
  workspaceAppPath,
} from "../scripts/deploy.ts";
import {
  appFolder,
  appUrl,
  deployment,
  type Fixture,
  snapshotFolder,
  standIn,
  USER,
} from "./stand-in/harness.ts";

const repo = path.resolve(import.meta.dirname, "..");

describe("deploy:app with a name that is not an app", () => {
  it.each([[[]], [["no-such-app"]], [["harvest-board", "another"]]])(
    "fails on %j without calling the Databricks CLI",
    (args: string[]) => {
      const bin = mkdtempSync(path.join(tmpdir(), "fake-cli-"));
      const called = path.join(bin, "called");
      writeFileSync(
        path.join(bin, "databricks"),
        `#!/bin/sh\ntouch "${called}"\nexit 1\n`,
      );
      chmodSync(path.join(bin, "databricks"), 0o755);

      const result = spawnSync(
        process.execPath,
        [path.join(repo, "scripts", "deploy-app.ts"), ...args],
        {
          encoding: "utf8",
          env: {
            ...process.env,
            PATH: `${bin}${path.delimiter}${process.env.PATH}`,
          },
        },
      );

      expect(result.status).toBe(1);
      expect(result.stderr).toContain("Usage: pnpm run deploy:app <name>");
      expect(result.stderr).toContain("harvest-board");
      expect(existsSync(called)).toBe(false);
      rmSync(bin, { recursive: true, force: true });
    },
  );
});

describe("check:deploy-isolation", () => {
  // A fake CLI that lists no apps, and records what it was asked.
  function run(args: string[]) {
    const bin = mkdtempSync(path.join(tmpdir(), "fake-cli-"));
    const calls = path.join(bin, "calls");
    writeFileSync(
      path.join(bin, "databricks"),
      `#!/bin/sh\necho "$@" >> "${calls}"\necho "[]"\n`,
    );
    chmodSync(path.join(bin, "databricks"), 0o755);
    const result = spawnSync(
      process.execPath,
      [path.join(repo, "scripts", "check-deploy-isolation.ts"), ...args],
      {
        encoding: "utf8",
        env: {
          ...process.env,
          PATH: `${bin}${path.delimiter}${process.env.PATH}`,
        },
      },
    );
    const called = existsSync(calls) ? readFileSync(calls, "utf8") : "";
    rmSync(bin, { recursive: true, force: true });
    return { ...result, called };
  }

  it("fails on a name that is not an app without calling the CLI", () => {
    const result = run(["no-such-app"]);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("Usage: pnpm run check:deploy-isolation");
    expect(result.called).toBe("");
  });

  it("does not deploy when another app has nothing to compare", () => {
    const result = run(["harvest-board"]);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("cider-tally has no active deployment");
    expect(result.called.trim()).toBe("apps list -o json");
  });
});

/**
 * The scripts read the repo they sit in, so they are copied into a repo made for
 * the test, with a made-up app and stand-ins for `pnpm` and the Databricks CLI.
 * That repo is inside `HOME`, so any local path it prints starts with `HOME`.
 */
describe("the scripts in a repo under the home folder", () => {
  const app = "apps/sample-app";
  const inline = 'command: ["pnpm", "run", "start"]\n';
  let home: string;
  let root: string;

  const write = (file: string, content: string, mode?: number) => {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    writeFileSync(path.join(root, file), content);
    if (mode) chmodSync(path.join(root, file), mode);
  };
  const fakeCli = (script: string) =>
    write("bin/databricks", `#!/bin/sh\n${script}\n`, 0o755);
  const script = (name: string, ...args: string[]) => {
    const result = spawnSync(
      process.execPath,
      [path.join(root, "scripts", `${name}.ts`), ...args],
      {
        encoding: "utf8",
        env: {
          ...process.env,
          HOME: home,
          DATABRICKS_CONFIG_PROFILE: "",
          PATH: `${path.join(root, "bin")}${path.delimiter}${process.env.PATH}`,
        },
      },
    );
    return { status: result.status, output: result.stdout + result.stderr };
  };
  const expectSafe = (output: string) => {
    expect(output).not.toContain(home);
    expect(output).not.toMatch(/^\s+at /m);
  };

  beforeEach(() => {
    home = realpathSync(mkdtempSync(path.join(tmpdir(), "scripts-home-")));
    root = path.join(home, "repo");
    cpSync(path.join(repo, "scripts"), path.join(root, "scripts"), {
      recursive: true,
    });
    write("package.json", `{ "type": "module" }\n`);
    write(
      `${app}/package.json`,
      `{ "name": "sample-app", "scripts": { "start": "x" } }\n`,
    );
    write(`${app}/app.yaml`, inline);
    // Stands in for the app's build.
    write("bin/pnpm", "#!/bin/sh\nmkdir -p dist client/dist\n", 0o755);
    fakeCli("echo '[]'");
  });

  afterEach(() => rmSync(home, { recursive: true, force: true }));

  it("shortens the home folder in what deploy:app prints of the CLI", () => {
    fakeCli('echo "cannot read $HOME/.databricks/cache" >&2\nexit 1');
    const { status, output } = script("deploy-app", "sample-app");
    expect(status).toBe(1);
    expect(output).toContain("cannot read ~/.databricks/cache");
    expectSafe(output);
  });

  it("reports a user without a name without a stack trace", () => {
    fakeCli("echo '{}'");
    const { status, output } = script("deploy-app", "sample-app");
    expect(status).toBe(1);
    expect(output).toContain("Refusing to build a workspace path");
    expectSafe(output);
  });

  it.each(["deploy-app", "check-deploy-isolation"])(
    "%s reports an unknown option without a stack trace",
    (name) => {
      const { status, output } = script(name, "sample-app", "--no-such");
      expect(status).toBe(1);
      expect(output).toContain("--no-such");
      expectSafe(output);
    },
  );

  it("reports unreadable CLI output without a stack trace", () => {
    fakeCli("echo 'not json'");
    const { status, output } = script("check-deploy-isolation", "sample-app");
    expect(status).toBe(1);
    expect(output).toContain("JSON");
    expectSafe(output);
  });

  it("reports a missing file in build:app without a local path", () => {
    rmSync(path.join(root, app, "app.yaml"));
    const { status, output } = script("build-app", "sample-app");
    expect(status).toBe(1);
    expect(output).toContain("~/repo/apps/sample-app/app.yaml");
    expectSafe(output);
  });

  describe("build:app and the app.yaml command", () => {
    const built = () =>
      readFileSync(path.join(root, "build", app, "app.yaml"), "utf8");

    it("rewrites a one-line list and keeps the rest of the file", () => {
      write(`${app}/app.yaml`, `${inline}env: []\n`);
      expect(script("build-app", "sample-app").status).toBe(0);
      expect(built()).toBe('command: ["npm", "run", "start"]\nenv: []\n');
    });

    it.each([
      ["an indented block list", "command:\n  - pnpm\n  - start\n"],
      ["a block list at no indent", "command:\n- pnpm\n- start\n"],
      ["a list over several lines", 'command: [\n  "pnpm",\n  "start"\n]\n'],
      ["no command", "env: []\n"],
    ])("refuses %s and writes no folder", (_, yaml) => {
      write(`${app}/app.yaml`, yaml);
      const { status, output } = script("build-app", "sample-app");
      expect(status).toBe(1);
      expect(output).toContain("one-line list");
      expect(existsSync(path.join(root, "build", app))).toBe(false);
    });
  });
});

describe("deploy:app against the stand-in CLI", () => {
  let project: ReturnType<typeof standIn> | undefined;
  afterEach(() => project?.cleanup());

  const old = "01f0aaaa0000000000000000000000a1";
  const oldFile = `${appFolder("sample-app")}/dist/no-longer-built.js`;
  const fixture = (app: Fixture["apps"][string] = {}): Fixture => ({
    apps: {
      "sample-app": {
        activeDeploymentId: old,
        deployments: [deployment("sample-app", old, "2026-01-02T10:00:00Z")],
        ...app,
      },
    },
    files: { [oldFile]: "old" },
  });
  const deploy = (from: Fixture) => {
    project = standIn(from);
    return { project, ...project.run("deploy-app", "sample-app") };
  };
  const expectSafe = (output: string, home: string) => {
    for (const identifying of [home, USER, appUrl("sample-app")]) {
      expect(output).not.toContain(identifying);
    }
  };

  it("empties the app's folder, uploads, deploys it and reads the state", () => {
    const { project, status, output } = deploy(fixture());

    expect(output).toContain("sample-app is running.");
    expect(status).toBe(0);
    const folder = appFolder("sample-app");
    expect(project.calls()).toEqual([
      ["current-user", "me", "-o", "json"],
      ["workspace", "delete", folder, "--recursive"],
      [
        "workspace",
        "import-dir",
        `${project.root}/build/apps/sample-app`,
        folder,
        "--overwrite",
      ],
      ["apps", "list", "-o", "json"],
      [
        "apps",
        "deploy",
        "sample-app",
        "--source-code-path",
        folder,
        "-o",
        "json",
      ],
      ["apps", "get", "sample-app", "-o", "json"],
    ]);
    const { apps, files = {} } = project.state();
    const made = apps["sample-app"].activeDeploymentId ?? "";
    expect(made).not.toBe(old);
    expect(files[oldFile]).toBeUndefined();
    // The platform keeps each deployment's source in a folder of its own.
    expect(files[`${snapshotFolder(made)}/app.yaml`]).toContain("npm");
    expectSafe(output, project.home);
  });

  it("starts a stopped app before it deploys", () => {
    const { project, status } = deploy(fixture({ computeState: "STOPPED" }));

    expect(status).toBe(0);
    expect(project.commands().slice(3)).toEqual([
      "apps list",
      "apps start",
      "apps deploy",
      "apps get",
    ]);
  });

  it("fails, with the logs, when the deploy fails", () => {
    const { project, status, output } = deploy(
      fixture({
        deployError: `${USER} may not deploy`,
        logs: `served at ${appUrl("sample-app")} crashed\n`,
      }),
    );

    expect(status).toBe(1);
    expect(output).toContain("<user> may not deploy");
    expect(output).toContain("served at <url> crashed");
    expect(output).toContain("sample-app is NOT running this deployment.");
    expect(project.commands().slice(-3)).toEqual([
      "apps deploy",
      "apps get",
      "apps logs",
    ]);
    expect(project.state().apps["sample-app"].activeDeploymentId).toBe(old);
    expectSafe(output, project.home);
  });
});

describe("check:deploy-isolation against the stand-in CLI", () => {
  let project: ReturnType<typeof standIn> | undefined;
  afterEach(() => project?.cleanup());

  const active = (app: string, id: string) => ({
    activeDeploymentId: id,
    deployments: [deployment(app, id, "2026-01-02T10:00:00Z")],
  });
  const apps = {
    "sample-app": active("sample-app", "01f0aaaa0000000000000000000000a1"),
    "other-app": active("other-app", "01f0aaaa0000000000000000000000b1"),
  };

  it("deploys one app and finds the other unchanged", () => {
    project = standIn({ apps });
    const { status, output } = project.run(
      "check-deploy-isolation",
      "sample-app",
    );
    expect(output).toContain("sample-app was deployed. Unchanged: other-app.");
    expect(status).toBe(0);
    const deployed = project.calls().filter((call) => call[1] === "deploy");
    expect(deployed.map((call) => call[2])).toEqual(["sample-app"]);
  });

  it("reports a CLI command that fails", () => {
    project = standIn({
      apps,
      answers: { "apps list": { status: 1, stderr: "no access\n" } },
    });
    const { status, stderr } = project.run(
      "check-deploy-isolation",
      "sample-app",
    );
    expect(status).toBe(1);
    expect(stderr).toContain("`databricks apps list` failed.\nno access");
  });
});

describe("the arguments of a deploy command", () => {
  let project: ReturnType<typeof standIn>;
  beforeEach(() => {
    project = standIn({ apps: { "sample-app": {}, "other-app": {} } });
    // A command with flags and a positional of its own.
    project.write(
      "scripts/sample-command.ts",
      `import { deployArgs, env, failSafely } from "./cli.ts";
failSafely();
const { name, values, extra, usageError } = deployArgs("sample:command", {
  options: { bad: { type: "boolean" }, to: { type: "string" } },
  positional: true,
  usage: "[--bad] [--to <id>] [<id>] [--profile <profile>]",
});
if (values.bad && values.to) usageError();
console.log(JSON.stringify([name, values, extra, env.DATABRICKS_CONFIG_PROFILE]));
`,
    );
  });
  afterEach(() => project.cleanup());

  const usage =
    "Usage: pnpm run sample:command <name> [--bad] [--to <id>] [<id>] [--profile <profile>], where <name> is one of: ";

  it("reads the command's flags, its extra positional and the profile", () => {
    const result = project.run(
      "sample-command",
      "sample-app",
      "abc",
      "--bad",
      "-p",
      "orchard",
    );
    expect(JSON.parse(result.stdout)).toEqual([
      "sample-app",
      { bad: true, profile: "orchard" },
      "abc",
      "orchard",
    ]);
  });

  it.each([
    [["no-such-app"]],
    [["sample-app", "abc", "def"]],
    [["sample-app", "--bad", "--to", "abc"]],
  ])("prints the command's usage line for %j", (args: string[]) => {
    const { status, stderr } = project.run("sample-command", ...args);
    expect(status).toBe(1);
    expect(stderr).toContain(usage);
  });

  it.each(["deploy-app", "check-deploy-isolation"])(
    "%s prints usage for an unknown flag and calls nothing",
    (script) => {
      const { status, stderr } = project.run(script, "sample-app", "--no-such");
      expect(status).toBe(1);
      expect(stderr).toContain("--no-such");
      expect(stderr).toMatch(
        /^Usage: pnpm run \S+ <name> \[--profile <profile>\], where <name> is one of: /m,
      );
      expect(project.calls()).toEqual([]);
    },
  );
});

describe("the workspace folder an app is uploaded to", () => {
  it("is one folder per app under the user's own folder", () => {
    expect(workspaceAppPath("ada@example.com", "harvest-board")).toBe(
      "/Workspace/Users/ada@example.com/databricks-apps-monorepo/harvest-board",
    );
  });

  // The folder is deleted before each upload, so a path that climbs out of
  // the app's own folder must never be produced.
  it.each([
    ["", "harvest-board"],
    ["ada@example.com", ""],
    ["..", "harvest-board"],
    ["ada@example.com/..", "harvest-board"],
    ["ada@example.com", ".."],
    ["ada@example.com", "harvest-board/.."],
  ])("is refused for user %j and app %j", (user, app) => {
    expect(() => workspaceAppPath(user, app)).toThrow();
  });
});

describe("whether a deployment is reported as running", () => {
  const running = {
    app_status: { state: "RUNNING" },
    compute_status: { state: "ACTIVE" },
    active_deployment: {
      deployment_id: "new",
      update_time: "2026-12-27T10:00:00Z",
      status: { state: "SUCCEEDED" },
    },
  };

  it("is when this deployment is the active one and the app is up", () => {
    expect(deploymentReport(running, "new")).toEqual({
      running: true,
      appState: "RUNNING",
      computeState: "ACTIVE",
      deploymentState: "SUCCEEDED",
      deploymentId: "new",
      updateTime: "2026-12-27T10:00:00Z",
    });
  });

  it("is not when an older deployment is still the active one", () => {
    expect(deploymentReport(running, "newer").running).toBe(false);
  });

  it.each([
    { ...running, app_status: { state: "CRASHED" } },
    { ...running, compute_status: { state: "STOPPED" } },
    {
      ...running,
      active_deployment: {
        ...running.active_deployment,
        status: { state: "FAILED" },
      },
    },
    {},
  ])("is not for %j", (app) => {
    expect(deploymentReport(app, "new").running).toBe(false);
  });

  it("is not when no deployment was made", () => {
    expect(deploymentReport(running, undefined).running).toBe(false);
  });
});

describe("whether a deploy left another app alone", () => {
  const app = (deploymentId: string, updateTime: string) => ({
    active_deployment: {
      deployment_id: deploymentId,
      update_time: updateTime,
    },
  });
  const before = app("aaa", "2026-12-27T10:00:00Z");

  it("did when its active deployment and update time are the same", () => {
    const seen = { deploymentId: "aaa", updateTime: "2026-12-27T10:00:00Z" };
    expect(compareDeployment(before, app("aaa", seen.updateTime))).toEqual({
      unchanged: true,
      before: seen,
      after: seen,
    });
  });

  it("did not when another deployment is the active one", () => {
    const after = app("bbb", "2026-12-27T10:00:00Z");
    expect(compareDeployment(before, after).unchanged).toBe(false);
  });

  it("did not when the same deployment was updated", () => {
    const after = app("aaa", "2026-12-27T11:00:00Z");
    expect(compareDeployment(before, after).unchanged).toBe(false);
  });

  // Nothing to compare is not proof that nothing changed.
  it.each([
    ["the app is missing", undefined],
    ["the app has no active deployment", {}],
    ["its deployment has no id", { active_deployment: { update_time: "t" } }],
    [
      "its deployment has no time",
      { active_deployment: { deployment_id: "a" } },
    ],
  ])("is not shown when %s, before, after or both", (_, without) => {
    expect(compareDeployment(without, before).unchanged).toBe(false);
    expect(compareDeployment(before, without).unchanged).toBe(false);
    expect(compareDeployment(without, without).unchanged).toBe(false);
  });
});

describe("CLI output that is printed after a failure", () => {
  // Made-up values in the shapes the workspace uses.
  it.each([
    ["see https://dbc-0000.cloud.databricks.com/?o=1 now", "see <url> now"],
    ["at https://pear-123.aws.databricksapps.com", "at <url>"],
    ["host dbc-0000.cloud.databricks.com refused", "host <host> refused"],
    ["user ada@example.com denied", "user <user> denied"],
    [
      "from /Workspace/Users/00000000-aaaa-bbbb-cccc-000000000000/src/01f0",
      "from /Workspace/Users/<user>/src/01f0",
    ],
    ["principal 00000000-aaaa-bbbb-cccc-000000000000", "principal <id>"],
    ["workspace 1234567890123456", "workspace <id>"],
    ["profile orchard-profile is invalid", "profile <profile> is invalid"],
  ])("%j does not identify the workspace or user", (raw, clean) => {
    expect(redact(raw, "orchard-profile")).toBe(clean);
  });

  // Each of these was taken for an email address or the profile name.
  it.each([
    "No matching version found for zod@4.3.6.",
    "npm error @databricks/appkit@0.84.0",
    "react@19.0.0-rc.1 and react-dom@18.x",
    "vite@npm:rolldown-vite@7.1.14",
    "devDependencies of a dev-server in my_dev_folder",
  ])("leaves %j alone", (line) => {
    expect(redact(line, "dev")).toBe(line);
  });

  it.each([
    ["profile dev is invalid", "dev", "profile <profile> is invalid"],
    [
      "--profile=dev, [dev] or 'dev'.",
      "dev",
      "--profile=<profile>, [<profile>] or '<profile>'.",
    ],
    [
      "profile a.b (x) gone, not aXb",
      "a.b (x)",
      "profile <profile> gone, not aXb",
    ],
    [
      "mail ada@163.com or a.b+c@sub.example.co.uk",
      "dev",
      "mail <user> or <user>",
    ],
    ["user ada@10.0.0.1 denied", "dev", "user <user> denied"],
  ])("%j is redacted with profile %j", (raw, profile, clean) => {
    expect(redact(raw, profile)).toBe(clean);
  });

  it("keeps what explains the failure", () => {
    const line = "npm error ENOTFOUND registry.npmjs.org 01f20228ccb81858";
    expect(redact(line, undefined)).toBe(line);
  });
});
