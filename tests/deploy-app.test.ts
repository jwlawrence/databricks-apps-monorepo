/**
 * The parts of `pnpm run deploy:app <name>` that need no workspace: what it
 * refuses, and how it judges what the workspace says. The deploy itself is
 * checked against the live workspace (seam 2), not here.
 */
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  deploymentReport,
  redact,
  workspaceAppPath,
} from "../scripts/deploy.ts";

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

  it("keeps what explains the failure", () => {
    const line = "npm error ENOTFOUND registry.npmjs.org 01f20228ccb81858";
    expect(redact(line, undefined)).toBe(line);
  });
});
